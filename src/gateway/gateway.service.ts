import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Response as ExpressResponse } from 'express';
import { IsNull, Repository } from 'typeorm';
import { AnalyticsService } from '../analytics/analytics.service';
import type { AuthenticatedUser } from '../auth/authenticated-request.interface';
import { GatewayAccessKey, GatewayEvent, GatewayOutcome, GatewayRoute, GatewayTarget } from '../entities/gateway.entity';
import { GatewayRouteDto } from './dto/gateway.dto';
import { GatewayConnectors } from './gateway-connectors';
import { pipeCompletion, TokenUsage, usageFrom } from './gateway-stream';

type Actor = { orgId: string; actorId: string; routeAlias?: string | null };
type Requirements = { euOnly: boolean; privateOnly: boolean };
type Completion = Record<string, unknown> & { model: string; messages: unknown[]; stream?: boolean };
type Connector = NonNullable<ReturnType<GatewayConnectors['get']>>;

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const retryStatuses = new Set([408, 429]);

function validateCompletion(body: Record<string, unknown>): asserts body is Completion {
  if (!body || typeof body.model !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(body.model)) {
    throw new BadRequestException('Specify a gateway model alias');
  }
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 128) {
    throw new BadRequestException('Provide between 1 and 128 messages');
  }
  if (body.stream !== undefined && typeof body.stream !== 'boolean') throw new BadRequestException('stream must be a boolean');
  for (const message of body.messages) {
    if (!message || typeof message !== 'object' || typeof message.role !== 'string') {
      throw new BadRequestException('Invalid chat message');
    }
    if (message.content == null || typeof message.content === 'string') continue;
    if (!Array.isArray(message.content)) throw new BadRequestException('Invalid message content');
    for (const part of message.content) {
      if (part?.type === 'text' && typeof part.text === 'string') continue;
      if (part?.type === 'image_url' && typeof part.image_url?.url === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(part.image_url.url)) continue;
      if (part?.type === 'input_audio' && typeof part.input_audio?.data === 'string' && /^(wav|mp3)$/.test(part.input_audio.format)) continue;
      throw new BadRequestException('Use text or inline base64 images or audio in message content');
    }
  }
}

@Injectable()
export class GatewayService {
  private readonly logger = new Logger(GatewayService.name);

  constructor(
    @InjectRepository(GatewayRoute) private readonly routes: Repository<GatewayRoute>,
    @InjectRepository(GatewayAccessKey) private readonly keys: Repository<GatewayAccessKey>,
    @InjectRepository(GatewayEvent) private readonly events: Repository<GatewayEvent>,
    private readonly connectors: GatewayConnectors,
    private readonly analytics: AnalyticsService,
  ) {}

  actor(user: AuthenticatedUser): Actor {
    if (!user.orgId) throw new ForbiddenException('An organization is required');
    return { orgId: user.orgId, actorId: user.userId };
  }

  async authenticate(header?: string): Promise<Actor> {
    const matched = header?.match(/^Bearer (aeryth_gw_[a-f0-9]{64})$/i);
    if (!matched) throw new UnauthorizedException('A gateway bearer key is required');
    const key = await this.keys.findOneBy({ secretHash: hash(matched[1]), revokedAt: IsNull() });
    if (!key || (key.expiresAt !== null && key.expiresAt <= new Date())) {
      throw new UnauthorizedException('Invalid or expired gateway key');
    }
    return { orgId: key.orgId, actorId: key.actorId, routeAlias: key.routeAlias };
  }

  async configuration(orgId: string) {
    const [routes, keys] = await Promise.all([
      this.routes.find({ where: { orgId }, order: { alias: 'ASC' } }),
      this.keys.find({ where: { orgId, temporary: false }, order: { createdAt: 'DESC' } }),
    ]);
    return { connectors: this.connectors.list(), routes, keys };
  }

  async saveRoute(orgId: string, dto: GatewayRouteDto) {
    const targets = dto.targets.map(({ connector, model }) => ({ connector, model: model.trim() }));
    if (targets.some(({ connector, model }) => !model || !this.connectors.get(connector))) {
      throw new BadRequestException('Each destination needs a configured connector and model ID');
    }
    if (targets.length === 2 && targets[0].connector === targets[1].connector && targets[0].model === targets[1].model) {
      throw new BadRequestException('Primary and fallback destinations must differ');
    }
    await this.routes.upsert({ ...dto, orgId, targets }, ['orgId', 'alias']);
    return this.routes.findOneByOrFail({ orgId, alias: dto.alias });
  }

