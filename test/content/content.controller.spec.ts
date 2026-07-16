import { NotFoundException } from '@nestjs/common';
import { ContentController } from '../../src/content/content.controller';

describe('ContentController tenant argument propagation', () => {
  const req = { user: { userId: 'admin-1', orgId: 'org-1' } } as any;
  it('always supplies caller organization and actor to sensitive content reads', async () => {
    const content = { semanticSearch: jest.fn().mockResolvedValue({}), listRaw: jest.fn().mockResolvedValue([]), readRaw: jest.fn().mockResolvedValue({ eventRef: 'e1' }) };
    const controller = new ContentController(content as any);
    await controller.search({ query: 'secret', k: 5, userId: 'member-1' } as any, req);
    await controller.listRaw(req, '1000');
    await controller.readRaw(req, 'e1');
    expect(content.semanticSearch).toHaveBeenCalledWith('secret', 5, 'member-1', 'org-1');
    expect(content.listRaw).toHaveBeenCalledWith('org-1', 'admin-1', 1000);
    expect(content.readRaw).toHaveBeenCalledWith('org-1', 'admin-1', 'e1');
  });

  it('returns not found instead of exposing cross-tenant raw prompt existence', async () => {
    const controller = new ContentController({ readRaw: jest.fn().mockResolvedValue(null) } as any);
    await expect(controller.readRaw(req, 'foreign-event')).rejects.toBeInstanceOf(NotFoundException);
  });
});
