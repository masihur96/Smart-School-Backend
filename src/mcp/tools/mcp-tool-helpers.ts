import { Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { UserRole } from '../../users/entities/user.entity';
import { ClassesService } from '../../classes/classes.service';
import { McpAuthContext } from '../mcp.types';

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export const UPDATE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const ALL_SCHOOL_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.TEACHER,
  UserRole.STUDENT,
  UserRole.SUPER_ADMIN,
];

export const ADMIN_TEACHER_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.TEACHER,
  UserRole.SUPER_ADMIN,
];

export const ADMIN_ONLY_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
];

export class McpToolHelper {
  constructor(
    private readonly logger: Logger,
    private readonly classesService: ClassesService,
  ) {}

  registerRoleTool(
    server: McpServer,
    auth: McpAuthContext,
    allowedRoles: UserRole[],
    name: string,
    config: {
      title: string;
      description: string;
      inputSchema: any;
      annotations: Record<string, boolean>;
    },
    handler: (args: any) => Promise<any>,
  ): void {
    if (!allowedRoles.includes(auth.role)) {
      return;
    }

    server.registerTool(name, config as any, async (args: any) =>
      this.safeRun(name, async () => {
        if (!allowedRoles.includes(auth.role)) {
          return this.fail(
            `Role '${auth.role}' is not permitted to invoke '${name}'.`,
          );
        }
        return handler(args);
      }),
    );
  }

  resolveSchoolId(auth: McpAuthContext, requestedSchoolId?: string): string {
    if (auth.role === UserRole.SUPER_ADMIN && requestedSchoolId) {
      return requestedSchoolId;
    }
    if (!auth.schoolId) {
      throw new Error(
        'No schoolId associated with this credential. Set MCP_DEFAULT_SCHOOL_ID or pass X-School-Id header (for API key) or use a school user JWT.',
      );
    }
    return auth.schoolId;
  }

  toCurrentUser(auth: McpAuthContext, requestedSchoolId?: string) {
    return {
      id: auth.userId,
      userId: auth.userId,
      role: auth.role,
      schoolId:
        auth.role === UserRole.SUPER_ADMIN && requestedSchoolId
          ? requestedSchoolId
          : auth.schoolId,
      classIds: auth.classIds,
      sectionIds: auth.sectionIds,
      name: auth.name,
      email: auth.email,
    };
  }

  async resolveClassId(
    schoolId: string,
    classId?: string,
    className?: string,
  ): Promise<string | undefined> {
    if (classId) return classId;
    if (!className) return undefined;
    const classes = await this.classesService.findAll(schoolId);
    const normalized = className.trim().toLowerCase();
    const exact = classes.find(
      (c) => c.name?.trim().toLowerCase() === normalized,
    );
    if (exact) return exact.id;
    const partial = classes.find((c) =>
      c.name?.toLowerCase().includes(normalized),
    );
    return partial?.id;
  }

  stripSensitiveUser(user: any) {
    if (!user) return user;
    const { password, ...rest } = user;
    return rest;
  }

  ok(summary: string, data: unknown) {
    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ summary, data }, null, 2),
        },
      ],
    };
  }

  fail(message: string) {
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: message,
        },
      ],
    };
  }

  private async safeRun(toolName: string, fn: () => Promise<any>) {
    try {
      return await fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`MCP tool ${toolName} failed: ${message}`);
      return this.fail(`Error in ${toolName}: ${message}`);
    }
  }
}
