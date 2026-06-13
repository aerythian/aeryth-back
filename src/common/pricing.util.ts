/**
 * Pricing (USD/1M tokens) + facteurs CO2 (g eq./1k tokens, estimations).
 * MVP: seedé en code. Évolution: table Postgres éditable par admin.
 */
interface Price {
  in: number;
  out: number;
  co2Per1k: number;
}

const PRICING: Record<string, Price> = {
  'claude-sonnet-4-6': { in: 3, out: 15, co2Per1k: 2.2 },
  'claude-opus-4-8': { in: 15, out: 75, co2Per1k: 4.0 },
  'gpt-5.5': { in: 5, out: 20, co2Per1k: 2.8 },
  'gemini-2.5-flash': { in: 0.3, out: 2.5, co2Per1k: 1.2 },
  'gemini-2.5-pro': { in: 2.5, out: 10, co2Per1k: 1.9 },
};

const DEFAULT: Price = { in: 5, out: 15, co2Per1k: 2.5 };

function priceFor(model: string | null): Price {
  if (!model) return DEFAULT;
  // Modèles OpenRouter ":free" → coût 0 (CO2 estimé bas, mais non nul).
  if (model.endsWith(':free')) return { in: 0, out: 0, co2Per1k: 1.0 };
  return PRICING[model] ?? DEFAULT;
}

/** Déduit le provider depuis le nom du modèle (pour l'affichage par modèle). */
export function providerForModel(model: string | null): string {
  if (!model) return 'unknown';
  const m = model.toLowerCase();
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('gpt') || m.startsWith('o1') || m.startsWith('o3')) return 'openai';
  if (m.includes('gemini')) return 'google';
  if (m.includes('mistral') || m.includes('mixtral')) return 'mistral';
  if (m.includes('llama') || m.includes('nemotron')) return 'meta';
  return 'other';
}

export function computeCostUsd(model: string | null, tokensIn: number | null, tokensOut: number | null): number {
  const p = priceFor(model);
  return ((tokensIn ?? 0) / 1_000_000) * p.in + ((tokensOut ?? 0) / 1_000_000) * p.out;
}

export function computeCo2g(model: string | null, tokensIn: number | null, tokensOut: number | null): number {
  const p = priceFor(model);
  return (((tokensIn ?? 0) + (tokensOut ?? 0)) / 1000) * p.co2Per1k;
}