  async removeRoute(orgId: string, alias: string) {
    const result = await this.routes.delete({ orgId, alias });
    if (!result.affected) throw new NotFoundException('Gateway route not found');
  }

  async createKey(actor: Actor, label: string, run?: { routeAlias: string; expiresAt: Date }) {
    if (run && !await this.routes.existsBy({ orgId: actor.orgId, alias: run.routeAlias })) {
      throw new NotFoundException('Gateway route not found');
    }
    const secret = `aeryth_gw_${randomBytes(32).toString('hex')}`;
    const { id, prefix, createdAt } = await this.keys.save(this.keys.create({
      orgId: actor.orgId, actorId: actor.actorId, label: label.trim(), prefix: secret.slice(0, 18),
      secretHash: hash(secret), temporary: Boolean(run), routeAlias: run?.routeAlias ?? null,
      expiresAt: run?.expiresAt ?? null, revokedAt: null,
    }));
    return { id, label, prefix, createdAt, secret };
  }

  async revokeKey(orgId: string, id: string) {
    const result = await this.keys.update({ orgId, id, revokedAt: IsNull() }, { revokedAt: new Date() });
    if (!result.affected) throw new NotFoundException('Active gateway key not found');
  }

  async models(actor: Actor) {
    const routes = await this.routes.findBy(actor.routeAlias ? { orgId: actor.orgId, alias: actor.routeAlias } : { orgId: actor.orgId });
    return { object: 'list', data: routes.map((route) => ({ id: route.alias, object: 'model', created: Math.floor(route.createdAt.getTime() / 1000), owned_by: 'aeryth' })) };
  }

