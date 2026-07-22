import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { createHash, randomBytes } from 'crypto';
import { Account } from '../entities/account.entity';
import { Workspace } from '../entities/workspace.entity';
import { Member } from '../entities/member.entity';
import { IngestionKey } from '../entities/ingestion-key.entity';
import { Invitation } from '../entities/invitation.entity';
import { UsersService } from '../users/users.service';
import { DevicesService } from '../devices/devices.service';
import { OpenRouterService } from '../ai/openrouter.service';

/** Plan -> quota (PRD §3ter.5). */
const PLAN_QUOTAS: Record<string, { quotaUsers: number | null; quotaTokensMonth: number | null; retentionDays: number | null }> = {
  free: { quotaUsers: 1, quotaTokensMonth: 10_000_000, retentionDays: 7 },
  starter: { quotaUsers: 25, quotaTokensMonth: 100_000_000, retentionDays: 30 },
  business: { quotaUsers: null, quotaTokensMonth: 1_000_000_000, retentionDays: 390 },
  enterprise: { quotaUsers: null, quotaTokensMonth: null, retentionDays: 395 },
};

const PLANS = ['free', 'starter', 'business', 'enterprise'];
const ROLES = ['owner', 'admin', 'member', 'dpo'];

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

@Injectable()
export class OrgService {
  constructor(
    @InjectRepository(Account) private readonly accounts: Repository<Account>,
    @InjectRepository(Workspace) private readonly workspaces: Repository<Workspace>,
    @InjectRepository(Member) private readonly members: Repository<Member>,
    @InjectRepository(Invitation) private readonly invitations: Repository<Invitation>,
    @InjectRepository(IngestionKey) private readonly keys: Repository<IngestionKey>,
    private readonly users: UsersService,
    private readonly devices: DevicesService,
    private readonly openRouter: OpenRouterService,
  ) {}

  /**
   * Garantit qu'un user a un account (org) + un membre owner. Idempotent.
   * Appelé au login/usage côté dashboard : `user.orgId` pointe l'account.
   */
  async ensureAccount(userId: string, email: string, displayName: string): Promise<Account> {
    const user = await this.users.findById(userId);
    if (user?.orgId) {
      const existing = await this.accounts.findOne({ where: { id: user.orgId } });
      if (existing) return existing;
    }
    const account = await this.accounts.save(
      this.accounts.create({ name: displayName || email, plan: 'free' }),
    );
    await this.users.update(userId, { orgId: account.id });
    // owner member
    const owner = this.members.create({ accountId: account.id, email, role: 'owner' });
    await this.members.save(owner).catch(() => undefined); // ignore unique clash
    return account;
  }

  async getAccountForUser(userId: string): Promise<Account & { quota: typeof PLAN_QUOTAS['free'] }> {
    const accountId = await this.requireAccountId(userId); // lazy-provisions if absent
    const account = await this.accounts.findOneByOrFail({ id: accountId });
    return { ...account, quota: PLAN_QUOTAS[account.plan] ?? PLAN_QUOTAS.free };
  }

  async setPlan(userId: string, plan: string): Promise<Account> {
    if (!PLANS.includes(plan)) throw new BadRequestException('invalid plan');
    const acc = await this.requireAccountId(userId);
    await this.accounts.update(acc, { plan });
    return this.accounts.findOneByOrFail({ id: acc });
  }

  // --- workspaces -----------------------------------------------------------

