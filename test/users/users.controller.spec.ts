import { UsersController } from '../../src/users/users.controller';

describe('UsersController', () => {
  it('only reads and updates the authenticated user profile', async () => {
    const users = { findById: jest.fn().mockResolvedValue({ id: 'u1' }), updateProfile: jest.fn().mockResolvedValue({ id: 'u1', department: 'eng' }) };
    const controller = new UsersController(users as any); const req = { user: { userId: 'u1' } } as any;
    await expect(controller.getProfile(req)).resolves.toEqual({ id: 'u1' });
    await expect(controller.updateProfile(req, { department: 'eng' } as any)).resolves.toEqual({ id: 'u1', department: 'eng' });
    expect(users.findById).toHaveBeenCalledWith('u1');
    expect(users.updateProfile).toHaveBeenCalledWith('u1', { department: 'eng' });
  });
});
