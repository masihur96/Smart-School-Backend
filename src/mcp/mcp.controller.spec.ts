import { createHash } from 'crypto';
import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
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
import { WalletService } from '../wallet/wallet.service';
import { TeacherService } from '../teacher/teacher.service';
import { StudentService } from '../student/student.service';
import { PerformanceService } from '../performance/performance.service';
import { OnlineClassesService } from '../online-classes/online-classes.service';
import { AcademicBooksService } from '../academic-books/academic-books.service';
import { ChatService } from '../chat/chat.service';
import { RequestComplaintsService } from '../request-complaints/request-complaints.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SmsService } from '../sms/sms.service';
import { SmsQuotaService } from '../sms/sms-quota.service';
import { McpAuthService } from './mcp-auth.service';
import { McpOAuthService } from './mcp-oauth.service';
import { McpToolsService } from './mcp-tools.service';
import { McpService } from './mcp.service';
import { McpController } from './mcp.controller';
import { McpOAuthController, McpWellKnownController } from './mcp-oauth.controller';

describe('MCP Server (Auth + Streamable HTTP)', () => {
  let app: INestApplication;
  let mcpAuthService: McpAuthService;

  const mockConfig: Record<string, string> = {
    MCP_API_KEY: 'test-mcp-secret-key',
    MCP_DEFAULT_SCHOOL_ID: 'school-123',
    MCP_API_KEY_ROLE: 'admin',
    JWT_SECRET: 'test-jwt-secret',
    OAUTH_CLIENT_ID: 'smart-school-mcp-client',
    OAUTH_CLIENT_SECRET: 'test-oauth-secret',
    OAUTH_REDIRECT_URIS: 'https://gemini.google.com/oauth/callback',
  };

  const mockUsersService = {
    findById: jest.fn(),
    findByIdWithDetails: jest.fn(),
    findByEmailOrPhone: jest.fn(),
    validatePassword: jest.fn(),
    findAll: jest.fn(),
  };

  const mockJwtService = {
    verifyAsync: jest.fn(),
  };

  const mockSchoolRepo = {
    find: jest.fn().mockResolvedValue([{ schoolId: 'school-123' }]),
  };

  const noopService = {};

  let jwtService: JwtService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'test-jwt-secret' })],
      controllers: [McpController, McpOAuthController, McpWellKnownController],
      providers: [
        McpAuthService,
        McpOAuthService,
        McpToolsService,
        McpService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultVal?: string) =>
              mockConfig[key] ?? defaultVal,
          },
        },
        { provide: UsersService, useValue: mockUsersService },
        { provide: getRepositoryToken(School), useValue: mockSchoolRepo },
        {
          provide: ClassesService,
          useValue: {
            create: jest.fn().mockResolvedValue({ id: 'class-1', name: 'Class 10' }),
            findAll: jest.fn().mockResolvedValue([]),
          },
        },
        { provide: SectionsService, useValue: noopService },
        { provide: SubjectsService, useValue: noopService },
        { provide: DashboardService, useValue: noopService },
        {
          provide: AttendanceService,
          useValue: {
            submitAttendance: jest.fn().mockResolvedValue({ count: 1 }),
          },
        },
        { provide: FeesService, useValue: noopService },
        { provide: WalletService, useValue: noopService },
        { provide: ExamsService, useValue: noopService },
        { provide: MarksService, useValue: noopService },
        { provide: TeacherService, useValue: noopService },
        { provide: StudentService, useValue: noopService },
        { provide: PerformanceService, useValue: noopService },
        { provide: GeneralService, useValue: noopService },
        { provide: HomeworkService, useValue: noopService },
        { provide: OnlineClassesService, useValue: noopService },
        { provide: AcademicCalendarService, useValue: noopService },
        { provide: BooksService, useValue: noopService },
        { provide: IssuedBooksService, useValue: noopService },
        { provide: AcademicBooksService, useValue: noopService },
        { provide: ChatService, useValue: noopService },
        {
          provide: RequestComplaintsService,
          useValue: {
            create: jest.fn().mockResolvedValue({ id: 'rc-1', title: 'Leave' }),
          },
        },
        { provide: NotificationsService, useValue: noopService },
        { provide: SmsService, useValue: noopService },
        { provide: SmsQuotaService, useValue: noopService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    mcpAuthService = moduleRef.get(McpAuthService);
    jwtService = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /mcp/health returns ok', async () => {
    const res = await request(app.getHttpServer()).get('/mcp/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.server).toBe('smart-school-mcp');
  });

  it('POST /mcp rejects unauthenticated requests with 401 and WWW-Authenticate', async () => {
    const res = await request(app.getHttpServer())
      .post('/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
      .expect(401);
    expect(res.body.error.code).toBe(-32001);
    expect(res.headers['www-authenticate']).toContain(
      '/.well-known/oauth-protected-resource',
    );
  });

  it('McpAuthService authenticates valid Bearer JWT', async () => {
    const token = jwtService.sign({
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
      headers: { authorization: `Bearer ${token}` },
      query: {},
    } as any);

    expect(ctx.authType).toBe('jwt');
    expect(ctx.userId).toBe('user-1');
    expect(ctx.role).toBe(UserRole.TEACHER);
    expect(ctx.schoolId).toBe('school-123');
  });

  it('McpAuthService rejects deactivated JWT user', async () => {
    const token = jwtService.sign({
      sub: 'user-2',
      role: UserRole.STUDENT,
    });
    mockUsersService.findById.mockResolvedValueOnce({
      id: 'user-2',
      isActive: false,
    });

    await expect(
      mcpAuthService.authenticateRequest({
        headers: { authorization: `Bearer ${token}` },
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
    expect(toolNames.length).toBeGreaterThan(50);
    // Zero delete tools and zero destructive annotations
    expect(toolNames.some((n: string) => n.startsWith('delete_') || n.startsWith('remove_'))).toBe(false);
    expect(payload.result.tools.every((t: any) => t.annotations?.destructiveHint === false)).toBe(true);
    // Admin has read, write, and update tools
    expect(toolNames).toContain('get_school_overview');
    expect(toolNames).toContain('create_class');
    expect(toolNames).toContain('update_class');
    expect(toolNames).toContain('create_user');
    expect(toolNames).toContain('collect_fee_payment');
    expect(toolNames).toContain('add_wallet_deposit');
    expect(toolNames).toContain('send_sms');
  });

  it('Scopes tools by JWT role (Teacher & Student) and executes Write tools without Delete access', async () => {
    const parseMcp = (res: any) =>
      res.headers['content-type']?.includes('text/event-stream')
        ? JSON.parse(
            res.text
              .split('\n')
              .find((line: string) => line.startsWith('data: '))!
              .slice(6),
          )
        : res.body;

    const listToolsForRole = async (userId: string, role: UserRole) => {
      mockUsersService.findById.mockResolvedValueOnce({
        id: userId,
        name: `${role} user`,
        email: `${role}@school.edu`,
        role,
        schoolId: 'school-123',
        isActive: true,
        classIds: ['class-1'],
        sectionIds: [],
      });
      const token = jwtService.sign({ sub: userId, role, schoolId: 'school-123' });
      const res = await request(app.getHttpServer())
        .post('/mcp')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 10, method: 'tools/list' })
        .expect(200);
      return parseMcp(res).result.tools;
    };

    // Teacher role
    const teacherTools = await listToolsForRole('teacher-1', UserRole.TEACHER);
    const teacherNames = teacherTools.map((t: any) => t.name);
    expect(teacherNames).toContain('submit_student_attendance');
    expect(teacherNames).toContain('submit_marks');
    expect(teacherNames).toContain('create_homework');
    expect(teacherNames).toContain('create_online_class');
    expect(teacherNames).not.toContain('create_user');
    expect(teacherNames).not.toContain('collect_fee_payment');
    expect(teacherNames).not.toContain('send_sms');
    expect(teacherNames.some((n: string) => n.startsWith('delete_'))).toBe(false);

    // Student role
    const studentTools = await listToolsForRole('student-1', UserRole.STUDENT);
    const studentNames = studentTools.map((t: any) => t.name);
    expect(studentNames).toContain('get_school_overview');
    expect(studentNames).toContain('get_homework');
    expect(studentNames).toContain('update_homework_student_status');
    expect(studentNames).toContain('send_chat_message');
    expect(studentNames).toContain('create_request_complaint');
    expect(studentNames).toContain('get_fee_invoices');
    expect(studentNames).not.toContain('submit_student_attendance');
    expect(studentNames).not.toContain('submit_marks');
    expect(studentNames).not.toContain('create_user');
    expect(studentNames.some((n: string) => n.startsWith('delete_'))).toBe(false);

    // Execute a Write tool as Admin (create_class)
    const callRes = await request(app.getHttpServer())
      .post('/mcp')
      .set('X-API-Key', 'test-mcp-secret-key')
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'create_class',
          arguments: { name: 'Class 10' },
        },
      })
      .expect(200);
    const callPayload = parseMcp(callRes);
    expect(callPayload.result.isError).toBeFalsy();
    expect(callPayload.result.content[0].text).toContain('Created class');
  });

  it('Exposes OAuth discovery metadata endpoints', async () => {
    const pr = await request(app.getHttpServer())
      .get('/.well-known/oauth-protected-resource')
      .expect(200);
    expect(pr.body.resource).toMatch(/\/mcp$/);
    expect(Array.isArray(pr.body.authorization_servers)).toBe(true);

    const as = await request(app.getHttpServer())
      .get('/.well-known/oauth-authorization-server')
      .expect(200);
    expect(as.body.authorization_endpoint).toMatch(/\/oauth\/authorize$/);
    expect(as.body.token_endpoint).toMatch(/\/oauth\/token$/);
    expect(as.body.code_challenge_methods_supported).toEqual(['S256']);
  });

  it('Completes OAuth Authorization Code + PKCE (S256) flow and authenticates /mcp', async () => {
    const verifier = 'my-super-secret-pkce-code-verifier-1234567890';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const redirectUri = 'https://gemini.google.com/oauth/callback';

    // 1. Reject unallowlisted redirect_uri
    await request(app.getHttpServer())
      .get('/oauth/authorize')
      .query({
        response_type: 'code',
        client_id: 'smart-school-mcp-client',
        redirect_uri: 'https://evil.example.com/cb',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      })
      .expect(400);

    // 2. Render login form
    const formRes = await request(app.getHttpServer())
      .get('/oauth/authorize')
      .query({
        response_type: 'code',
        client_id: 'smart-school-mcp-client',
        redirect_uri: redirectUri,
        state: 'xyz-state',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      })
      .expect(200);
    expect(formRes.text).toContain('Smart School MCP');

    // 3. Submit login form
    const activeAdmin = {
      id: 'admin-1',
      name: 'School Admin',
      email: 'admin@school.edu',
      password: 'hashed-password',
      role: UserRole.ADMIN,
      schoolId: 'school-123',
      isActive: true,
      classIds: [],
      sectionIds: [],
    };
    mockUsersService.findByEmailOrPhone.mockResolvedValueOnce(activeAdmin);
    mockUsersService.validatePassword.mockResolvedValueOnce(true);

    const authSubmit = await request(app.getHttpServer())
      .post('/oauth/authorize')
      .type('form')
      .send({
        response_type: 'code',
        client_id: 'smart-school-mcp-client',
        redirect_uri: redirectUri,
        state: 'xyz-state',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        identifier: 'admin@school.edu',
        password: 'correct-password',
      })
      .expect(302);

    const redirected = new URL(authSubmit.headers.location);
    expect(redirected.origin + redirected.pathname).toBe(redirectUri);
    expect(redirected.searchParams.get('state')).toBe('xyz-state');
    const code = redirected.searchParams.get('code')!;
    expect(code).toBeTruthy();

    // 4. Exchange code for tokens with PKCE code_verifier
    const tokenRes = await request(app.getHttpServer())
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'smart-school-mcp-client',
        client_secret: 'test-oauth-secret',
        code_verifier: verifier,
      })
      .expect(200);

    expect(tokenRes.body.token_type).toBe('Bearer');
    expect(tokenRes.body.access_token).toBeTruthy();
    expect(tokenRes.body.refresh_token).toBeTruthy();

    // 5. Use OAuth access_token to initialize /mcp
    mockUsersService.findById.mockResolvedValueOnce(activeAdmin);
    const mcpInit = await request(app.getHttpServer())
      .post('/mcp')
      .set('Authorization', `Bearer ${tokenRes.body.access_token}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'gemini-connector', version: '1.0.0' },
        },
      })
      .expect(200);
    expect(mcpInit.headers['mcp-session-id']).toBeDefined();

    // 6. Refresh token flow
    mockUsersService.findById.mockResolvedValueOnce(activeAdmin);
    const refreshRes = await request(app.getHttpServer())
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        refresh_token: tokenRes.body.refresh_token,
        client_id: 'smart-school-mcp-client',
        client_secret: 'test-oauth-secret',
      })
      .expect(200);
    expect(refreshRes.body.access_token).toBeTruthy();
  });
});
