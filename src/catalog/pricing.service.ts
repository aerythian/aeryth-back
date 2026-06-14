import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { ModelPricing } from '../entities/model-pricing.entity';

/**
 * Source de vérité tarif/CO2. Prix synchronisés depuis OpenRouter /models (réel),
 * facteur CO2 seedé en DB puis éditable (OpenRouter ne fournit pas le CO2).
 * Cache mémoire rechargé après chaque sync — `computeCostUsd/Co2g` sont synchrones (appelés à l'ingest).
 */
interface Rate {
  priceIn: number; // USD / token
  priceOut: number; // USD / token
  co2Per1k: number; // g eq. / 1k tokens
}

/** Repli si modèle inconnu en DB (≈ moyenne marché, conservateur). */
const FALLBACK: Rate = { priceIn: 5e-6, priceOut: 15e-6, co2Per1k: 2.5 };

/**
 * Facteurs CO2 par défaut (g eq./1k tokens), indexés par nom normalisé. Estimations
 * éditables en DB. Repli par famille via `defaultCo2For` si non listé.
 */
const CO2_DEFAULTS: Record<string, number> = {
  'claude-opus-4-8': 4.0,
  'claude-sonnet-4-6': 2.2,
  'gpt-5.5': 2.8,
  'gemini-2.5-flash': 1.2,
  'gemini-2.5-pro': 1.9,
};

@Injectable()
export class PricingService implements OnModuleInit {
  private readonly logger = new Logger(PricingService.name);
  private readonly baseUrl: string;
  /** Cache nom normalisé → tarif. */
  private cache = new Map<string, Rate>();

  constructor(
    @InjectRepository(ModelPricing) private readonly repo: Repository<ModelPricing>,
    private readonly config: ConfigService,
  ) {
    this.baseUrl = this.config
      .get<string>('OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1')
      .replace(/\/$/, '');
  }

  onModuleInit(): void {
    // Non-bloquant: ne retarde pas le démarrage du serveur HTTP. Le cache se remplit
    // en arrière-plan; computeCost/Co2 retombent sur les defaults tant qu'il n'est pas prêt.
    void this.loadCache()
      .then(() => this.sync())
      .catch((e) => this.logger.warn(`pricing init au boot échoué: ${e.message}`));
  }

