import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { School } from '../schools/entities/school.entity';
import { UsersService } from '../users/users.service';
import { UserRole } from '../users/entities/user.entity';
import { ClassesService } from '../classes/classes.service';
import { SectionsService } from '../sections/sections.service';
import { SubjectsService } from '../subjects/subjects.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { AttendanceService } from '../attendance/attendance.service';
import { FeesService } from '../fees/fees.service';
import { ExamsService } from '../exams/exams.service';
import { MarksService } from '../marks/marks.service';
import { GeneralService } from '../general/general.service';
import { HomeworkService } from '../homework/homework.service';
import { AcademicCalendarService } from '../academic-calendar/academic-calendar.service';
import { BooksService } from '../library/books/books.service';
import { IssuedBooksService } from '../library/issued-books/issued-books.service';
import { McpAuthService } from './mcp-auth.service';
import { McpToolsService } from './mcp-tools.service';
import { McpService } from './mcp.service';
import { McpController } from './mcp.controller';

describe('MCP Server (Auth + Streamable HTTP)', () => {
  let app: INestApplication;
  let mcpAuthService: McpAuthService;

  const mockConfig: Record<string, string> = {
    MCP_API_KEY: 'test-mcp-secret-key',
    MCP_DEFAULT_SCHOOL_ID: 'school-123',
    MCP_API_KEY_ROLE: 'admin',
    JWT_SECRET: 'test-jwt-secret',
  };

  const mockUsersService = {
    findById: jest.fn(),
    findByIdWithDetails: jest.fn(),
    findAll: jest.fn(),
  };

  const mockJwtService = {
    verifyAsync: jest.fn(),
  };

  const mockSchoolRepo = {
    find: jest.fn().mockResolvedValue([{ schoolId: 'school-123' }]),
  };

  const noopService = {};

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [McpController],
      providers: [
        McpAuthService,
        McpToolsService,
        McpService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultVal?: string) =>
              mockConfig[key] ?? defaultVal,
          },
        },
        { provide: JwtService, useValue: mockJwtService },
        { provide: UsersService, useValue: mockUsersService },
        { provide: getRepositoryToken(School), useValue: mockSchoolRepo },
        { provide: ClassesService, useValue: noopService },
        { provide: SectionsService, useValue: noopService },
        { provide: SubjectsService, useValue: noopService },
        { provide: DashboardService, useValue: noopService },
        { provide: AttendanceService, useValue: noopService },
        { provide: FeesService, useValue: noopService },
        { provide: ExamsService, useValue: noopService },
        { provide: MarksService, useValue: noopService },
        { provide: GeneralService, useValue: noopService },
        { provide: HomeworkService, useValue: noopService },
        { provide: AcademicCalendarService, useValue: noopService },
        { provide: BooksService, useValue: noopService },
        { provide: IssuedBooksService, useValue: noopService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    mcpAuthService = moduleRef.get(McpAuthService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /mcp/health returns ok', async () => {
    const res = await request(app.getHttpServer()).get('/mcp/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.server).toBe('smart-school-mcp');
  });

  it('POST /mcp rejects unauthenticated requests with 401', async () => {
    const res = await request(app.getHttpServer())
      .post('/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
      .expect(401);
    expect(res.body.error.code).toBe(-32001);
  });

  it('McpAuthService authenticates valid Bearer JWT', async () => {
    mockJwtService.verifyAsync.mockResolvedValueOnce({
      sub: 'user-1',
      role: UserRole.TEACHER,
      schoolId: 'school-123',
    });
    mockUsersService.findById.mockResolvedValueOnce({
      id: 'user-1',
      name: 'Alice Teacher',
      email: 'alice@school.edu',
      role: UserRole.TEACHER,
      schoolId: 'school-123',
      isActive: true,
      classIds: ['c1'],
      sectionIds: ['s1'],
    });

    const ctx = await mcpAuthService.authenticateRequest({
      headers: { authorization: 'Bearer valid.jwt.token' },
      query: {},
    } as any);

    expect(ctx.authType).toBe('jwt');
    expect(ctx.userId).toBe('user-1');
    expect(ctx.role).toBe(UserRole.TEACHER);
    expect(ctx.schoolId).toBe('school-123');
  });

  it('McpAuthService rejects deactivated JWT user', async () => {
    mockJwtService.verifyAsync.mockResolvedValueOnce({
      sub: 'user-2',
      role: UserRole.STUDENT,
    });
    mockUsersService.findById.mockResolvedValueOnce({
      id: 'user-2',
      isActive: false,
    });

    await expect(
      mcpAuthService.authenticateRequest({
        headers: { authorization: 'Bearer valid.jwt.token' },
        query: {},
      } as any),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('POST /mcp initializes session and lists all 14 read-only tools', async () => {
    const initRes = await request(app.getHttpServer())
      .post('/mcp')
      .set('X-API-Key', 'test-mcp-secret-key')
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'jest-client', version: '1.0.0' },
        },
      })
      .expect(200);

    const sessionId = initRes.headers['mcp-session-id'];
    expect(sessionId).toBeDefined();

    // Send initialized notification
    await request(app.getHttpServer())
      .post('/mcp')
      .set('X-API-Key', 'test-mcp-secret-key')
      .set('Mcp-Session-Id', sessionId)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      })
      .expect(202);

    // List tools
    const listRes = await request(app.getHttpServer())
      .post('/mcp')
      .set('X-API-Key', 'test-mcp-secret-key')
      .set('Mcp-Session-Id', sessionId)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      })
      .expect(200);

    // StreamableHTTP may respond as JSON or SSE; parse either
    const payload =
      listRes.headers['content-type']?.includes('text/event-stream')
        ? JSON.parse(
            listRes.text
              .split('\n')
              .find((line) => line.startsWith('data: '))!
              .slice(6),
          )
        : listRes.body;

    const toolNames = payload.result.tools.map((t: any) => t.name);
    expect(toolNames).toHaveLength(14);
    expect(toolNames).toContain('get_school_overview');
    expect(toolNames).toContain('search_students');
    expect(toolNames).toContain('get_attendance_summary');
    expect(toolNames).toContain('get_fee_statistics');
    expect(toolNames).toContain('get_fee_invoices');
    expect(toolNames).toContain('get_exams_and_marks');
    expect(toolNames).toContain('get_notices');
  });
});
