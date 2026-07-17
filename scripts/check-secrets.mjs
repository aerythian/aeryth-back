import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const patterns = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/g],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{50,255}\b/g],
  [
    'OpenAI-compatible API key',
    /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/g,
  ],
  ['Stripe live key', /\b(?:sk|rk)_live_[0-9A-Za-z]{16,}\b/g],
  ['Slack token', /\bxox[baprs]-[0-9A-Za-z-]{20,}\b/g],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
];

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
const findings = [];

for (const file of files) {
  let content;
  try {
    const buffer = await readFile(file);
    if (buffer.length > 2_000_000 || buffer.includes(0)) continue;
    content = buffer.toString('utf8');
  } catch {
    continue;
  }

  const lines = content.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (line.includes('secret-scan: allow')) return;
    for (const [name, pattern] of patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(line)) findings.push(`${file}:${index + 1} ${name}`);
    }
  });
}

if (findings.length) {
  console.error('Potential committed secrets found:\n');
  console.error(findings.join('\n'));
  process.exitCode = 1;
}
