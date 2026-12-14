import { BadGatewayException, BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { AuthenticatedUser } from '../auth/authenticated-request.interface';
import { decrypt, encrypt } from '../common/crypto.util';
import { SandboxEnvironment, SandboxRun, SandboxRunState, SandboxSecret } from '../entities/sandbox.entity';
import { GatewayService } from '../gateway/gateway.service';
import { CreateSandboxDto, SandboxConfigDto, SandboxSecretDto, StartSandboxDto } from './dto/sandbox.dto';

const activeStates: SandboxRunState[] = ['starting', 'running'];
const terminalStates: SandboxRunState[] = ['completed', 'failed', 'stopped', 'timed-out'];
type RunnerState = Pick<SandboxRun, 'state' | 'output' | 'exitCode'>;

function storageKey() {
  const hex = process.env.AERYTH_SANDBOX_SECRET_KEY ?? '';
  if (!/^[a-fA-F0-9]{64}$/.test(hex)) throw new ServiceUnavailableException('Sandbox secret storage is not configured');
  return Buffer.from(hex, 'hex');
}

function isDuplicate(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

@Injectable()
export class SandboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SandboxService.name);
  private reconciliation?: ReturnType<typeof setInterval>;
  private reconciling = false;

  constructor(
    @InjectRepository(SandboxEnvironment) private readonly environments: Repository<SandboxEnvironment>,
    @InjectRepository(SandboxSecret) private readonly secrets: Repository<SandboxSecret>,
    @InjectRepository(SandboxRun) private readonly runs: Repository<SandboxRun>,
    private readonly gateway: GatewayService,
  ) {}

  onModuleInit() {
    if (!this.runnerEnabled()) return;
    this.reconciliation = setInterval(() => void this.reconcile(), 5_000);
  }

  onModuleDestroy() {
    if (this.reconciliation) clearInterval(this.reconciliation);
  }

  private runnerEnabled() {
    return Boolean(process.env.AERYTH_SANDBOX_RUNNER_URL && process.env.AERYTH_SANDBOX_RUNNER_TOKEN);
  }

  /** Persist terminal output even if the person who started a run closes the dashboard. */
  private async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const runs = await this.runs.find({ where: { state: In(activeStates) }, take: 32, order: { createdAt: 'ASC' } });
      if (!runs.length) return;
      const environments = await this.environments.findBy({ id: In(runs.map(({ sandboxId }) => sandboxId)) });
      const owners = new Map(environments.map(({ id, orgId }) => [id, orgId]));
      await Promise.all(runs.map((run) => {
        const orgId = owners.get(run.sandboxId);
        return orgId ? this.refresh(orgId, run) : undefined;
      }));
    } catch {
      this.logger.warn('Unable to reconcile sandbox runs');
    } finally {
      this.reconciling = false;
    }
  }

  private scope(user: AuthenticatedUser) {
    const actor = this.gateway.actor(user);
    return { orgId: actor.orgId, ownerId: actor.actorId };
  }

  private async environment(user: AuthenticatedUser, id: string) {
    const sandbox = await this.environments.findOneBy({ ...this.scope(user), id });
    if (!sandbox) throw new NotFoundException('Sandbox not found');
    return sandbox;
  }

  private view(run: SandboxRun) {
    const { id, state, output, exitCode, createdAt, finishedAt } = run;
    return { id, state, output, exitCode, createdAt, finishedAt };
  }

  async list(user: AuthenticatedUser) {
    const scope = this.scope(user);
    const environments = await this.environments.find({ where: scope, order: { createdAt: 'DESC' } });
    const ids = environments.map((sandbox) => sandbox.id);
    const runnerEnabled = this.runnerEnabled();
    const [names, latest, models] = await Promise.all([
      this.secrets.find({ where: { sandboxId: In(ids) }, order: { name: 'ASC' } }),
      ids.length ? this.runs.createQueryBuilder('run').distinctOn(['run.sandboxId'])
        .where('run.sandboxId IN (:...ids)', { ids }).orderBy('run.sandboxId').addOrderBy('run.createdAt', 'DESC').getMany() : [],
      this.gateway.models({ orgId: scope.orgId, actorId: scope.ownerId }),
    ]);
    const current = new Map(await Promise.all(latest.map(async (run) => [run.sandboxId, this.view(await this.refresh(scope.orgId, run))] as const)));
    return {
      runnerEnabled,
      modelAliases: models.data.map((model) => model.id),
      environments: environments.map(({ id, name, runtime, config, createdAt }) => ({
        id, name, runtime, config, createdAt, secrets: names.filter((secret) => secret.sandboxId === id).map((secret) => secret.name),
        latestRun: current.get(id) ?? null,
      })),
    };
  }

  async create(user: AuthenticatedUser, dto: CreateSandboxDto) {
    const scope = this.scope(user);
    if (await this.environments.countBy(scope) >= 20) throw new ConflictException('Sandbox limit reached');
    try {
      const { id } = await this.environments.save(this.environments.create({
        ...scope, ...dto, config: { cpu: 1, memory: 1, timeout: 5, network: 'offline' },
      }));
      return { id };
    } catch (error) {
      if (isDuplicate(error)) throw new ConflictException('A sandbox with this name already exists');
      throw error;
    }
  }

  async configure(user: AuthenticatedUser, id: string, config: SandboxConfigDto) {
    const sandbox = await this.environment(user, id);
    await this.environments.update(sandbox.id, { config });
  }

  async setSecret(user: AuthenticatedUser, id: string, dto: SandboxSecretDto) {
    const sandbox = await this.environment(user, id);
    if (await this.secrets.countBy({ sandboxId: sandbox.id }) >= 16 && !await this.secrets.existsBy({ sandboxId: sandbox.id, name: dto.name })) {
      throw new ConflictException('Sandbox secret limit reached');
    }
    await this.secrets.upsert({ sandboxId: sandbox.id, name: dto.name, ciphertext: encrypt(dto.value, storageKey()) }, ['sandboxId', 'name']);
  }

  async removeSecret(user: AuthenticatedUser, id: string, name: string) {
    const sandbox = await this.environment(user, id);
    await this.secrets.delete({ sandboxId: sandbox.id, name });
  }

  async history(user: AuthenticatedUser, id: string) {
    const sandbox = await this.environment(user, id);
    const records = await this.runs.find({ where: { sandboxId: sandbox.id }, order: { createdAt: 'DESC' }, take: 30 });
    return Promise.all(records.map(async (run) => this.view(await this.refresh(sandbox.orgId, run))));
  }

  async start(user: AuthenticatedUser, id: string, dto: StartSandboxDto) {
    const sandbox = await this.environment(user, id);
    const { config } = sandbox;
    if (config.network === 'gateway' && !dto.routeAlias) throw new BadRequestException('Select a gateway model alias');
    const previous = await this.runs.findOneBy({ sandboxId: sandbox.id, state: In(activeStates) });
    if (previous && activeStates.includes((await this.refresh(sandbox.orgId, previous)).state)) {
      throw new ConflictException('This sandbox already has an active run');
    }
    const secrets = await this.secrets.find({ where: { sandboxId: sandbox.id }, select: ['name', 'ciphertext'] });
    const variables = Object.fromEntries(secrets.map(({ name, ciphertext }) => [name, decrypt(ciphertext, storageKey())]));
    let run: SandboxRun;
    try {
      run = await this.runs.save(this.runs.create({ sandboxId: sandbox.id, state: 'starting' }));
    } catch (error) {
      if (isDuplicate(error)) throw new ConflictException('This sandbox already has an active run');
      throw error;
    }

    try {
      if (config.network === 'gateway' && dto.routeAlias) {
        const key = await this.gateway.createKey(this.gateway.actor(user), `Sandbox ${sandbox.name}`, {
          routeAlias: dto.routeAlias, expiresAt: new Date(Date.now() + config.timeout * 60_000 + 15_000),
        });
        run.gatewayKeyId = key.id;
        await this.runs.update(run.id, { gatewayKeyId: key.id });
        variables.AERYTH_GATEWAY_TOKEN = key.secret;
        variables.AERYTH_GATEWAY_MODEL = dto.routeAlias;
      }
      const response = await this.runner('/runs', 'POST', { id: run.id, runtime: sandbox.runtime, ...config, code: dto.code, variables });
      if (!response.ok) throw new BadGatewayException(response.status === 429 ? 'Sandbox runner is at capacity' : 'Sandbox runner could not start the workload');
      return this.view(run);
    } catch (error) {
      await this.finalize(sandbox.orgId, run, { state: 'failed', exitCode: null, output: 'Unable to start the sandbox.' });
      throw error;
    }
  }

  async stop(user: AuthenticatedUser, id: string) {
    const sandbox = await this.environment(user, id);
    const run = await this.runs.findOneBy({ sandboxId: sandbox.id, state: In(activeStates) });
    if (!run) throw new ConflictException('This sandbox has no active run');
    const response = await this.runner(`/runs/${run.id}`, 'DELETE');
    if (!response.ok && response.status !== 404) throw new BadGatewayException('Sandbox runner could not stop the workload');
    if (run.gatewayKeyId) await this.gateway.revokeKey(sandbox.orgId, run.gatewayKeyId).catch(() => {});
    return this.view(await this.refresh(sandbox.orgId, run));
  }

  private async refresh(orgId: string, run: SandboxRun): Promise<SandboxRun> {
    if (!activeStates.includes(run.state)) return run;
    try {
      const response = await this.runner(`/runs/${run.id}`);
      if (response.status === 404 && Date.now() - run.createdAt.getTime() > 15_000) {
        return this.finalize(orgId, run, { state: 'failed', output: 'The sandbox runner lost this run.', exitCode: null });
      }
      if (!response.ok) return run;
      const state = await response.json() as RunnerState;
      if (terminalStates.includes(state.state)) return this.finalize(orgId, run, state);
      if (activeStates.includes(state.state)) return { ...run, state: state.state, output: state.output };
    } catch {
      // The runner owns the timeout and cleanup even when status polling is temporarily unavailable.
    }
    return run;
  }

  private async finalize(orgId: string, run: SandboxRun, state: RunnerState) {
    const update = { state: state.state, output: state.output.slice(-32_768), exitCode: state.exitCode, finishedAt: new Date() };
    await this.runs.update({ id: run.id, state: In(activeStates) }, update);
    if (run.gatewayKeyId) await this.gateway.revokeKey(orgId, run.gatewayKeyId).catch(() => {});
    return { ...run, ...update };
  }

  private async runner(path: string, method = 'GET', body?: object) {
    const url = process.env.AERYTH_SANDBOX_RUNNER_URL;
    const token = process.env.AERYTH_SANDBOX_RUNNER_TOKEN;
    if (!url || !token) throw new ServiceUnavailableException('The sandbox runner is not configured');
    try {
      return await fetch(new URL(path, url), {
        method, redirect: 'error', signal: AbortSignal.timeout(5_000),
        headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch {
      throw new BadGatewayException('The sandbox runner is unavailable');
    }
  }
}
