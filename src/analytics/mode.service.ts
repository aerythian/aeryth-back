import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProcessingPolicy } from '../entities/processing-policy.entity';
import { SetModeDto } from './dto/set-mode.dto';

/**
 * Source de vérité du mode de traitement (FR13 kill switch).
 * - rgpd (défaut): metadata-only.
 * - full: content-analysis. Gaté: legalBasis + dpiaRef + cseInformed requis (FR12).
 *
 * Repasser en rgpd est TOUJOURS autorisé sans condition (on peut toujours réduire l'intrusion).
 * Passer en full exige le gate complet.
 */
@Injectable()
export class ModeService {
  private readonly logger = new Logger(ModeService.name);

  constructor(
    @InjectRepository(ProcessingPolicy)
    private readonly repo: Repository<ProcessingPolicy>,
  ) {}

  async getMode(scope = 'global'): Promise<string> {
    const policy = await this.repo.findOne({ where: { scope } });
    return policy?.mode ?? 'rgpd';
  }

  async isFull(scope = 'global'): Promise<boolean> {
    return (await this.getMode(scope)) === 'full';
  }

  /** Content capture requires both the platform kill switch and the organization opt-in. */
  async isContentAnalysisEnabled(orgId: string | null): Promise<boolean> {
    if (!orgId || !(await this.isFull('global'))) return false;
    return this.isFull(`org:${orgId}`);
  }

  async getPolicy(scope: string): Promise<ProcessingPolicy | null> {
    return this.repo.findOne({ where: { scope } });
  }

  async setMode(dto: SetModeDto, updatedBy: string | null, scope = 'global'): Promise<ProcessingPolicy> {
    const legalBasis = dto.legalBasis?.trim();
    const dpiaRef = dto.dpiaRef?.trim();

    if (dto.mode === 'full') {
      // Gate compliance (FR12) — bloquant.
      if (!legalBasis || !dpiaRef || dto.cseInformed !== true) {
        throw new BadRequestException(
          'Passage en mode full interdit: legalBasis + dpiaRef + cseInformed=true requis (RGPD §6).',
        );
      }
    }

    const existing = await this.repo.findOne({ where: { scope } });
    const policy = this.repo.create({
      ...(existing ?? {}),
      scope,
      mode: dto.mode,
      legalBasis: dto.mode === 'full' ? legalBasis! : null,
      dpiaRef: dto.mode === 'full' ? dpiaRef! : null,
      cseInformed: dto.mode === 'full' ? true : false,
      updatedBy,
    });
    const saved = await this.repo.save(policy);
    this.logger.warn(`MODE [${scope}] → ${dto.mode} par ${updatedBy ?? 'system'} (kill switch FR13)`);
    return saved;
  }
}
