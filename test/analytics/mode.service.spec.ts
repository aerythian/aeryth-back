import { BadRequestException } from '@nestjs/common';
import { ModeService } from '../../src/analytics/mode.service';

describe('ModeService compliance gate', () => {
  const repo = () => ({ findOne: jest.fn(), create: jest.fn((v) => v), save: jest.fn(async (v) => v) });
  it('defaults to metadata-only mode and enforces all full-mode compliance fields', async () => {
    const store = repo(); const service = new ModeService(store as any);
    await expect(service.getMode()).resolves.toBe('rgpd');
    await expect(service.isFull()).resolves.toBe(false);
    await expect(service.setMode({ mode: 'full' } as any, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
  });
  it('persists full controls and always allows return to rgpd', async () => {
    const store = repo(); const service = new ModeService(store as any);
    await expect(service.setMode({ mode: 'full', legalBasis: ' legitimate-interest ', dpiaRef: ' DPIA-1 ', cseInformed: true } as any, 'admin-1', 'org:org-1')).resolves.toMatchObject({ scope: 'org:org-1', mode: 'full', legalBasis: 'legitimate-interest', dpiaRef: 'DPIA-1', cseInformed: true });
    await expect(service.setMode({ mode: 'rgpd' } as any, 'admin-1')).resolves.toMatchObject({ mode: 'rgpd', legalBasis: null, cseInformed: false });
  });
  it('reads exact scopes and requires global plus organization opt-in for content analysis', async () => {
    const store = repo();
    store.findOne.mockImplementation(async ({ where: { scope } }: any) => ({ scope, mode: scope === 'global' || scope === 'org:org-1' ? 'full' : 'rgpd' }));
    const service = new ModeService(store as any);
    await expect(service.getPolicy('org:org-1')).resolves.toMatchObject({ mode: 'full' });
    await expect(service.isContentAnalysisEnabled('org-1')).resolves.toBe(true);
    await expect(service.isContentAnalysisEnabled('org-2')).resolves.toBe(false);
    await expect(service.isContentAnalysisEnabled(null)).resolves.toBe(false);
  });
});
