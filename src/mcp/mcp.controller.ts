import {
  Controller,
  Delete,
  Get,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiSecurity } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { McpAuthService } from './mcp-auth.service';
import { McpOAuthService } from './mcp-oauth.service';
import { McpService } from './mcp.service';

@ApiTags('MCP')
@Public()
@Controller('mcp')
export class McpController {
  constructor(
    private readonly mcpAuthService: McpAuthService,
    private readonly mcpOAuthService: McpOAuthService,
    private readonly mcpService: McpService,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'MCP Server health & capabilities check' })
  health() {
    return {
      status: 'ok',
      server: 'smart-school-mcp',
      version: '1.0.0',
      transports: {
        streamableHttp: '/mcp',
        sse: '/mcp/sse',
        sseMessages: '/mcp/messages',
      },
      auth: ['Authorization: Bearer <jwt>', 'X-API-Key: <MCP_API_KEY>'],
    };
  }

  @Post()
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'MCP Streamable HTTP endpoint (POST)' })
  async handlePost(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.withAuth(req, res, async (auth) => {
      await this.mcpService.handleStreamableHttp(req, res, auth);
    });
  }

  @Get()
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'MCP Streamable HTTP SSE stream endpoint (GET)' })
  async handleGet(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.withAuth(req, res, async (auth) => {
      await this.mcpService.handleStreamableHttp(req, res, auth);
    });
  }

  @Delete()
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'MCP Streamable HTTP session termination (DELETE)' })
  async handleDelete(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.withAuth(req, res, async (auth) => {
      await this.mcpService.handleStreamableHttp(req, res, auth);
    });
  }

  @Get('sse')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'Legacy MCP SSE stream endpoint (GET /mcp/sse)' })
  async handleSse(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.withAuth(req, res, async (auth) => {
      await this.mcpService.handleSseConnection(req, res, auth);
    });
  }

  @Post('messages')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'Legacy MCP SSE message endpoint (POST /mcp/messages)' })
  async handleSseMessages(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.withAuth(req, res, async () => {
      await this.mcpService.handleSseMessage(req, res);
    });
  }

  private async withAuth(
    req: Request,
    res: Response,
    handler: (auth: Awaited<ReturnType<McpAuthService['authenticateRequest']>>) => Promise<void>,
  ): Promise<void> {
    try {
      const auth = await this.mcpAuthService.authenticateRequest(req);
      await handler(auth);
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        if (!res.headersSent) {
          const issuer = this.mcpOAuthService.getIssuer(req);
          res.setHeader(
            'WWW-Authenticate',
            `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource"`,
          );
          res.status(401).json({
            jsonrpc: '2.0',
            error: {
              code: -32001,
              message: error.message,
            },
            id: null,
          });
        }
        return;
      }

      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : 'Internal server error',
          },
          id: null,
        });
      }
    }
  }
}
