import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Device } from '../entities/device.entity';
import { KeyIdentity } from './key-identity.entity';

@Injectable()
export class DevicesService {
  constructor(
    @InjectRepository(Device)
    private readonly repo: Repository<Device>,
    @InjectRepository(KeyIdentity)
    private readonly keyRepo: Repository<KeyIdentity>,
  ) {}

  /** Résout une empreinte SHA-256 de clé API → identifiant employé. null si inconnue. */
  async resolveKey(keySha256: string): Promise<{ userId: string; org: string | null } | null> {
    const found = await this.keyRepo.findOne({ where: { keySha256 } });
    return found ? { userId: found.userId, org: found.org } : null;
  }

  /** Enregistre/maj une empreinte de clé → employé (dashboard/admin). */
  async upsertKey(keySha256: string, userId: string, orgId: string | null): Promise<KeyIdentity> {
    if (!orgId) throw new ForbiddenException('organization is required');
    const existing = await this.keyRepo.findOne({ where: { keySha256 } });
    if (existing?.org && existing.org !== orgId) throw new ForbiddenException('key identity belongs to another organization');
    return this.keyRepo.save(this.keyRepo.create({ ...(existing ?? {}), keySha256, userId, org: orgId }));
  }

  /**
   * Résout une IP → identifiant. Si inconnue: retourne l'IP elle-même (au moins traçable)
   * et crée une entrée "à nommer" pour qu'elle apparaisse dans le dashboard.
   */
  async resolve(ip: string): Promise<{ userId: string; hostname: string | null; org: string | null }> {
    const found = await this.repo.findOne({ where: { ip } });
    if (found) return { userId: found.userId, hostname: found.hostname, org: found.org };

    // Inconnu → auto-enregistrement avec l'IP comme identifiant provisoire.
    await this.repo.save(this.repo.create({ ip, userId: ip, hostname: null, org: null })).catch(() => undefined);
    return { userId: ip, hostname: null, org: null };
  }

  list(orgId: string | null): Promise<Device[]> {
    if (!orgId) return Promise.resolve([]);
    return this.repo.find({ where: { org: orgId }, order: { updatedAt: 'DESC' } });
  }

  listKeys(orgId: string | null): Promise<KeyIdentity[]> {
    if (!orgId) return Promise.resolve([]);
    return this.keyRepo.find({ where: { org: orgId }, order: { updatedAt: 'DESC' } });
  }

  async upsert(ip: string, userId: string, hostname: string | undefined, orgId: string | null): Promise<Device> {
    if (!orgId) throw new ForbiddenException('organization is required');
    const existing = await this.repo.findOne({ where: { ip } });
    if (existing?.org && existing.org !== orgId) throw new ForbiddenException('device belongs to another organization');
    return this.repo.save(
      this.repo.create({ ...(existing ?? {}), ip, userId, hostname: hostname ?? null, org: orgId }),
    );
  }
}
