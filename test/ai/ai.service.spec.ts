import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AiService } from '../../src/ai/ai.service';

function service() {
  const config = { get: jest.fn((key: string, fallback?: string) => key === 'GOOGLE_AI_API_KEY' ? 'key' : fallback) };
  return new AiService(config as any);
}

describe('AiService model fallback and tool safety', () => {
  it('falls back for quota errors but preserves structured classification bounds', async () => {
    const ai = service(); const generate = jest.fn().mockRejectedValueOnce({ status: 429 }).mockResolvedValue({ text: JSON.stringify({ classification: 'invalid', riskLevel: 'invalid', sensitivityScore: 150, categories: ['pii', 1] }) });
    (ai as any).client = { models: { generateContent: generate } }; (ai as any).models = ['first', 'second'];
    await expect(ai.classifyRisk('prompt')).resolves.toEqual({ classification: 'ambigu', riskLevel: 'low', sensitivityScore: 100, categories: ['pii'] });
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it('fails when every model is unavailable and contains unknown tool calls', async () => {
    const ai = service(); (ai as any).client = { models: { generateContent: jest.fn().mockRejectedValue({ status: 429 }) } }; (ai as any).models = ['only'];
    await expect(ai.generateJson('system', 'q')).rejects.toBeInstanceOf(ServiceUnavailableException);
    (ai as any).client = { models: { generateContent: jest.fn().mockResolvedValueOnce({ functionCalls: [{ id: '1', name: 'missing', args: {} }], candidates: [] }).mockResolvedValueOnce({ text: 'done', functionCalls: [] }) } }; (ai as any).models = ['only'];
    await expect(ai.generateWithTools({ systemInstruction: 's', userQuery: 'q', tools: [] })).resolves.toEqual({ answer: 'done', toolCalls: [{ name: 'missing', args: {}, result: { error: 'unknown tool: missing' } }] });
  });
  it('rejects prompt-file traversal', async () => {
    const ai = service(); await expect(ai.chat(['../secret'], 'q')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('streams through a fallback model and runs tool handlers across rounds', async () => {
    const ai = service();
    jest.spyOn(ai as any, 'buildPrompt').mockResolvedValue('prompt');
    const stream = async function* () { yield { text: 'one' }; yield { text: 'two' }; };
    const generateStream = jest.fn().mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce(stream());
    (ai as any).client = { models: { generateContentStream: generateStream } }; (ai as any).models = ['first', 'second'];
    const chunks: string[] = [];
    for await (const chunk of ai.chatStream([], 'query')) chunks.push(chunk);
    expect(chunks).toEqual(['one', 'two']);

    const handler = jest.fn().mockResolvedValue({ value: 1 });
    const generate = jest.fn().mockResolvedValueOnce({ functionCalls: [{ id: '1', name: 'lookup', args: { id: 1 } }], candidates: [{ content: { role: 'model', parts: [{ text: 'tool', thoughtSignature: 'remove' }] } }] }).mockResolvedValueOnce({ text: 'answer', functionCalls: [] });
    (ai as any).client = { models: { generateContent: generate } }; (ai as any).models = ['only'];
    await expect(ai.generateWithTools({ systemInstruction: 's', userQuery: 'q', tools: [{ declaration: { name: 'lookup' } as any, handler }] })).resolves.toEqual({ answer: 'answer', toolCalls: [{ name: 'lookup', args: { id: 1 }, result: { value: 1 } }] });
    expect(handler).toHaveBeenCalledWith({ id: 1 });
  });

  it('returns direct chat/json results and rejects empty model responses', async () => {
    const ai = service(); jest.spyOn(ai as any, 'buildPrompt').mockResolvedValue('prompt');
    const generate = jest.fn().mockResolvedValueOnce({ text: 'chat' }).mockResolvedValueOnce({ text: '{"ok":true}' }).mockResolvedValueOnce({ text: '' });
    (ai as any).client = { models: { generateContent: generate } };
    await expect(ai.chat([], 'q')).resolves.toBe('chat');
    await expect(ai.generateJson('s', 'q')).resolves.toEqual({ ok: true });
    await expect(ai.classifyRisk('q')).rejects.toThrow('Empty classification response');
  });

  it('rejects absent configuration and propagates non-retryable model errors', async () => {
    expect(() => new AiService({ get: jest.fn() } as any)).toThrow('GOOGLE_AI_API_KEY must be set');
    const ai = service(); const error = new Error('bad request');
    (ai as any).client = { models: { generateContent: jest.fn().mockRejectedValue(error) } }; (ai as any).models = ['only'];
    await expect(ai.generateJson('system', 'query')).rejects.toBe(error);
    await expect(ai.chat(['missing.md'], 'query')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects exhausted streams and records handler failures while preserving round limits', async () => {
    const ai = service(); jest.spyOn(ai as any, 'buildPrompt').mockResolvedValue('prompt');
    (ai as any).client = { models: { generateContentStream: jest.fn().mockRejectedValue({ code: 429 }) } }; (ai as any).models = ['only'];
    const consume = async () => { for await (const _ of ai.chatStream([], 'q')) { /* consume */ } };
    await expect(consume()).rejects.toBeInstanceOf(ServiceUnavailableException);

    const handler = jest.fn().mockRejectedValue(new Error('tool down'));
    const generate = jest.fn().mockResolvedValueOnce({ functionCalls: [{ id: '1', name: 'broken', args: {} }], candidates: [{ content: { role: 'model' } }] }).mockResolvedValueOnce({ text: 'forced answer' });
    (ai as any).client = { models: { generateContent: generate } }; (ai as any).models = ['only'];
    await expect(ai.generateWithTools({ systemInstruction: 's', userQuery: 'q', maxRounds: 1, tools: [{ declaration: { name: 'broken' } as any, handler }] })).resolves.toEqual({ answer: 'forced answer', toolCalls: [{ name: 'broken', args: {}, result: { error: 'tool down' } }] });
  });
});
