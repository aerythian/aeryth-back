import { execFile, spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

const runDocker = promisify(execFile);
const token = process.env.AERYTH_SANDBOX_RUNNER_TOKEN;
const owner = process.env.AERYTH_SANDBOX_RUNNER_ID;
const relay = process.env.AERYTH_SANDBOX_RELAY_CONTAINER;
if (!token || token.length < 32 || !/^[a-z0-9-]{1,40}$/.test(owner ?? '') || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(relay ?? '')) {
  throw new Error('Configure the sandbox runner token, instance ID and relay container');
}

const active = new Set(['starting', 'running']);
const outputLimit = 32_768;
const ledger = new Map();
const ownerLabel = `aeryth.sandbox.runner=${owner}`;
const python = `import json, os, sys
job = json.load(sys.stdin)
os.environ.update(job['variables'])
exec(compile(job['code'], '/tmp/workload.py', 'exec'), {'__name__': '__main__'})`;
const node = `import { readFileSync } from 'node:fs';
const job = JSON.parse(readFileSync(0, 'utf8'));
Object.assign(process.env, job.variables);
await import('data:text/javascript;base64,' + Buffer.from(job.code).toString('base64'));`;
const runtimes = {
  python: { image: 'python:3.12-slim', entrypoint: 'python', flags: ['-I', '-u', '-c', python] },
  node: { image: 'node:22-alpine', entrypoint: 'node', flags: ['--input-type=module', '-e', node] },
};

const cli = (...args) => runDocker('docker', args, { timeout: 10_000, maxBuffer: 128 * 1024 });
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const validInteger = (value, max) => Number.isInteger(value) && value >= 1 && value <= max;

function validJob(job) {
  return job && uuid.test(job.id) && Object.hasOwn(runtimes, job.runtime) &&
    validInteger(job.cpu, 8) && validInteger(job.memory, 16) && validInteger(job.timeout, 120) &&
    ['offline', 'gateway'].includes(job.network) && typeof job.code === 'string' && job.code.length <= 24_000 &&
    job.variables && typeof job.variables === 'object' && !Array.isArray(job.variables) &&
    Object.keys(job.variables).length <= 18 && Object.entries(job.variables).every(([name, value]) =>
      /^[A-Z_][A-Z0-9_]{0,63}$/.test(name) && typeof value === 'string' && value.length <= 2048 && !value.includes('\0'),
    );
}

function publicState(run) {
  let output = run.output;
  if (run.redactions?.length) {
    for (const value of run.redactions) output = output.replaceAll(value, '[secret redacted]');
    if (active.has(run.state)) {
      // Hide fragments at the end of a live chunk until the next bytes arrive.
      const suffix = Math.max(0, ...run.redactions.map((value) => {
        for (let length = Math.min(value.length - 1, output.length); length > 0; length--) {
          if (output.endsWith(value.slice(0, length))) return length;
        }
        return 0;
      }));
      if (suffix) output = output.slice(0, -suffix);
    }
  }
  return { state: run.state, output: output.slice(-outputLimit), exitCode: run.exitCode };
}

function stop(run, state) {
  if (!active.has(run.state) || run.stopState) return;
  run.stopState = state;
  if (run.child) void cli('rm', '-f', run.name).catch(() => {});
}

async function removeNetwork(name) {
  await cli('network', 'disconnect', '-f', name, relay).catch(() => {});
  await cli('network', 'rm', name).catch(() => {});
}

async function execute(run, job) {
  const { image, entrypoint, flags } = runtimes[job.runtime];
  const network = job.network === 'gateway' ? `${run.name}-net` : 'none';
  const timeout = setTimeout(() => stop(run, 'timed-out'), job.timeout * 60_000);
  try {
    if (network !== 'none') {
      await cli('network', 'create', '--internal', '--opt', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', '--label', ownerLabel, network);
      await cli('network', 'connect', '--alias', 'aeryth-gateway', network, relay);
      job.variables.AERYTH_GATEWAY_URL = 'http://aeryth-gateway:8092/v1';
    }
    if (run.stopState) return;
    const dns = network === 'none' ? [] : ['--dns', '127.0.0.1'];
    await cli('create', '--name', run.name, '--label', ownerLabel, '--pull', 'never', '--interactive', '--init',
      '--network', network, ...dns, '--read-only', '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=64m,mode=1777', '--workdir', '/tmp',
      '--user', '65532:65532', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '64',
      '--cpus', String(job.cpu), '--memory', `${job.memory}g`, '--memory-swap', `${job.memory}g`, '--log-driver', 'none',
      '--entrypoint', entrypoint, image, ...flags);
    if (run.stopState) return;

    const child = spawn('docker', ['start', '--attach', '--interactive', run.name], { stdio: ['pipe', 'pipe', 'pipe'] });
    run.child = child;
    run.state = 'running';
    const maxSecret = Math.max(0, ...run.redactions.map((value) => value.length));
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (text) => { run.output = (run.output + text).slice(-outputLimit - maxSecret); });
    }
    const exit = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code: job.code, variables: job.variables }));
    run.exitCode = await exit;
  } catch {
    run.output += '\nThe runner could not provision the sandbox. Check the runtime image and Docker configuration.\n';
  } finally {
    clearTimeout(timeout);
    await cli('rm', '-f', run.name).catch(() => {});
    if (network !== 'none') await removeNetwork(network);
    run.state = run.stopState ?? (run.exitCode === 0 ? 'completed' : 'failed');
    run.output = publicState(run).output;
    delete run.redactions;
    delete run.child;
    run.completedAt = Date.now();
  }
}

