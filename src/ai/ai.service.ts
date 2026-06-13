import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI, FunctionDeclaration, Content, Part } from '@google/genai';
import { readFile } from 'fs/promises';
import { join, resolve } from 'path';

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
  private readonly client: GoogleGenAI;
  private readonly model: string;
  private readonly promptsDir: string;

  constructor(private config: ConfigService) {
    const apiKey = this.config.get<string>('GOOGLE_AI_API_KEY');
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY must be set');

    this.client = new GoogleGenAI({ apiKey });
    this.model = this.config.get<string>('GEMMA_MODEL', 'gemini-2.5-flash');
    this.promptsDir = resolve(this.config.get<string>('PROMPTS_DIR', './prompts'));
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

    const response = await this.client.models.generateContent({
      model: this.model,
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

  async chat(files: string[], query: string, context?: string): Promise<string> {
    const prompt = await this.buildPrompt(files, query, context);
    const response = await this.client.models.generateContent({ model: this.model, contents: prompt });
    const text = response.text;
    if (!text) throw new InternalServerErrorException('Empty response from model');
    return text;
  }

  async *chatStream(files: string[], query: string, context?: string): AsyncGenerator<string> {
    const prompt = await this.buildPrompt(files, query, context);
    const stream = await this.client.models.generateContentStream({ model: this.model, contents: prompt });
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
      const response = await this.client.models.generateContent({
        model: this.model,
        contents,
        config: { systemInstruction, ...toolConfig },
      });

      const calls = response.functionCalls ?? [];
      if (calls.length === 0) {
        return { answer: response.text ?? '', toolCalls };
      }

      // Rejoue le tour du modèle (la demande d'appel) avant d'y répondre.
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
    const final = await this.client.models.generateContent({
      model: this.model,
      contents,
      config: { systemInstruction },
    });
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
