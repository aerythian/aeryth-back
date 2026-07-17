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
};

function setCsrfCookie(res: Response): void {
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
    res.clearCookie('csrf-token');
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
