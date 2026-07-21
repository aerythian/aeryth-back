export interface UsageRecordedV1 {
  type: 'usage.recorded';
  version: 1;
  id: string;
  orgId: string;
  occurredAt: string;
  data: {
    provider: string | null;
    model: string | null;
    tokensIn: number | null;
    tokensOut: number | null;
    latencyMs: number | null;
    costUsd: number;
    co2g: number | null;
    toolStatus: string;
    riskLevel: string | null;
    classification: string | null;
    host: string;
    userRef: string | null;
  };
}

export interface ConnectorHealth {
  ok: boolean;
  message: string;
}
