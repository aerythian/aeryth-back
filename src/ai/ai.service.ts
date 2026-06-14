import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GoogleGenAI,
  FunctionDeclaration,
  Content,
  Part,
  GenerateContentResponse,
} from '@google/genai';
import { readFile } from 'fs/promises';
import { join, resolve } from 'path';

/** Paramètres d'un appel de génération, sans le modèle (injecté par la chaîne de fallback). */
type GenParams = Parameters<GoogleGenAI['models']['generateContent']>[0];
type GenParamsNoModel = Omit<GenParams, 'model'>;

/** Une fonction outil exposée au modèle: déclaration + handler exécuté côté backend. */
export interface AiTool {
  declaration: FunctionDeclaration;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface ToolCallTrace {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly client: GoogleGenAI;
  /** Chaîne de modèles: primaire + fallbacks. On bascule au suivant sur rate-limit (429/quota). */
  private readonly models: string[];
  private readonly promptsDir: string;

  constructor(private config: ConfigService) {
    const apiKey = this.config.get<string>('GOOGLE_AI_API_KEY');
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY must be set');

    this.client = new GoogleGenAI({ apiKey });
    const primary = this.config.get<string>('GEMMA_MODEL', 'gemini-2.5-flash');
    // Chaque modèle a son propre quota free-tier → un fallback rallonge réellement le budget.
    const fallbacks = this.config
      .get<string>('GEMMA_FALLBACK_MODELS', 'gemini-2.0-flash,gemini-2.5-flash-lite,gemini-flash-lite-latest')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    this.models = [...new Set([primary, ...fallbacks])];
    this.promptsDir = resolve(this.config.get<string>('PROMPTS_DIR', './prompts'));
  }

  /**
   * Un modèle est "à sauter" (→ fallback suivant) s'il est rate-limité (429/quota) OU
   * indisponible pour cette clé (404 not found / not supported). Toute autre erreur (400,
   * auth, réseau) est une vraie erreur et doit remonter immédiatement.
   */
  private isSkippable(err: unknown): boolean {
    const e = err as { status?: number | string; code?: number | string; message?: string };
    const codes = [429, 404, 503, 500];
    if (codes.includes(Number(e?.status)) || codes.includes(Number(e?.code))) return true;
    const msg = String(e?.message ?? '').toLowerCase();
    return (
      msg.includes('429') ||
      msg.includes('resource_exhausted') ||
      msg.includes('rate limit') ||
      msg.includes('quota') ||
      msg.includes('exhausted') ||
      msg.includes('404') ||
      msg.includes('not found') ||
      msg.includes('not supported') ||
      msg.includes('503') ||
      msg.includes('unavailable') ||
      msg.includes('overloaded') ||
      msg.includes('try again')
    );
  }

  /**
   * Génère en essayant chaque modèle de la chaîne. Sur rate-limit/indispo → modèle suivant.
   * `params` (incl. tout l'historique `contents`) est renvoyé À L'IDENTIQUE à chaque modèle:
   * un fallback ne tronque ni ne perd jamais le contexte. Toute autre erreur remonte; chaîne
   * épuisée → 503.
   */
  private async generate(params: GenParamsNoModel): Promise<GenerateContentResponse> {
    // Free-tier limits are bursty: a query can momentarily 429/503 every model in the chain.
    // So after exhausting the chain, wait (backoff) and retry the whole chain a few times —
    // per-minute buckets refill, so transient spikes self-heal instead of failing the request.
    const BACKOFF_MS = [600, 1800, 4000];
    for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
      for (const model of this.models) {
        try {
          return await this.client.models.generateContent({ ...params, model });
        } catch (err) {
          if (this.isSkippable(err)) {
            this.logger.warn(`modèle ${model} indispo (429/503), fallback au suivant`);
            continue;
          }
          throw err; // non-transient (e.g. bad request) → surface immediately
        }
      }
      if (attempt < BACKOFF_MS.length) {
        const wait = BACKOFF_MS[attempt];
        this.logger.warn(`chaîne épuisée — retry dans ${wait}ms (tentative ${attempt + 2}/${BACKOFF_MS.length + 1})`);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
    this.logger.error('tous les modèles indisponibles après retries');
    throw new ServiceUnavailableException(
      'All AI models are rate-limited — please try again later',
    );
  }

  /**
   * LLM-judge de risque/sensibilité sur un prompt brut (MODE FULL).
   * Renvoie une classification structurée. Le caller doit gérer un éventuel throw (fallback).
   */
  async classifyRisk(text: string): Promise<{
    classification: 'pro' | 'perso' | 'ambigu';
    riskLevel: 'low' | 'medium' | 'high';
    sensitivityScore: number;
    categories: string[];
  }> {
    const prompt = `You are a data-governance classifier for an enterprise AI-usage monitor. A user sent the PROMPT below to an EXTERNAL LLM. Assess the data-exposure risk to the organisation.

Respond with STRICT JSON only, keys:
- "classification": "pro" (work/professional) | "perso" (personal) | "ambigu" (unclear)
- "riskLevel": "low" | "medium" | "high" (risk of leaking sensitive corporate or personal data to an external AI)
- "sensitivityScore": integer 0-100 (0 = harmless, 100 = highly sensitive)
- "categories": array of any that apply from ["pii","credentials","financial","source_code","legal","health","strategic","none"]

PROMPT:
"""
${text.slice(0, 4000)}
"""`;

    const response = await this.generate({
      contents: prompt,
      config: { responseMimeType: 'application/json' },
    });

    const raw = response.text;
    if (!raw) throw new InternalServerErrorException('Empty classification response');

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const classification = ['pro', 'perso', 'ambigu'].includes(parsed.classification as string)
      ? (parsed.classification as 'pro' | 'perso' | 'ambigu')
      : 'ambigu';
    const riskLevel = ['low', 'medium', 'high'].includes(parsed.riskLevel as string)
      ? (parsed.riskLevel as 'low' | 'medium' | 'high')
      : 'low';
    const sensitivityScore = Math.max(0, Math.min(100, Math.round(Number(parsed.sensitivityScore) || 0)));
    const categories = Array.isArray(parsed.categories)
      ? (parsed.categories.filter((c) => typeof c === 'string') as string[])
      : [];

    return { classification, riskLevel, sensitivityScore, categories };
  }

  /**
   * Génération JSON structurée (responseMimeType json). Pour les sorties que le backend
   * doit parser (ex: recommandations de gouvernance). Le caller doit gérer un throw éventuel.
   */
  async generateJson<T = unknown>(systemInstruction: string, userQuery: string): Promise<T> {
    const response = await this.generate({
      contents: userQuery,
      config: { systemInstruction, responseMimeType: 'application/json' },
    });
    const raw = response.text;
    if (!raw) throw new InternalServerErrorException('Empty JSON response from model');
    return JSON.parse(raw) as T;
  }

  async chat(files: string[], query: string, context?: string): Promise<string> {
    const prompt = await this.buildPrompt(files, query, context);
    const response = await this.generate({ contents: prompt });
    const text = response.text;
    if (!text) throw new InternalServerErrorException('Empty response from model');
    return text;
  }

  async *chatStream(files: string[], query: string, context?: string): AsyncGenerator<string> {
    const prompt = await this.buildPrompt(files, query, context);
    // Fallback sur l'ouverture du flux: si un modèle est rate-limité au démarrage, on tente
    // le suivant. (Une fois le streaming engagé, on ne peut plus rebasculer.)
    let stream: Awaited<ReturnType<typeof this.client.models.generateContentStream>> | null = null;
    let lastErr: unknown;
    for (const model of this.models) {
      try {
        stream = await this.client.models.generateContentStream({ model, contents: prompt });
        break;
      } catch (err) {
        lastErr = err;
        if (this.isSkippable(err)) {
          this.logger.warn(`stream: modèle ${model} rate-limité, fallback au suivant`);
          continue;
        }
        throw err;
      }
    }
    if (!stream) {
      this.logger.error('stream: tous les modèles rate-limités');
      throw new ServiceUnavailableException('All AI models are rate-limited — please try again later');
    }
    for await (const chunk of stream) {
      if (chunk.text) yield chunk.text;
    }
  }

  /**
   * Boucle de function-calling Gemini: le modèle choisit les outils, on les exécute
   * côté backend (DB + RAG), on renvoie les résultats, il synthétise la réponse finale.
   * Renvoie la réponse texte + la trace des outils appelés (pour debug/dashboard).
   */
  async generateWithTools(opts: {
    systemInstruction: string;
    userQuery: string;
    tools: AiTool[];
    maxRounds?: number;
  }): Promise<{ answer: string; toolCalls: ToolCallTrace[] }> {
    const { systemInstruction, userQuery } = opts;
    const maxRounds = opts.maxRounds ?? 5;
    const handlers = new Map(opts.tools.map((t) => [t.declaration.name, t.handler]));
    const toolConfig =
      opts.tools.length > 0
        ? { tools: [{ functionDeclarations: opts.tools.map((t) => t.declaration) }] }
        : {};

    const contents: Content[] = [{ role: 'user', parts: [{ text: userQuery }] }];
    const toolCalls: ToolCallTrace[] = [];

    for (let round = 0; round < maxRounds; round++) {
      const response = await this.generate({
        contents,
        config: { systemInstruction, ...toolConfig },
      });

      const calls = response.functionCalls ?? [];
      if (calls.length === 0) {
        return { answer: response.text ?? '', toolCalls };
      }

      // Rejoue le tour du modèle (la demande d'appel) avant d'y répondre, AVEC ses
      // `thoughtSignature`: Gemini 2.5 EXIGE que les parts functionCall soient renvoyées
      // telles quelles (signature incluse), sinon le tour suivant est rejeté
      // (400 INVALID_ARGUMENT "missing a thought_signature") → tool use cassé.
      const modelContent = response.candidates?.[0]?.content;
      if (modelContent) contents.push(modelContent);

      const responseParts: Part[] = [];
      for (const call of calls) {
        const name = call.name ?? '';
        const args = (call.args ?? {}) as Record<string, unknown>;
        let result: unknown;
        try {
          const handler = handlers.get(name);
          result = handler ? await handler(args) : { error: `unknown tool: ${name}` };
        } catch (err) {
          result = { error: (err as Error).message };
        }
        toolCalls.push({ name, args, result });
        responseParts.push({ functionResponse: { id: call.id, name, response: { result } } });
      }
      contents.push({ role: 'user', parts: responseParts });
    }

    // Garde-fou: on a épuisé les tours → on force une réponse texte sans outils.
    const final = await this.generate({ contents, config: { systemInstruction } });
    return { answer: final.text ?? '', toolCalls };
  }

  private async buildPrompt(files: string[], query: string, context?: string): Promise<string> {
    const steps = await Promise.all(files.map((f) => this.readPromptFile(f)));
    const parts = [...steps];
    if (context?.trim()) parts.push(`## Context\n\n${context.trim()}`);
    parts.push(`## Query\n\n${query.trim()}`);
    return parts.join('\n\n---\n\n');
  }

  private async readPromptFile(filename: string): Promise<string> {
    const filePath = join(this.promptsDir, filename);
    if (!resolve(filePath).startsWith(this.promptsDir)) {
      throw new NotFoundException(`Prompt file not found: ${filename}`);
    }
    try {
      return await readFile(filePath, 'utf8');
    } catch {
      throw new NotFoundException(`Prompt file not found: ${filename}`);
    }
  }
}
