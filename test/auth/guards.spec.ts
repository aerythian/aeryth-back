import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { RolesGuard } from '../../src/auth/roles.guard';
import { IngestTokenGuard } from '../../src/common/ingest-token.guard';
import { IS_PUBLIC_KEY } from '../../src/auth/public.decorator';
import { AnalyticsController } from '../../src/analytics/analytics.controller';
import { IngestionController } from '../../src/analytics/ingestion.controller';
import { UserRole } from '../../src/entities/user.entity';

const contextFor = (request: Record<string, unknown>) => ({ switchToHttp: () => ({ getRequest: () => request }), getHandler: () => ({}), getClass: () => ({}) }) as any;

describe('authorization guards', () => {
  it('allows routes with no role metadata and blocks unauthorized roles', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(undefined) } as any;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(contextFor({ user: { role: UserRole.USER } }))).toBe(true);
    reflector.getAllAndOverride.mockReturnValue([UserRole.ADMIN]);
    expect(() => guard.canActivate(contextFor({ user: { role: UserRole.USER } }))).toThrow(ForbiddenException);
    expect(guard.canActivate(contextFor({ user: { role: UserRole.ADMIN } }))).toBe(true);
  });

  it('requires a matching csrf token for cookie-authenticated mutations', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as any;
    const guard = new CsrfGuard(reflector);
    const invalid = { method: 'POST', cookies: { 'auth-token': 'session', 'csrf-token': 'one' }, header: () => 'two' };
    expect(() => guard.canActivate(contextFor(invalid))).toThrow(ForbiddenException);
    const valid = { ...invalid, header: () => 'one' };
    expect(guard.canActivate(contextFor(valid))).toBe(true);
  });

  it('does not impose csrf on safe, public, or bearerless requests', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as any;
    const guard = new CsrfGuard(reflector);
    expect(guard.canActivate(contextFor({ method: 'GET', cookies: {} }))).toBe(true);
    expect(guard.canActivate(contextFor({ method: 'POST', cookies: {} }))).toBe(true);
    reflector.getAllAndOverride.mockReturnValue(true);
    expect(guard.canActivate(contextFor({ method: 'POST', cookies: { 'auth-token': 'x' } }))).toBe(true);
  });

  it('fails closed when the ingestion token is missing or wrong', () => {
    const before = process.env.INGEST_TOKEN;
    delete process.env.INGEST_TOKEN;
    expect(() => new IngestTokenGuard()).toThrow('INGEST_TOKEN');
    process.env.INGEST_TOKEN = 'ingest-secret';
    const guard = new IngestTokenGuard();
    expect(() => guard.canActivate(contextFor({ headers: { authorization: 'Bearer wrong' } }))).toThrow(UnauthorizedException);
    expect(guard.canActivate(contextFor({ headers: { authorization: 'Bearer ingest-secret' } }))).toBe(true);
    if (before === undefined) delete process.env.INGEST_TOKEN; else process.env.INGEST_TOKEN = before;
  });

  // Régression: les canaux d'ingestion s'authentifient par clé/token, pas par session.
  // Sans @Public(), le JwtAuthGuard global les rejette en 401 avant même que leur
  // propre guard ne voie la clé — le relais n'ingère plus rien, silencieusement.
  it.each([
    ['relais OSS (clé par machine)', IngestionController.prototype.ingest],
    ['proxy historique (token partagé)', AnalyticsController.prototype.ingest],
  ])('exposes the %s ingestion route without a session', (_label, handler) => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true);
  });
});
