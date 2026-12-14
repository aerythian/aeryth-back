import { Injectable } from '@nestjs/common';

type Connector = {
  id: string;
  label: string;
  baseUrl: string;
  region: 'global' | 'eu';
  private: boolean;
  keyEnv?: string;
  streamUsage?: boolean;
};

const presets: Connector[] = [
  { id: 'together', label: 'Together AI', baseUrl: 'https://api.together.ai/v1', region: 'global', private: false, keyEnv: 'TOGETHER_API_KEY', streamUsage: true },
  { id: 'cohere', label: 'Cohere', baseUrl: 'https://api.cohere.ai/compatibility/v1', region: 'global', private: false, keyEnv: 'COHERE_API_KEY' },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', region: 'global', private: false, keyEnv: 'OPENAI_API_KEY', streamUsage: true },
  { id: 'mistral', label: 'Mistral AI', baseUrl: 'https://api.mistral.ai/openai/v1', region: 'global', private: false, keyEnv: 'MISTRAL_API_KEY' },
];

function parseConnector(value: unknown): Connector {
  if (!value || typeof value !== 'object') throw new Error('Invalid inference connector');
  const c = value as Partial<Connector>;
  if (
    !c.id || !/^[a-z][a-z0-9-]{0,47}$/.test(c.id) ||
    typeof c.label !== 'string' || !c.label.trim() || c.label.length > 80 ||
    typeof c.baseUrl !== 'string' || (c.region !== 'global' && c.region !== 'eu') ||
    typeof c.private !== 'boolean' ||
    (c.keyEnv !== undefined && !/^[A-Z][A-Z0-9_]*$/.test(c.keyEnv))
  ) throw new Error('Invalid inference connector');
  const url = new URL(c.baseUrl);
  if (
    (url.protocol !== 'https:' && !(c.private && url.protocol === 'http:')) ||
    url.username || url.password || url.search || url.hash
  ) throw new Error('Invalid inference connector URL');
  return { id: c.id, label: c.label, baseUrl: url.href.replace(/\/+$/, ''), region: c.region, private: c.private, keyEnv: c.keyEnv, streamUsage: c.streamUsage === true };
}

@Injectable()
export class GatewayConnectors {
  private readonly connectors = new Map(presets.map((item) => [item.id, item]));

  constructor() {
    const raw = process.env.AERYTH_GATEWAY_CONNECTORS;
    if (!raw) return;
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) throw new Error('AERYTH_GATEWAY_CONNECTORS must be an array');
    for (const entry of entries) {
      const connector = parseConnector(entry);
      if (this.connectors.has(connector.id)) throw new Error('Inference connector IDs must be unique');
      this.connectors.set(connector.id, connector);
    }
  }

  get(id: string) {
    const connector = this.connectors.get(id);
    if (!connector) return undefined;
    const key = connector.keyEnv ? process.env[connector.keyEnv]?.trim() : undefined;
    return { ...connector, key, ready: !connector.keyEnv || Boolean(key) };
  }

  list() {
    return [...this.connectors.keys()].map((id) => {
      const { label, region, private: isPrivate, keyEnv, ready } = this.get(id)!;
      return { id, label, region, private: isPrivate, ready, keyEnv };
    });
  }
}
