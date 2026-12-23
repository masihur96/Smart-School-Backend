import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { UsersService } from '../users/users.service';
import { User, UserRole } from '../users/entities/user.entity';

interface AuthorizationCodeEntry {
  code: string;
  clientId: string;
  redirectUri: string;
  userId: string;
  role: UserRole;
  schoolId: string | null;
  classIds: string[];
  sectionIds: string[];
  scope: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  expiresAt: number;
}

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  scope?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
}

@Injectable()
export class McpOAuthService {
  private readonly logger = new Logger(McpOAuthService.name);
  private readonly authCodes = new Map<string, AuthorizationCodeEntry>();
  private readonly CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
  private readonly ACCESS_TOKEN_TTL_SECONDS = 86400; // 24 hours

  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
  ) {}

  getIssuer(req: Request): string {
    const configured = this.configService.get<string>('OAUTH_ISSUER')?.trim();
    if (configured) {
      return configured.replace(/\/+$/, '');
    }
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = Array.isArray(protoHeader)
      ? protoHeader[0]
      : protoHeader?.split(',')[0]?.trim() || req.protocol || 'http';
    const hostHeader = req.headers['x-forwarded-host'];
    const host = Array.isArray(hostHeader)
      ? hostHeader[0]
      : hostHeader?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
    return `${proto}://${host}`;
  }

  getProtectedResourceMetadata(req: Request) {
    const issuer = this.getIssuer(req);
    return {
      resource: `${issuer}/mcp`,
      authorization_servers: [issuer],
      bearer_methods_supported: ['header'],
      scopes_supported: ['mcp:read', 'school:read'],
    };
  }

  getAuthorizationServerMetadata(req: Request) {
    const issuer = this.getIssuer(req);
    return {
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: [
        'client_secret_post',
        'client_secret_basic',
        'none',
      ],
      scopes_supported: ['mcp:read', 'school:read'],
      code_challenge_methods_supported: ['S256'],
    };
  }

  validateAuthorizeRequest(params: AuthorizeParams): {
    clientId: string;
    redirectUri: string;
    scope: string;
    state?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
  } {
    if (params.response_type !== 'code') {
      throw new BadRequestException('Unsupported response_type. Expected "code".');
    }

    const clientId = params.client_id?.trim();
    if (!clientId) {
      throw new BadRequestException('Missing client_id');
    }
    this.assertValidClientId(clientId);

    const redirectUri = params.redirect_uri?.trim();
    if (!redirectUri) {
      throw new BadRequestException('Missing redirect_uri');
    }
    this.assertAllowedRedirectUri(redirectUri);

    const codeChallenge = params.code_challenge?.trim();
    const codeChallengeMethod = params.code_challenge_method?.trim();
    if (codeChallenge) {
      if (codeChallengeMethod && codeChallengeMethod !== 'S256') {
        throw new BadRequestException(
          'Unsupported code_challenge_method. Only "S256" is supported.',
        );
      }
    }

    return {
      clientId,
      redirectUri,
      scope: params.scope?.trim() || 'mcp:read',
      state: params.state,
      codeChallenge,
      codeChallengeMethod: codeChallenge ? 'S256' : undefined,
    };
  }

  async authenticateUser(identifier: string, password: string): Promise<User> {
    if (!identifier?.trim() || !password) {
      throw new UnauthorizedException('Email/phone and password are required');
    }

    const user = await this.usersService.findByEmailOrPhone(identifier.trim());
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const valid = await this.usersService.validatePassword(password, user.password);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Your account is deactivated');
    }

    if (!user.schoolId && user.role !== UserRole.SUPER_ADMIN) {
      throw new UnauthorizedException('User account is not assigned to a school');
    }

    return user;
  }

  createAuthorizationCode(
    validated: ReturnType<McpOAuthService['validateAuthorizeRequest']>,
    user: User,
  ): string {
    this.purgeExpiredCodes();
    const code = randomBytes(32).toString('base64url');
    this.authCodes.set(code, {
      code,
      clientId: validated.clientId,
      redirectUri: validated.redirectUri,
      userId: user.id,
      role: user.role,
      schoolId: user.schoolId ?? null,
      classIds: Array.isArray(user.classIds) ? user.classIds : [],
      sectionIds: Array.isArray(user.sectionIds) ? user.sectionIds : [],
      scope: validated.scope,
      codeChallenge: validated.codeChallenge,
      codeChallengeMethod: validated.codeChallengeMethod,
      expiresAt: Date.now() + this.CODE_TTL_MS,
    });
    return code;
  }

  async exchangeToken(
    body: Record<string, any>,
    authHeader?: string,
  ): Promise<{
    access_token: string;
    token_type: 'Bearer';
    expires_in: number;
    refresh_token: string;
    scope: string;
  }> {
    const grantType = body?.grant_type;
    const { clientId, clientSecret } = this.extractClientCredentials(body, authHeader);

    if (!clientId) {
      throw new UnauthorizedException('Missing client_id');
    }
    this.assertValidClientId(clientId);

    if (grantType === 'authorization_code') {
      const code = body?.code?.trim();
      const redirectUri = body?.redirect_uri?.trim();
      const codeVerifier = body?.code_verifier?.trim();

      if (!code || !redirectUri) {
        throw new BadRequestException('Missing code or redirect_uri');
      }

      const entry = this.authCodes.get(code);
      // Single-use: delete immediately on lookup
      if (entry) {
        this.authCodes.delete(code);
      }

      if (!entry || entry.expiresAt < Date.now()) {
        throw new UnauthorizedException('Invalid or expired authorization code');
      }

      if (entry.clientId !== clientId || entry.redirectUri !== redirectUri) {
        throw new UnauthorizedException('client_id or redirect_uri mismatch');
      }

      // Verify PKCE S256 if code_challenge was used
      if (entry.codeChallenge) {
        if (!codeVerifier) {
          throw new BadRequestException('Missing code_verifier for PKCE');
        }
        const computed = createHash('sha256')
          .update(codeVerifier)
          .digest('base64url');
        if (!this.safeEqual(computed, entry.codeChallenge)) {
          throw new UnauthorizedException('Invalid PKCE code_verifier');
        }
      } else {
        // Without PKCE, require valid client_secret if configured
        this.assertValidClientSecretIfConfigured(clientSecret, true);
      }

      // If client_secret was provided alongside PKCE, still validate it
      if (clientSecret) {
        this.assertValidClientSecretIfConfigured(clientSecret, false);
      }

      return this.issueTokens({
        sub: entry.userId,
        role: entry.role,
        schoolId: entry.schoolId,
        classIds: entry.classIds,
        sectionIds: entry.sectionIds,
        scope: entry.scope,
      });
    }

    if (grantType === 'refresh_token') {
      if (clientSecret) {
        this.assertValidClientSecretIfConfigured(clientSecret, false);
      }

      const refreshToken = body?.refresh_token?.trim();
      if (!refreshToken) {
        throw new BadRequestException('Missing refresh_token');
      }

      try {
        const secret = this.configService.get<string>('JWT_SECRET', 'your-secret-key');
        const payload = await this.jwtService.verifyAsync<{
          sub: string;
          scope?: string;
        }>(refreshToken, { secret });

        const user = await this.usersService.findById(payload.sub);
        if (!user || !user.isActive) {
          throw new UnauthorizedException('User account is invalid or deactivated');
        }

        return this.issueTokens({
          sub: user.id,
          role: user.role,
          schoolId: user.schoolId ?? null,
          classIds: Array.isArray(user.classIds) ? user.classIds : [],
          sectionIds: Array.isArray(user.sectionIds) ? user.sectionIds : [],
          scope: payload.scope || 'mcp:read',
        });
      } catch (err) {
        if (err instanceof UnauthorizedException) throw err;
        throw new UnauthorizedException('Invalid or expired refresh_token');
      }
    }

    throw new BadRequestException(
      'Unsupported grant_type. Expected "authorization_code" or "refresh_token".',
    );
  }

  renderLoginPage(
    params: AuthorizeParams,
    errorMessage?: string,
  ): string {
    const esc = (v?: string) =>
      (v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const errorHtml = errorMessage
      ? `<div class="error">${esc(errorMessage)}</div>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Smart School - Sign In to Connect</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f3f6fb; color: #1e293b; padding: 16px; }
    .card { width: 100%; max-width: 400px; background: #fff; border-radius: 12px; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08); padding: 28px; }
    h1 { margin: 0 0 6px; font-size: 20px; font-weight: 700; color: #0f172a; }
    p.sub { margin: 0 0 20px; font-size: 13px; color: #64748b; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; color: #334155; }
    input[type="text"], input[type="password"] { width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; margin-bottom: 14px; }
    input:focus { outline: none; border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,0.12); }
    button { width: 100%; padding: 11px; border: 0; border-radius: 8px; background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
    button:hover { background: #1d4ed8; }
    .error { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; border-radius: 8px; padding: 10px 12px; font-size: 13px; margin-bottom: 14px; }
    .scope { margin-top: 14px; font-size: 12px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Smart School MCP</h1>
    <p class="sub">Sign in with your Smart School account to authorize read-only access.</p>
    ${errorHtml}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="response_type" value="${esc(params.response_type)}" />
      <input type="hidden" name="client_id" value="${esc(params.client_id)}" />
      <input type="hidden" name="redirect_uri" value="${esc(params.redirect_uri)}" />
      <input type="hidden" name="scope" value="${esc(params.scope)}" />
      <input type="hidden" name="state" value="${esc(params.state)}" />
      <input type="hidden" name="code_challenge" value="${esc(params.code_challenge)}" />
      <input type="hidden" name="code_challenge_method" value="${esc(params.code_challenge_method)}" />
      <label for="identifier">Email or Phone</label>
      <input id="identifier" name="identifier" type="text" required autocomplete="username" placeholder="admin@school.edu" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required autocomplete="current-password" />
      <button type="submit">Authorize &amp; Connect</button>
    </form>
    <div class="scope">Requested scope: ${esc(params.scope || 'mcp:read')}</div>
  </div>
</body>
</html>`;
  }

  private issueTokens(payload: {
    sub: string;
    role: UserRole;
    schoolId: string | null;
    classIds: string[];
    sectionIds: string[];
    scope: string;
  }) {
    const secret = this.configService.get<string>('JWT_SECRET', 'your-secret-key');
    const access_token = this.jwtService.sign(payload, {
      secret,
      expiresIn: this.ACCESS_TOKEN_TTL_SECONDS,
    });
    const refresh_token = this.jwtService.sign(
      { sub: payload.sub, scope: payload.scope },
      { secret, expiresIn: '7d' },
    );

    return {
      access_token,
      token_type: 'Bearer' as const,
      expires_in: this.ACCESS_TOKEN_TTL_SECONDS,
      refresh_token,
      scope: payload.scope,
    };
  }

  private extractClientCredentials(
    body: Record<string, any>,
    authHeader?: string,
  ): { clientId?: string; clientSecret?: string } {
    if (authHeader?.startsWith('Basic ')) {
      try {
        const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
        const idx = decoded.indexOf(':');
        if (idx !== -1) {
          return {
            clientId: decodeURIComponent(decoded.slice(0, idx)),
            clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
          };
        }
      } catch {
        // Fall through to body params
      }
    }
    return {
      clientId: body?.client_id?.trim(),
      clientSecret: body?.client_secret?.trim(),
    };
  }

  private assertValidClientId(clientId: string): void {
    const configuredId = this.configService.get<string>('OAUTH_CLIENT_ID')?.trim();
    if (!configuredId) {
      throw new UnauthorizedException('OAuth server is not configured (OAUTH_CLIENT_ID missing)');
    }
    if (!this.safeEqual(clientId, configuredId)) {
      throw new UnauthorizedException('Invalid client_id');
    }
  }

  private assertValidClientSecretIfConfigured(
    clientSecret: string | undefined,
    required: boolean,
  ): void {
    const configuredSecret = this.configService.get<string>('OAUTH_CLIENT_SECRET')?.trim();
    if (!configuredSecret) return;
    if (!clientSecret) {
      if (required) {
        throw new UnauthorizedException('Missing client_secret');
      }
      return;
    }
    if (!this.safeEqual(clientSecret, configuredSecret)) {
      throw new UnauthorizedException('Invalid client_secret');
    }
  }

  private assertAllowedRedirectUri(redirectUri: string): void {
    const raw = this.configService.get<string>('OAUTH_REDIRECT_URIS', '');
    const allowlist = raw
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    if (allowlist.length === 0) {
      throw new BadRequestException('No OAUTH_REDIRECT_URIS configured on server');
    }

    if (!allowlist.includes(redirectUri)) {
      this.logger.warn(`Blocked unallowlisted OAuth redirect_uri: ${redirectUri}`);
      throw new BadRequestException('redirect_uri is not in OAUTH_REDIRECT_URIS allowlist');
    }
  }

  private purgeExpiredCodes(): void {
    const now = Date.now();
    for (const [key, entry] of this.authCodes.entries()) {
      if (entry.expiresAt < now) {
        this.authCodes.delete(key);
      }
    }
  }

  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
  }
}