  /** Normalise un nom de modèle pour le matching (usage_events.model ⇄ OpenRouter id). */
  static normalize(model: string): string {
    return model
      .toLowerCase()
      .replace(/^[^/]+\//, '') // retire le préfixe provider OpenRouter (anthropic/…)
      .replace(/:free$/, '')
      .replace(/[._]/g, '-') // claude-opus-4.8 ⇄ claude-opus-4-8
      .replace(/-\d{8}$/, '') // retire l'horodatage de release (…-20251001)
      .trim();
  }

  private defaultCo2For(normalized: string): number {
    if (CO2_DEFAULTS[normalized]) return CO2_DEFAULTS[normalized];
    if (normalized.includes('opus')) return 4.0;
    if (normalized.includes('sonnet') || normalized.includes('gpt')) return 2.5;
    if (normalized.includes('haiku') || normalized.includes('flash') || normalized.includes('mini')) return 1.2;
    return FALLBACK.co2Per1k;
  }

  private async loadCache(): Promise<void> {
    const rows = await this.repo.find();
    const next = new Map<string, Rate>();
    for (const r of rows) {
      next.set(r.model, {
        priceIn: Number(r.priceIn),
        priceOut: Number(r.priceOut),
        co2Per1k: Number(r.co2Per1k),
      });
    }
    this.cache = next;
    this.logger.log(`cache tarifs chargé: ${next.size} modèles`);
  }

  private rateFor(model: string | null): Rate {
    if (!model) return FALLBACK;
    if (model.endsWith(':free')) return { priceIn: 0, priceOut: 0, co2Per1k: 1.0 };
    return this.cache.get(PricingService.normalize(model)) ?? FALLBACK;
  }

  computeCostUsd(model: string | null, tokensIn: number | null, tokensOut: number | null): number {
    const r = this.rateFor(model);
    return (tokensIn ?? 0) * r.priceIn + (tokensOut ?? 0) * r.priceOut;
  }

  computeCo2g(model: string | null, tokensIn: number | null, tokensOut: number | null): number {
    const r = this.rateFor(model);
    return (((tokensIn ?? 0) + (tokensOut ?? 0)) / 1000) * r.co2Per1k;
  }

  // --- gestion ---
  listPricing(): Promise<ModelPricing[]> {
    return this.repo.find({ order: { model: 'ASC' } });
  }

  /** Override admin: fige le prix/CO2 et marque `manual` (protégé du re-sync). */
  async upsertManual(model: string, patch: Partial<Pick<ModelPricing, 'priceIn' | 'priceOut' | 'co2Per1k'>>): Promise<ModelPricing> {
    const normalized = PricingService.normalize(model);
    let row = await this.repo.findOne({ where: { model: normalized } });
    if (!row) {
      row = this.repo.create({
        model: normalized,
        priceIn: String(FALLBACK.priceIn),
        priceOut: String(FALLBACK.priceOut),
        co2Per1k: String(this.defaultCo2For(normalized)),
      });
    }
    Object.assign(row, patch, { source: 'manual' });
    const saved = await this.repo.save(row);
    await this.loadCache();
    return saved;
  }

  /**
   * Synchronise les prix token depuis OpenRouter /models. Idempotent.
   * - upsert par nom normalisé; lignes `source=manual` non écrasées (prix), CO2 préservé.
   * - le CO2 reste la valeur existante, ou un défaut par famille à la création.
   */
  async sync(): Promise<{ synced: number; skipped: number }> {
    const res = await fetch(`${this.baseUrl}/models`);
    if (!res.ok) throw new Error(`OpenRouter /models ${res.status}`);
    const json = (await res.json()) as { data?: OpenRouterModel[] };
    const models = json.data ?? [];

    const existing = new Map((await this.repo.find()).map((r) => [r.model, r]));
    const now = new Date();
    let skipped = 0;
    // Map par nom normalisé → dédup les alias OpenRouter (variantes :free, slugs datés…)
    // qui s'effondrent sur le même `model`. Sans ça: dup key sur l'index unique.
    const toSave = new Map<string, ModelPricing>();

    for (const m of models) {
      const priceIn = Number(m.pricing?.prompt);
      const priceOut = Number(m.pricing?.completion);
      // -1 ou NaN = tarif non publié → on ignore (garde l'éventuelle valeur DB).
      if (!Number.isFinite(priceIn) || !Number.isFinite(priceOut) || priceIn < 0 || priceOut < 0) {
        skipped++;
        continue;
      }
      const normalized = PricingService.normalize(m.id);
      const row = existing.get(normalized) ?? toSave.get(normalized);
      if (row && row.source === 'manual') {
        skipped++;
        continue; // override admin: ne pas écraser
      }
      if (row) {
        row.priceIn = String(priceIn);
        row.priceOut = String(priceOut);
        row.openrouterId = m.id;
        row.syncedAt = now;
        toSave.set(normalized, row);
      } else {
        toSave.set(
          normalized,
          this.repo.create({
            model: normalized,
            openrouterId: m.id,
            priceIn: String(priceIn),
            priceOut: String(priceOut),
            co2Per1k: String(this.defaultCo2For(normalized)),
            source: 'openrouter',
            syncedAt: now,
          }),
        );
      }
    }

    const synced = toSave.size;
    if (toSave.size) await this.repo.save([...toSave.values()]);
    await this.loadCache();
    this.logger.log(`sync OpenRouter: ${synced} tarifs, ${skipped} ignorés`);
    return { synced, skipped };
  }
}

interface OpenRouterModel {
  id: string;
  pricing?: { prompt?: string; completion?: string };
}
