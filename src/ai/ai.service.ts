import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { readFile } from 'fs/promises';
import { join, resolve } from 'path';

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