function answer(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function body(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function handle(request, response) {
  const expected = Buffer.from(`Bearer ${token}`);
  const supplied = Buffer.from(request.headers.authorization ?? '');
  if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) return answer(response, 401, { error: 'Unauthorized' });
  if (request.method === 'POST' && request.url === '/runs') {
    const job = await body(request);
    if (!validJob(job)) return answer(response, 400, { error: 'Invalid sandbox workload' });
    for (const [id, run] of ledger) {
      if (run.completedAt && Date.now() - run.completedAt > 86_400_000) ledger.delete(id);
    }
    if (ledger.has(job.id)) return answer(response, 409, { error: 'Run already exists' });
    if ([...ledger.values()].filter((run) => active.has(run.state)).length >= 4) return answer(response, 429, { error: 'Runner is at capacity' });
    const run = {
      name: `aeryth-${owner}-${job.id}`, state: 'starting', output: '', exitCode: null,
      redactions: [...new Set(Object.values(job.variables).filter(Boolean))].sort((a, b) => b.length - a.length),
    };
    ledger.set(job.id, run);
    answer(response, 202, publicState(run));
    await execute(run, job);
    return;
  }

  const id = request.url?.slice('/runs/'.length);
  const run = request.url?.startsWith('/runs/') && ledger.get(id);
  if (!run || !['GET', 'DELETE'].includes(request.method)) return answer(response, 404, { error: 'Run not found' });
  if (request.method === 'DELETE') stop(run, 'stopped');
  answer(response, 200, publicState(run));
}

// A runner restart invalidates its in-memory jobs. Remove resources from this runner instance only.
const containers = (await cli('ps', '-aq', '--filter', `label=${ownerLabel}`)).stdout.trim().split('\n').filter(Boolean);
for (const id of containers) await cli('rm', '-f', id).catch(() => {});
const networks = (await cli('network', 'ls', '-q', '--filter', `label=${ownerLabel}`)).stdout.trim().split('\n').filter(Boolean);
for (const id of networks) await removeNetwork(id);

createServer((request, response) => {
  handle(request, response).catch(() => {
    if (!response.headersSent) answer(response, 400, { error: 'Invalid runner request' });
  });
}).listen(8091, '0.0.0.0');
