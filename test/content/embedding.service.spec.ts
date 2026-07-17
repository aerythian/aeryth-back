import { EmbeddingService } from '../../src/content/embedding.service';
describe('EmbeddingService', () => {
  it('uses a deterministic normalized local fallback when no provider key is configured', async () => {
    const service = new EmbeddingService({ get: jest.fn().mockImplementation((_key: string, fallback?: string) => fallback) } as any);
    const one = await service.embed('abc'); const two = await service.embed('abc');
    expect(one).toEqual(two); expect(one).toHaveLength(768); expect(Math.hypot(...one)).toBeCloseTo(1);
  });
  it('uses provider embeddings when present and falls back after provider errors', async () => {
    const config = { get: jest.fn((key: string, fallback?: string) => key === 'GOOGLE_AI_API_KEY' ? 'key' : fallback) };
    const service = new EmbeddingService(config as any);
    (service as any).client = { models: { embedContent: jest.fn().mockResolvedValue({ embeddings: [{ values: [0.4, 0.5] }] }) } };
    await expect(service.embed('hello')).resolves.toEqual([0.4, 0.5]);
    (service as any).client.models.embedContent.mockRejectedValueOnce(new Error('offline'));
    await expect(service.embed('hello')).resolves.toHaveLength(768);
  });
});
