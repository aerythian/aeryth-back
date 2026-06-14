/**
 * Helpers modèle sans état. Le calcul coût/CO2 vit désormais dans `PricingService`
 * (tarifs DB synchronisés depuis OpenRouter — voir catalog/pricing.service.ts).
 */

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
