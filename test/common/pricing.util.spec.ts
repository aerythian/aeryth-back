import { providerForModel } from '../../src/common/pricing.util';
describe('providerForModel', () => {
  it.each([['claude-sonnet', 'anthropic'], ['gpt-5', 'openai'], ['gemini-pro', 'google'], ['mixtral', 'mistral'], ['llama-3', 'meta'], [null, 'unknown'], ['custom', 'other']])('maps %p to %s', (model, provider) => expect(providerForModel(model)).toBe(provider));
});
