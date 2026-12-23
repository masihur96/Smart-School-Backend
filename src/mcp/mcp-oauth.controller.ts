import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { AuthorizeParams, McpOAuthService } from './mcp-oauth.service';

@ApiTags('OAuth Discovery')
@Public()
@Controller('.well-known')
export class McpWellKnownController {
  constructor(private readonly oauthService: McpOAuthService) {}

  @Get('oauth-protected-resource')
  @ApiOperation({ summary: 'RFC 9728 OAuth Protected Resource Metadata' })
  getProtectedResource(@Req() req: Request, @Res() res: Response): void {
    res.json(this.oauthService.getProtectedResourceMetadata(req));
  }

  @Get('oauth-protected-resource/mcp')
  @ApiOperation({ summary: 'RFC 9728 OAuth Protected Resource Metadata (/mcp)' })
  getProtectedResourceMcp(@Req() req: Request, @Res() res: Response): void {
    res.json(this.oauthService.getProtectedResourceMetadata(req));
  }

  @Get('oauth-authorization-server')
  @ApiOperation({ summary: 'RFC 8414 OAuth Authorization Server Metadata' })
  getAuthorizationServer(@Req() req: Request, @Res() res: Response): void {
    res.json(this.oauthService.getAuthorizationServerMetadata(req));
  }
}

@ApiTags('OAuth 2.0')
@Public()
@Controller('oauth')
export class McpOAuthController {
  constructor(private readonly oauthService: McpOAuthService) {}

  @Get('authorize')
  @ApiOperation({ summary: 'OAuth 2.0 Authorization Endpoint (Login Form)' })
  getAuthorize(
    @Query() query: AuthorizeParams,
    @Res() res: Response,
  ): void {
    try {
      this.oauthService.validateAuthorizeRequest(query);
      const html = this.oauthService.renderLoginPage(query);
      res.status(200).type('text/html').send(html);
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 400;
      const message = error instanceof Error ? error.message : 'Invalid authorization request';
      res.status(status).json({ error: 'invalid_request', error_description: message });
    }
  }

  @Post('authorize')
  @ApiOperation({ summary: 'OAuth 2.0 Authorization Submit (Login & Redirect)' })
  async postAuthorize(
    @Body() body: AuthorizeParams & { identifier?: string; email?: string; password?: string },
    @Res() res: Response,
  ): Promise<void> {
    let validated: ReturnType<McpOAuthService['validateAuthorizeRequest']>;
    try {
      validated = this.oauthService.validateAuthorizeRequest(body);
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 400;
      const message = error instanceof Error ? error.message : 'Invalid authorization request';
      res.status(status).json({ error: 'invalid_request', error_description: message });
      return;
    }

    try {
      const identifier = body.identifier ?? body.email ?? '';
      const user = await this.oauthService.authenticateUser(identifier, body.password ?? '');
      const code = this.oauthService.createAuthorizationCode(validated, user);

      const redirectUrl = new URL(validated.redirectUri);
      redirectUrl.searchParams.set('code', code);
      if (validated.state) {
        redirectUrl.searchParams.set('state', validated.state);
      }

      res.redirect(302, redirectUrl.toString());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Authentication failed';
      const html = this.oauthService.renderLoginPage(body, message);
      res.status(401).type('text/html').send(html);
    }
  }

  @Post('token')
  @ApiOperation({ summary: 'OAuth 2.0 Token Endpoint (Authorization Code + PKCE / Refresh)' })
  async postToken(
    @Req() req: Request,
    @Body() body: Record<string, any>,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const authHeader =
        typeof req.headers.authorization === 'string'
          ? req.headers.authorization
          : undefined;
      const tokenResponse = await this.oauthService.exchangeToken(body, authHeader);
      res
        .status(200)
        .setHeader('Cache-Control', 'no-store')
        .setHeader('Pragma', 'no-cache')
        .json(tokenResponse);
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 400;
      const message = error instanceof Error ? error.message : 'Token exchange failed';
      const oauthError =
        error instanceof BadRequestException ? 'invalid_request' : 'invalid_grant';
      res.status(status).json({
        error: oauthError,
        error_description: message,
      });
    }
  }
}
