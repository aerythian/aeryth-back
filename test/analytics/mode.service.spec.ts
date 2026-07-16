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
    await expect(service.setMode({ mode: 'full', legalBasis: 'legitimate-interest', dpiaRef: 'DPIA-1', cseInformed: true } as any, 'admin-1')).resolves.toMatchObject({ mode: 'full', cseInformed: true });
    await expect(service.setMode({ mode: 'rgpd' } as any, 'admin-1')).resolves.toMatchObject({ mode: 'rgpd', legalBasis: null, cseInformed: false });
  });
});
