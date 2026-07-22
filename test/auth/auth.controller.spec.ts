import { AuthController } from '../../src/auth/auth.controller';

describe('AuthController session contract', () => {
  const response = () => ({ cookie: jest.fn(), clearCookie: jest.fn() });
  const user = { id: 'u1', email: 'user@example.com' };

  it.each([
    ['register', { organizationName: 'Acme', organizationIdentifier: 'acme', email: user.email, password: 'password123' }, 'Registration successful'],
    ['acceptInvitation', { token: 'token', email: user.email, password: 'password123', firstName: 'A', lastName: 'B' }, 'Invitation accepted'],
    ['login', { email: user.email, password: 'password123' }, 'Login successful'],
  ] as const)('%s issues httpOnly auth and csrf cookies', async (method, dto, message) => {
    const auth = { register: jest.fn().mockResolvedValue({ user, token: 'jwt' }), acceptInvitation: jest.fn().mockResolvedValue({ user, token: 'jwt' }), login: jest.fn().mockResolvedValue({ user, token: 'jwt' }) };
    const controller = new AuthController(auth as any); const res = response();
    await expect((controller as any)[method](dto, res)).resolves.toEqual({ message, user });
    expect(res.cookie).toHaveBeenCalledWith('auth-token', 'jwt', expect.objectContaining({ httpOnly: true, sameSite: 'lax' }));
    expect(res.cookie).toHaveBeenCalledWith('csrf-token', expect.any(String), expect.objectContaining({ sameSite: 'lax' }));
  });

  it('revokes sessions and clears both browser cookies on logout', async () => {
    const auth = { logout: jest.fn(), getUser: jest.fn().mockResolvedValue(user) };
    const controller = new AuthController(auth as any); const res = response();
    await expect(controller.logout({ user: { userId: 'u1' } } as any, res as any)).resolves.toEqual({ message: 'Logout successful' });
    expect(auth.logout).toHaveBeenCalledWith('u1');
    expect(res.clearCookie).toHaveBeenCalledWith('auth-token');
    // The CSRF cookie is scoped to COOKIE_DOMAIN when set, and a clear only matches a
    // cookie of identical scope — so the domain has to be repeated here or logout would
    // leave it behind. Undefined in tests, where the variable is unset.
    expect(res.clearCookie).toHaveBeenCalledWith('csrf-token', { domain: undefined });
    await expect(controller.me({ user: { userId: 'u1' } } as any)).resolves.toEqual(user);
  });

  describe('with COOKIE_DOMAIN configured', () => {
    // COOKIE_DOMAIN is read once at module load, so the module has to be re-imported
    // with the variable in place rather than set on an already-loaded controller.
    const withDomain = async () => {
      jest.resetModules();
      process.env.COOKIE_DOMAIN = '.example.com';
      const mod = await import('../../src/auth/auth.controller');
      delete process.env.COOKIE_DOMAIN;
      return mod.AuthController;
    };

    it('scopes the csrf cookie and drops the legacy host-only one on login', async () => {
      const Scoped = await withDomain();
      const auth = { login: jest.fn().mockResolvedValue({ user, token: 'jwt' }) };
      const res = response();
      await (new Scoped(auth as any) as any).login({ email: user.email, password: 'password123' }, res);

      expect(res.cookie).toHaveBeenCalledWith('csrf-token', expect.any(String), expect.objectContaining({ domain: '.example.com' }));
      // Without this clear the browser holds two csrf-token cookies and sends both;
      // the server reads only the first, which is never the one the front read back.
      expect(res.clearCookie).toHaveBeenCalledWith('csrf-token');
      // The session cookie stays host-only — widening it would expose it to siblings.
      expect(res.cookie).toHaveBeenCalledWith('auth-token', 'jwt', expect.not.objectContaining({ domain: expect.anything() }));
    });

    it('clears both csrf scopes on logout', async () => {
      const Scoped = await withDomain();
      const auth = { logout: jest.fn() };
      const res = response();
      await new Scoped(auth as any).logout({ user: { userId: 'u1' } } as any, res as any);

      expect(res.clearCookie).toHaveBeenCalledWith('csrf-token', { domain: '.example.com' });
      expect(res.clearCookie).toHaveBeenCalledWith('csrf-token');
    });
  });
});
