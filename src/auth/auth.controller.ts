import { Controller, Post, Get, Body, Res, Req, HttpCode, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { randomBytes } from 'crypto';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';
import { Public } from './public.decorator';
import type { AuthenticatedRequest } from './authenticated-request.interface';

/**
 * Parent domain shared by the API and the web app, e.g. `.example.com`.
 *
 * Only the CSRF cookie uses it. That cookie is the one the browser's JS has to
 * read back (double-submit: the value returns as a header), and `document.cookie`
 * is scoped by host — so when the front is served from a different subdomain than
 * the API, a host-only cookie is simply invisible to it and every mutation fails
 * with "Missing CSRF token". Widening it to the shared parent makes it readable
 * from both.
 *
 * Unset in dev, where front and back are both `localhost` and already share
 * cookies (they ignore the port), and unset whenever both are served from one
 * origin — host-only is the tighter default.
 */
const COOKIE_DOMAIN = process.env.COOKIE_DOMAIN || undefined;

// Deliberately NOT widened to COOKIE_DOMAIN: the session cookie never needs to
// be read by JS, only sent back to this API, which a host-only cookie already
// does. Keeping it host-only means a neighbouring subdomain cannot see it.
const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

const CSRF_COOKIE_OPTIONS = {
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  domain: COOKIE_DOMAIN,
};

function setCsrfCookie(res: Response): void {
  // Anyone who visited before COOKIE_DOMAIN existed still holds a host-only
  // csrf-token. Left in place the browser sends BOTH, and cookie-parser keeps only
  // the first — which RFC 6265 orders as the older one, never the value the front
  // just read from the domain-scoped cookie. That mismatch is a permanent 403 the
  // user cannot escape without clearing cookies by hand, so drop the stale one.
  if (COOKIE_DOMAIN) res.clearCookie('csrf-token');
  res.cookie('csrf-token', randomBytes(32).toString('base64url'), CSRF_COOKIE_OPTIONS);
}

@ApiTags('auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(private authService: AuthService) {}

  @Post('register')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(201)
  @ApiOperation({ summary: 'Register a new user' })
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    const { user, token } = await this.authService.register(dto);
    res.cookie('auth-token', token, COOKIE_OPTIONS);
    setCsrfCookie(res);
    return { message: 'Registration successful', user };
  }

  @Post('accept-invitation')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(201)
  @ApiOperation({ summary: 'Accept a one-time organization invitation' })
  async acceptInvitation(@Body() dto: AcceptInvitationDto, @Res({ passthrough: true }) res: Response) {
    const { user, token } = await this.authService.acceptInvitation(dto);
    res.cookie('auth-token', token, COOKIE_OPTIONS);
    setCsrfCookie(res);
    return { message: 'Invitation accepted', user };
  }

  @Post('login')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({ summary: 'Login and receive JWT cookie' })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const { user, token } = await this.authService.login(dto);
    res.cookie('auth-token', token, COOKIE_OPTIONS);
    setCsrfCookie(res);
    return { message: 'Login successful', user };
  }

  @Get('csrf')
  @Public()
  @ApiOperation({ summary: 'Issue a CSRF cookie for cookie-authenticated browser requests' })
  csrf(@Res({ passthrough: true }) res: Response) {
    setCsrfCookie(res);
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Logout: revoke all sessions + clear cookie' })
  async logout(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response) {
    // Bump tokenVersion → invalidates every JWT for this user (all devices).
    await this.authService.logout(req.user.userId);
    res.clearCookie('auth-token');
    // Must repeat the domain: a clear only matches a cookie with the same scope,
    // so omitting it would leave the widened CSRF cookie in place after logout.
    res.clearCookie('csrf-token', { domain: COOKIE_DOMAIN });
    // And clear the host-only variant too, for sessions predating COOKIE_DOMAIN:
    // the scoped clear above does not match it, so it would survive logout.
    if (COOKIE_DOMAIN) res.clearCookie('csrf-token');
    return { message: 'Logout successful' };
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Get current authenticated user' })
  async me(@Req() req: AuthenticatedRequest) {
    return this.authService.getUser(req.user.userId);
  }
}