  async listWorkspaces(
    userId: string,
  ): Promise<(Workspace & { keyCount: number; eventCount: number; status: 'waiting' | 'connected' })[]> {
    const accountId = await this.requireAccountId(userId);
    const list = await this.workspaces.find({ where: { accountId }, order: { createdAt: 'ASC' } });

    // Active (non-revoked) ingestion keys per workspace.
    const keyRows = await this.keys
      .createQueryBuilder('k')
      .select('k.workspaceId', 'wsid')
      .addSelect('COUNT(*)', 'cnt')
      .where('k.accountId = :accountId', { accountId })
      .andWhere('k.revokedAt IS NULL')
      .groupBy('k.workspaceId')
      .getRawMany<{ wsid: string; cnt: string }>();
    const keyMap = new Map(keyRows.map((r) => [r.wsid, Number(r.cnt)]));

    // Events de l'équipe, lus directement sur l'event : c'est la clé d'ingestion qui
    // porte l'équipe, pas le membre. Passer par `members` ratait deux cas pourtant
    // normaux — une clé machine (aucun membre) et un membre rattaché à aucune équipe —
    // et l'équipe restait affichée « en attente » alors que les mesures arrivaient.
    const evRows: { wsid: string; cnt: string }[] = await this.members.manager.query(
      `SELECT e."workspaceId" AS wsid, COUNT(*) AS cnt
         FROM usage_events e
        WHERE e."orgId" = $1 AND e."workspaceId" IS NOT NULL
        GROUP BY e."workspaceId"`,
      [accountId],
    );
    const evMap = new Map(evRows.map((r) => [r.wsid, Number(r.cnt)]));

    return list.map((w) => {
      const eventCount = evMap.get(w.id) ?? 0;
      return {
        ...w,
        keyCount: keyMap.get(w.id) ?? 0,
        eventCount,
        status: eventCount > 0 ? 'connected' : 'waiting',
      };
    });
  }

  async createWorkspace(userId: string, name: string): Promise<Workspace> {
    if (!name?.trim()) throw new BadRequestException('name required');
    const accountId = await this.requireAccountId(userId);
    return this.workspaces.save(this.workspaces.create({ accountId, name: name.trim() }));
  }

  async getWorkspace(userId: string, id: string): Promise<Workspace> {
    const accountId = await this.requireAccountId(userId);
    const ws = await this.workspaces.findOne({ where: { id } });
    if (!ws) throw new NotFoundException('workspace not found');
    if (ws.accountId !== accountId) throw new ForbiddenException('not your workspace');
    return ws;
  }

  /**
   * Supprime une équipe (workspace) EN CASCADE : ses membres et ses clés d'ingestion
   * partent avec. Action destructrice — la confirmation est gérée côté UI.
   */
  async deleteWorkspace(userId: string, id: string): Promise<{ ok: true }> {
    await this.getWorkspace(userId, id); // scoping + existence
    await this.members.delete({ workspaceId: id });
    await this.keys.delete({ workspaceId: id });
    await this.workspaces.delete(id);
    return { ok: true };
  }

  // --- ingestion keys -------------------------------------------------------

  async listKeys(userId: string, workspaceId: string): Promise<IngestionKey[]> {
    await this.getWorkspace(userId, workspaceId); // scoping check
    return this.keys.find({ where: { workspaceId }, order: { createdAt: 'ASC' } });
  }