  async activity(orgId: string, days: number) {
    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);
    since.setUTCDate(since.getUTCDate() - days + 1);
    const scope = { orgId, since };
    const fresh = () => this.events.createQueryBuilder('e').where('e.orgId = :orgId AND e.createdAt >= :since', scope);
    const [totals, daily, targets, recent] = await Promise.all([
      fresh().select('COUNT(*)::int', 'requests')
        .addSelect("COUNT(DISTINCT e.actorId) FILTER (WHERE e.outcome IN ('allowed','rerouted'))::int", 'people')
        .addSelect("COUNT(*) FILTER (WHERE e.outcome = 'rerouted')::int", 'rerouted')
        .addSelect("COUNT(*) FILTER (WHERE e.outcome = 'blocked')::int", 'blocked')
        .addSelect("COUNT(*) FILTER (WHERE e.outcome = 'failed')::int", 'failed').getRawOne(),
      fresh().select("(e.createdAt AT TIME ZONE 'UTC')::date::text", 'day')
        .addSelect('e.outcome', 'outcome').addSelect('COUNT(*)::int', 'count').groupBy('1,2').orderBy('1').getRawMany(),
      fresh().andWhere("e.outcome IN ('allowed','rerouted')")
        .select('e.connector', 'connector').addSelect('e.model', 'model')
        .addSelect('COUNT(*)::int', 'requests').addSelect('COUNT(DISTINCT e.actorId)::int', 'people')
        .groupBy('1,2').orderBy('3', 'DESC').limit(30).getRawMany(),
      fresh().orderBy('e.createdAt', 'DESC').take(20).getMany(),
    ]);
    const dates = Array.from({ length: days }, (_, index) => {
      const date = new Date(since.getTime() + index * 86_400_000).toISOString().slice(0, 10);
      return { day: date, allowed: 0, rerouted: 0, blocked: 0, failed: 0 };
    });
    for (const row of daily as { day: string; outcome: GatewayOutcome; count: number }[]) {
      const index = Math.round((Date.parse(row.day) - since.getTime()) / 86_400_000);
      if (dates[index]) dates[index][row.outcome] = row.count;
    }
    return { ...totals, daily: dates, targets, recent };
  }

  async complete(actor: Actor, body: Record<string, unknown>, requested: Requirements, response: ExpressResponse) {
    validateCompletion(body);
    const route = actor.routeAlias && actor.routeAlias !== body.model ? null : await this.routes.findOneBy({ orgId: actor.orgId, alias: body.model });
    if (!route) throw new NotFoundException('Gateway model alias not found');

    const start = Date.now();
    const requestId = randomUUID();
    response.setHeader('x-aeryth-request-id', requestId);
    const disconnect = new AbortController();
    const close = () => disconnect.abort();
    response.once('close', close);
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(90_000)]);
    let outcome: GatewayOutcome = 'blocked';
    let status = 403;
    let target: GatewayTarget | undefined;
    let connector: Connector | undefined;
    let usage: TokenUsage = usageFrom(null);
    let answer: unknown;

    try {
      for (const [index, candidate] of route.targets.entries()) {
        if (signal.aborted) break;
        const configured = this.connectors.get(candidate.connector);
        if (!configured ||
            ((route.euOnly || requested.euOnly) && configured.region !== 'eu') ||
            ((route.privateOnly || requested.privateOnly) && !configured.private)) continue;

        outcome = 'failed';
        status = 503;
        target = candidate;
        connector = configured;
        if (!configured.ready) continue;

        try {
          const payload: Record<string, unknown> = { ...body, model: candidate.model };
          if (body.stream && configured.streamUsage) {
            payload.stream_options = { ...(body.stream_options as object | undefined), include_usage: true };
          }
          const connect = new AbortController();
          const budget = index + 1 < route.targets.length ? 20_000 : 60_000;
          const timer = setTimeout(() => connect.abort(), budget);
          const upstream = await fetch(`${configured.baseUrl}/chat/completions`, {
            method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, connect.signal]),
            headers: { 'Content-Type': 'application/json', ...(configured.key && { Authorization: `Bearer ${configured.key}` }) },
            body: JSON.stringify(payload),
          }).finally(() => clearTimeout(timer));
          status = upstream.status;
          if (!upstream.ok) {
            await upstream.body?.cancel();
            if (retryStatuses.has(status) || status >= 500) continue;
            if (status === 401 || status === 403) status = 502;
            break;
          }

          const stream = upstream.headers.get('content-type')?.includes('text/event-stream');
          if (!upstream.body || Boolean(body.stream) !== Boolean(stream)) {
            await upstream.body?.cancel();
            status = 502;
            continue;
          }

          if (stream) {
            response.set({ 'x-aeryth-connector': configured.id, 'x-aeryth-model': candidate.model });
            response.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
            response.flushHeaders();
            await pipeCompletion(upstream, response, signal, (value) => { usage = value; });
          } else {
            const data = await upstream.json() as { choices?: unknown } | null;
            if (!data || !Array.isArray(data.choices)) {
              status = 502;
              continue;
            }
            usage = usageFrom(data);
            answer = data;
            response.set({ 'x-aeryth-connector': configured.id, 'x-aeryth-model': candidate.model });
          }
          outcome = index === 0 ? 'allowed' : 'rerouted';
          status = 200;
          return;
        } catch (error) {
          outcome = 'failed';
          const timeout = signal.aborted || (error instanceof Error && error.name === 'AbortError');
          status = disconnect.signal.aborted ? 499 : timeout ? 504 : 502;
          if (response.headersSent || disconnect.signal.aborted) return;
        }
      }
      if (status < 400) status = 502;
    } finally {
      const latencyMs = Date.now() - start;
      const event: Partial<GatewayEvent> = {
        id: requestId, orgId: actor.orgId, actorId: actor.actorId, alias: body.model, status, outcome,
        connector: target?.connector ?? null, model: target?.model ?? null, latencyMs, ...usage,
      };
      const writes: Promise<unknown>[] = [this.events.insert(event)];
      if (target && connector && (outcome === 'allowed' || outcome === 'rerouted')) {
        writes.push(this.analytics.recordUsage({
          appSource: 'api-gateway', provider: target.connector, toolStatus: 'approved', model: target.model.slice(0, 100),
          host: new URL(connector.baseUrl).hostname, ts: new Date().toISOString(), latencyMs, ...usage,
        }, actor.orgId, actor.actorId));
      }
      const results = await Promise.allSettled(writes);
      if (results.some((result) => result.status === 'rejected')) this.logger.warn(`Unable to record gateway telemetry for ${requestId}`);
      response.off('close', close);
      if (!response.destroyed) {
        if (response.headersSent) response.end();
        else if (status === 200) response.status(200).json(answer);
        else response.status(status).json({ error: {
          message: outcome === 'blocked' ? 'No destination meets the routing policy' : 'The configured inference destination could not complete the request',
          type: outcome === 'blocked' ? 'policy_violation' : 'upstream_error',
        } });
      }
    }
  }
}
