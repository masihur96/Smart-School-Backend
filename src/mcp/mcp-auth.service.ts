import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Request } from 'express';
import { timingSafeEqual } from 'crypto';
import { UsersService } from '../users/users.service';
import { UserRole } from '../users/entities/user.entity';
import { School } from '../schools/entities/school.entity';
import { McpAuthContext } from './mcp.types';

@Injectable()
export class McpAuthService {
  private readonly logger = new Logger(McpAuthService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    @InjectRepository(School)
    private readonly schoolRepository: Repository<School>,
  ) {}

  /**
   * Authenticates an incoming MCP HTTP request via:
   * 1. `X-API-Key` header, `?apiKey=` query param, or `Authorization: Bearer <MCP_API_KEY>`
   * 2. `Authorization: Bearer <JWT>` (standard Smart School user JWT)
   */
  async authenticateRequest(req: Request): Promise<McpAuthContext> {
    const apiKeyHeader = this.extractHeader(req, 'x-api-key');
    const apiKeyQuery =
      typeof req.query?.apiKey === 'string' ? req.query.apiKey.trim() : undefined;
    const authHeader = this.extractHeader(req, 'authorization');
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;

    const configuredApiKey = this.configService.get<string>('MCP_API_KEY')?.trim();

    // 1. Check API Key authentication (X-API-Key, ?apiKey=, or Bearer matching MCP_API_KEY)
    const candidateApiKey = apiKeyHeader || apiKeyQuery;
    if (candidateApiKey) {
      if (!configuredApiKey || !this.safeEqual(candidateApiKey, configuredApiKey)) {
        throw new UnauthorizedException('Invalid MCP API key');
      }
      return this.buildApiKeyContext(req);
    }

    if (bearerToken && configuredApiKey && this.safeEqual(bearerToken, configuredApiKey)) {
      return this.buildApiKeyContext(req);
    }

    // 2. Check JWT Bearer token authentication
    if (bearerToken) {
      return this.buildJwtContext(bearerToken);
    }

    throw new UnauthorizedException(
      'Missing authentication. Provide Authorization: Bearer <jwt> or X-API-Key: <mcp_api_key>.',
    );
  }

  private async buildJwtContext(token: string): Promise<McpAuthContext> {
    try {
      const secret = this.configService.get<string>('JWT_SECRET', 'your-secret-key');
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        role: UserRole;
        schoolId?: string | null;
        classIds?: string[];
        sectionIds?: string[];
      }>(token, { secret });

      const user = await this.usersService.findById(payload.sub);
      if (!user) {
        throw new UnauthorizedException('User account not found');
      }
      if (!user.isActive) {
        throw new UnauthorizedException('User account is deactivated');
      }

      return {
        userId: user.id,
        role: user.role,
        schoolId: user.schoolId ?? payload.schoolId ?? null,
        classIds: Array.isArray(user.classIds) ? user.classIds : [],
        sectionIds: Array.isArray(user.sectionIds) ? user.sectionIds : [],
        authType: 'jwt',
        name: user.name,
        email: user.email,
      };
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }
      this.logger.warn(`MCP JWT verification failed: ${(err as Error).message}`);
      throw new UnauthorizedException('Invalid or expired Bearer JWT token');
    }
  }

  private async buildApiKeyContext(req: Request): Promise<McpAuthContext> {
    const requestedSchoolId =
      this.extractHeader(req, 'x-school-id') ||
      (typeof req.query?.schoolId === 'string' ? req.query.schoolId.trim() : undefined) ||
      this.configService.get<string>('MCP_DEFAULT_SCHOOL_ID')?.trim() ||
      null;

    const configuredRole = this.configService
      .get<string>('MCP_API_KEY_ROLE', UserRole.ADMIN)
      .toLowerCase();
    const role = Object.values(UserRole).includes(configuredRole as UserRole)
      ? (configuredRole as UserRole)
      : UserRole.ADMIN;

    let schoolId = requestedSchoolId;
    if (!schoolId && role !== UserRole.SUPER_ADMIN) {
      // Auto-resolve only if there is a single school in the database
      const schools = await this.schoolRepository.find({ take: 2 });
      if (schools.length === 1) {
        schoolId = schools[0].schoolId;
      }
    }

    return {
      userId: 'mcp-api-key',
      role,
      schoolId,
      classIds: [],
      sectionIds: [],
      authType: 'api_key',
      name: 'MCP API Key Client',
    };
  }

  private extractHeader(req: Request, name: string): string | undefined {
    const val = req.headers[name.toLowerCase()];
    if (Array.isArray(val)) return val[0]?.trim();
    if (typeof val === 'string') return val.trim();
    return undefined;
  }

  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
  }
}
