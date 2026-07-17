import { AssistantController } from '../../src/assistant/assistant.controller';
describe('AssistantController', () => {
  it('passes the resolved caller identity and defaults absent history', async () => {
    const assistant = { ask: jest.fn(), chat: jest.fn(), recommendations: jest.fn() };
    const controller = new AssistantController(assistant as any); const req = { user: { orgId: 'org-1', userId: 'u1' } } as any;
    await controller.ask({ question: 'q' }, req); await controller.chat({ question: 'q' }, req); await controller.recommendations(req);
    expect(assistant.ask).toHaveBeenCalledWith(req.user, 'q');
    expect(assistant.chat).toHaveBeenCalledWith(req.user, 'q', []);
    expect(assistant.recommendations).toHaveBeenCalledWith('org-1');
  });
});
