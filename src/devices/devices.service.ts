import { Injectable } from '@nestjs/common';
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
  async upsertKey(keySha256: string, userId: string, org?: string): Promise<KeyIdentity> {
    const existing = await this.keyRepo.findOne({ where: { keySha256 } });
    return this.keyRepo.save(this.keyRepo.create({ ...(existing ?? {}), keySha256, userId, org: org ?? null }));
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

  list(): Promise<Device[]> {
    return this.repo.find({ order: { updatedAt: 'DESC' } });
  }

  async upsert(ip: string, userId: string, hostname?: string, org?: string): Promise<Device> {
    const existing = await this.repo.findOne({ where: { ip } });
    return this.repo.save(
      this.repo.create({ ...(existing ?? {}), ip, userId, hostname: hostname ?? null, org: org ?? null }),
    );
  }
}