  /**
   * Connecte une machine au workspace.
   *
   * Le proxy est un MITM transparent : il forward la clé telle quelle vers OpenRouter
   * ET lit l'usage de la VRAIE réponse. L'appel a donc besoin d'une VRAIE clé OpenRouter.
   * On en obtient une de deux façons :
   *   - BYOK : le dev colle sa clé `sk-or-...` (aucune config requise).
   *   - Provisioning : on en génère une via l'API OpenRouter (OPENROUTER_PROVISIONING_KEY).
   *
   * Attribution : le proxy hashe la clé vue dans le trafic en `sha256` et résout via
   * `key_identities`. On mappe donc `sha256(cléRéelle) -> membre`. Le secret OpenRouter
   * n'est jamais stocké en clair (hash only), renvoyé une seule fois dans la commande.
   */
  async createKey(
    userId: string,
    workspaceId: string,
    label: string,
    memberId: string | null,
    openRouterKey?: string | null,
  ) {
    const ws = await this.getWorkspace(userId, workspaceId);

    if (memberId) {
      const member = await this.members.findOne({ where: { id: memberId, accountId: ws.accountId } });
      if (!member) throw new NotFoundException('member not found');
      if (member.workspaceId && member.workspaceId !== workspaceId) {
        throw new BadRequestException('member belongs to another workspace');
      }
    }

    // 1. Obtenir une vraie clé OpenRouter (BYOK prioritaire, sinon provisioning).
    let realKey: string;
    if (openRouterKey?.trim()) {
      realKey = openRouterKey.trim();
    } else {
      try {
        const minted = await this.openRouter.createKey(label?.trim() || `Aery — ${ws.name}`, {});
        realKey = minted.key;
      } catch {
        throw new BadRequestException(
          'No OpenRouter key available. Paste your own key (sk-or-...) or set OPENROUTER_PROVISIONING_KEY.',
        );
      }
    }

    // 2. Hash de lookup = sha256 de la clé réelle (ce que le proxy calcule du trafic).
    const secretHash = sha256(realKey);

    const key = await this.keys.save(
      this.keys.create({
        workspaceId,
        accountId: ws.accountId,
        memberId: memberId || null,
        label: label?.trim() || 'Default key',
        secretHash,
        revokedAt: null,
      }),
    );

    // 3. Attribution : sha256(clé) -> membre, via la table que le proxy interroge déjà.
    const attributedUser = memberId || `member:${ws.accountId}`;
    await this.devices.upsertKey(secretHash, attributedUser, ws.accountId);

    const proxyUrl = process.env.PUBLIC_PROXY_URL || 'http://localhost:8080';
    const base = process.env.PUBLIC_BASE_URL || 'http://localhost:3000';

    return {
      ...key,
      secret: realKey,
      ingestUrl: `${base}/api/analytics/events`,
      // Commande RÉELLE : route le trafic via le proxy local + 1 appel OpenRouter réel
      // (modèle :free). Réponse réelle -> tokens/coût -> event attribué au membre -> board.
      installCommand: [
        `export HTTPS_PROXY=${proxyUrl} HTTP_PROXY=${proxyUrl}`,
        `curl -s https://openrouter.ai/api/v1/chat/completions \\`,
        `  -H "Authorization: Bearer ${realKey}" \\`,
        `  -H "Content-Type: application/json" \\`,
        `  -d '{"model":"google/gemma-4-31b-it:free","messages":[{"role":"user","content":"ping"}]}'`,
      ].join('\n'),
    };
  }

  async revokeKey(userId: string, keyId: string): Promise<{ ok: true }> {
    const accountId = await this.requireAccountId(userId);
    const key = await this.keys.findOne({ where: { id: keyId } });
    if (!key) throw new NotFoundException('key not found');
    if (key.accountId !== accountId) throw new ForbiddenException('not your key');
    await this.keys.update(keyId, { revokedAt: new Date() });
    return { ok: true };
  }

  /**
   * Lie l'IP appelante à la clé d'ingestion fournie (modèle "source proxy-env.sh <clé>").
   * Tout le trafic LLM venant de cette IP (Claude desktop, web, CLI…) sera alors attribué
   * au membre/org de la clé via la résolution IP du proxy. Pas besoin que l'outil propage
   * un header — on identifie le poste par son IP, une fois liée.
   *
   * Appelé sans JWT (le secret EST la preuve d'identité). Renvoie l'attribution résolue.
   */
  async bindKeyToIp(secret: string, ip: string): Promise<{ ok: true; ip: string; attributedTo: string }> {
    if (!secret?.trim()) throw new BadRequestException('secret required');
    if (!ip) throw new BadRequestException('could not determine caller IP');
    const secretHash = sha256(secret.trim());
    const key = await this.keys.findOne({ where: { secretHash } });
    if (!key || key.revokedAt) throw new NotFoundException('unknown or revoked key');
    // Identité attribuée : membre nominatif si la clé en porte un, sinon clé machine.
    const attributedUser = key.memberId ?? `member:${key.accountId}`;
    await this.devices.upsert(ip, attributedUser, undefined, key.accountId);
    return { ok: true, ip, attributedTo: attributedUser };
  }

  // --- members (rattachés à une équipe = workspace) -------------------------

  async listMembers(userId: string): Promise<Member[]> {
    const accountId = await this.requireAccountId(userId);
    return this.members.find({ where: { accountId }, order: { createdAt: 'ASC' } });
  }

  /** Membres d'une équipe (workspace) précise. */
  async listWorkspaceMembers(userId: string, workspaceId: string): Promise<Member[]> {
    await this.getWorkspace(userId, workspaceId); // scoping
    return this.members.find({ where: { workspaceId }, order: { createdAt: 'ASC' } });
  }

