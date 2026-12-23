import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import { McpAuthContext } from './mcp.types';
import { McpToolsService } from './mcp-tools.service';

interface StreamableSession {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  auth: McpAuthContext;
}

interface SseSession {
  transport: SSEServerTransport;
  server: McpServer;
  auth: McpAuthContext;
}

@Injectable()
export class McpService implements OnModuleDestroy {
  private readonly logger = new Logger(McpService.name);
  private readonly streamableSessions = new Map<string, StreamableSession>();
  private readonly sseSessions = new Map<string, SseSession>();

  constructor(private readonly toolsService: McpToolsService) {}

  async onModuleDestroy(): Promise<void> {
    for (const [id, session] of this.streamableSessions.entries()) {
      await session.server.close().catch(() => undefined);
      this.streamableSessions.delete(id);
    }
    for (const [id, session] of this.sseSessions.entries()) {
      await session.server.close().catch(() => undefined);
      this.sseSessions.delete(id);
    }
  }

  private createServer(auth: McpAuthContext): McpServer {
    const server = new McpServer(
      {
        name: 'smart-school-mcp',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      },
    );
    this.toolsService.registerTools(server, auth);
    return server;
  }

  /**
   * Handles MCP Streamable HTTP requests (`POST`, `GET`, `DELETE /mcp`).
   */
  async handleStreamableHttp(
    req: Request,
    res: Response,
    auth: McpAuthContext,
  ): Promise<void> {
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    const sessionId = this.getSessionIdHeader(req);

    if (req.method === 'POST') {
      if (sessionId) {
        const existing = this.streamableSessions.get(sessionId);
        if (!existing) {
          res.status(404).json({
            jsonrpc: '2.0',
            error: { code: -32001, message: 'MCP session not found' },
            id: null,
          });
          return;
        }
        await existing.transport.handleRequest(req, res, req.body);
        return;
      }

      if (isInitializeRequest(req.body)) {
        const server = this.createServer(auth);
        let transport: StreamableHTTPServerTransport;
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            this.streamableSessions.set(sid, { transport, server, auth });
            this.logger.log(`Initialized Streamable MCP session ${sid} (${auth.authType}, role=${auth.role})`);
          },
        });

        transport.onclose = () => {
          const sid = transport.sessionId;
          if (sid) {
            this.streamableSessions.delete(sid);
            this.logger.log(`Closed Streamable MCP session ${sid}`);
          }
        };

        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      // Stateless fallback for one-shot POST calls without an Mcp-Session-Id
      const server = this.createServer(auth);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on('close', () => {
        transport.close().catch(() => undefined);
        server.close().catch(() => undefined);
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      return;
    }

    // GET or DELETE requires a valid Mcp-Session-Id
    if (!sessionId) {
      res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Missing Mcp-Session-Id header' },
        id: null,
      });
      return;
    }

    const existing = this.streamableSessions.get(sessionId);
    if (!existing) {
      res.status(404).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'MCP session not found' },
        id: null,
      });
      return;
    }

    await existing.transport.handleRequest(req, res);
  }

  /**
   * Handles legacy SSE connection (`GET /mcp/sse`).
   */
  async handleSseConnection(
    req: Request,
    res: Response,
    auth: McpAuthContext,
  ): Promise<void> {
    const apiKeyQuery =
      typeof req.query?.apiKey === 'string' ? req.query.apiKey.trim() : undefined;
    const postEndpoint = apiKeyQuery
      ? `/mcp/messages?apiKey=${encodeURIComponent(apiKeyQuery)}`
      : '/mcp/messages';

    const transport = new SSEServerTransport(postEndpoint, res);
    const server = this.createServer(auth);

    this.sseSessions.set(transport.sessionId, { transport, server, auth });
    this.logger.log(`Opened SSE MCP session ${transport.sessionId} (${auth.authType}, role=${auth.role})`);

    res.on('close', () => {
      this.sseSessions.delete(transport.sessionId);
      server.close().catch(() => undefined);
      this.logger.log(`Closed SSE MCP session ${transport.sessionId}`);
    });

    await server.connect(transport);
  }

  /**
   * Handles legacy SSE POST messages (`POST /mcp/messages?sessionId=...`).
   */
  async handleSseMessage(req: Request, res: Response): Promise<void> {
    const sessionId =
      typeof req.query?.sessionId === 'string' ? req.query.sessionId.trim() : '';

    if (!sessionId) {
      res.status(400).json({ error: 'Missing sessionId query parameter' });
      return;
    }

    const session = this.sseSessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: `SSE session ${sessionId} not found` });
      return;
    }

    await session.transport.handlePostMessage(req, res, req.body);
  }

  private getSessionIdHeader(req: Request): string | undefined {
    const val = req.headers['mcp-session-id'];
    if (Array.isArray(val)) return val[0]?.trim();
    if (typeof val === 'string') return val.trim();
    return undefined;
  }
}