  /**
   * Ajoute un membre au COMPTE (annuaire org). `workspaceId` optionnel : si fourni,
   * le membre est directement rattaché à cette équipe ; sinon il reste sans équipe
   * (à affecter ensuite via moveMember). Email unique par compte.
   */
  async inviteMember(userId: string, email: string, role: string, workspaceId?: string | null): Promise<{ id: string; email: string; role: string; workspaceId: string | null; expiresAt: Date; acceptanceToken: string }> {
    if (!email?.trim()) throw new BadRequestException('email required');
    if (!ROLES.includes(role) || role === 'owner') throw new BadRequestException('invalid role');
    const accountId = await this.requireAccountId(userId);

    // Enforcement quota users (PRD §3ter.4) : refuse si le compte est à sa limite.
    const account = await this.accounts.findOneByOrFail({ id: accountId });
    const limit = (PLAN_QUOTAS[account.plan] ?? PLAN_QUOTAS.free).quotaUsers;
    if (limit !== null) {
      const current = (await this.members.count({ where: { accountId } })) + (await this.invitations.count({ where: { accountId, acceptedAt: IsNull() } }));
      if (current >= limit) {
        throw new BadRequestException(
          `User limit reached (${current}/${limit} on ${account.plan}). Upgrade to add seats.`,
        );
      }
    }

    let ws: string | null = null;
    if (workspaceId) {
      await this.getWorkspace(userId, workspaceId); // valide l'appartenance au compte
      ws = workspaceId;
    }
    const normalizedEmail = email.trim().toLowerCase();
    const exists = await this.members.findOne({ where: { accountId, email: normalizedEmail } });
    if (exists) throw new BadRequestException('member already exists');
    const token = randomBytes(32).toString('base64url');
    const invitation = await this.invitations.save(this.invitations.create({
      accountId, workspaceId: ws, email: normalizedEmail, role, tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), acceptedAt: null,
    }));
    // Email delivery is intentionally external to this API. Return the one-time secret
    // only to the inviting administrator so it can be passed through an approved channel.
    return { id: invitation.id, email: invitation.email, role: invitation.role, workspaceId: invitation.workspaceId, expiresAt: invitation.expiresAt, acceptanceToken: token };
  }

  async setMemberRole(userId: string, memberId: string, role: string): Promise<Member> {
    if (!ROLES.includes(role) || role === 'owner') throw new BadRequestException('invalid role');
    const member = await this.requireMember(userId, memberId);
    if (member.role === 'owner') throw new BadRequestException('cannot change owner');
    await this.members.update(memberId, { role });
    return this.members.findOneByOrFail({ id: memberId });
  }

  /** Affecte/déplace un membre vers une équipe, ou le retire de toute équipe (workspaceId null). */
  async moveMember(userId: string, memberId: string, workspaceId: string | null): Promise<Member> {
    const member = await this.requireMember(userId, memberId);
    let ws: string | null = null;
    if (workspaceId) {
      const target = await this.getWorkspace(userId, workspaceId); // valide l'appartenance au compte
      if (target.accountId !== member.accountId) throw new ForbiddenException('cross-account move');
      ws = workspaceId;
    }
    await this.members.update(memberId, { workspaceId: ws });
    return this.members.findOneByOrFail({ id: memberId });
  }

  async removeMember(userId: string, memberId: string): Promise<{ ok: true }> {
    const member = await this.requireMember(userId, memberId);
    if (member.role === 'owner') throw new BadRequestException('cannot remove owner');
    await this.members.delete(memberId);
    return { ok: true };
  }

  private async requireMember(userId: string, memberId: string): Promise<Member> {
    const accountId = await this.requireAccountId(userId);
    const member = await this.members.findOne({ where: { id: memberId } });
    if (!member || member.accountId !== accountId) throw new NotFoundException('member not found');
    return member;
  }

  // --- helpers --------------------------------------------------------------

  private async requireAccountId(userId: string): Promise<string> {
    const user = await this.users.findById(userId);
    if (user?.orgId) return user.orgId;
    // Lazy-provision: aucun account encore -> en créer un (self-serve).
    const acc = await this.ensureAccount(userId, user?.email ?? 'user', `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim());
    return acc.id;
  }
}
