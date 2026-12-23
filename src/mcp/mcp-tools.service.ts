import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserRole } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { ClassesService } from '../classes/classes.service';
import { SectionsService } from '../sections/sections.service';
import { SubjectsService } from '../subjects/subjects.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { AttendanceService } from '../attendance/attendance.service';
import { FeesService } from '../fees/fees.service';
import { FeeStatus } from '../fees/entities/fee-invoice.entity';
import { ExamsService } from '../exams/exams.service';
import { MarksService } from '../marks/marks.service';
import { GeneralService } from '../general/general.service';
import { Day } from '../general/entities/routine.entity';
import { HomeworkService } from '../homework/homework.service';
import { AcademicCalendarService } from '../academic-calendar/academic-calendar.service';
import { BooksService } from '../library/books/books.service';
import { IssuedBooksService } from '../library/issued-books/issued-books.service';
import { McpAuthContext } from './mcp.types';

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

@Injectable()
export class McpToolsService {
  private readonly logger = new Logger(McpToolsService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly classesService: ClassesService,
    private readonly sectionsService: SectionsService,
    private readonly subjectsService: SubjectsService,
    private readonly dashboardService: DashboardService,
    private readonly attendanceService: AttendanceService,
    private readonly feesService: FeesService,
    private readonly examsService: ExamsService,
    private readonly marksService: MarksService,
    private readonly generalService: GeneralService,
    private readonly homeworkService: HomeworkService,
    private readonly calendarService: AcademicCalendarService,
    private readonly booksService: BooksService,
    private readonly issuedBooksService: IssuedBooksService,
  ) {}

  /**
   * Registers all read-only Smart School tools on the given McpServer instance,
   * scoped to the authenticated user's role and schoolId.
   */
  registerTools(server: McpServer, auth: McpAuthContext): void {
    // 1. School Overview / Dashboard
    server.registerTool(
      'get_school_overview',
      {
        title: 'Get School Overview',
        description:
          'Get a high-level summary of the school dashboard (students, teachers, today attendance, recent notices, current exams, upcoming meetings) tailored to the caller role.',
        inputSchema: {
          month: z.number().int().min(1).max(12).optional().describe('Optional month (1-12) for monthly attendance stats'),
          year: z.number().int().min(2020).max(2100).optional().describe('Optional year (e.g. 2026)'),
          schoolId: z.string().optional().describe('Optional schoolId (only used when authenticated as superadmin)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ month, year, schoolId }) =>
        this.safeRun('get_school_overview', async () => {
          if (auth.role === UserRole.SUPER_ADMIN && !schoolId) {
            const data = await this.dashboardService.getSuperAdminDashboard();
            return this.ok(
              `Loaded Super Admin dashboard with ${data.engagedSchools?.length ?? 0} engaged schools.`,
              data,
            );
          }

          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          if (auth.role === UserRole.STUDENT) {
            const data = await this.dashboardService.getStudentDashboard(auth.userId, targetSchoolId);
            return this.ok(`Loaded student dashboard for ${auth.name}.`, data);
          }
          if (auth.role === UserRole.TEACHER) {
            const data = await this.dashboardService.getTeacherDashboard(auth.userId, targetSchoolId);
            return this.ok(`Loaded teacher dashboard for ${auth.name}.`, data);
          }

          const data = await this.dashboardService.getAdminDashboard(targetSchoolId, month, year);
          return this.ok(`Loaded school admin overview for school ${targetSchoolId}.`, data);
        }),
    );

    // 2. List Classes, Sections, and Subjects
    server.registerTool(
      'list_classes_and_sections',
      {
        title: 'List Classes, Sections & Subjects',
        description:
          'List all classes, sections, and subjects in the school. Use this first when the user mentions a class or subject by name (e.g. "Class 10", "Math") to resolve its ID.',
        inputSchema: {
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ schoolId }) =>
        this.safeRun('list_classes_and_sections', async () => {
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          const [classes, sections, subjects] = await Promise.all([
            this.classesService.findAll(targetSchoolId),
            this.sectionsService.findAll(targetSchoolId),
            this.subjectsService.findAll(targetSchoolId),
          ]);
          return this.ok(
            `Found ${classes.length} classes, ${sections.length} sections, and ${subjects.length} subjects.`,
            { classes, sections, subjects },
          );
        }),
    );

    // 3. Search Students
    server.registerTool(
      'search_students',
      {
        title: 'Search Students',
        description:
          'Search students by name, email, class name/ID, or section. Students can only view their own profile.',
        inputSchema: {
          search: z.string().optional().describe('Search by student name or email'),
          classId: z.string().optional().describe('Filter by class ID'),
          className: z.string().optional().describe('Filter by class name (e.g. "Class 10")'),
          sectionId: z.string().optional().describe('Filter by section ID'),
          isActive: z.boolean().optional().describe('Filter by active status'),
          page: z.number().int().min(1).default(1).describe('Page number'),
          limit: z.number().int().min(1).max(50).default(20).describe('Max results per page'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ search, classId, className, sectionId, isActive, page, limit, schoolId }) =>
        this.safeRun('search_students', async () => {
          if (auth.role === UserRole.STUDENT) {
            const me = await this.usersService.findByIdWithDetails(auth.userId);
            const safeMe = me ? this.stripSensitiveUser(me) : null;
            return this.ok('Returned your student profile.', { total: safeMe ? 1 : 0, data: safeMe ? [safeMe] : [] });
          }

          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          const resolvedClassId = await this.resolveClassId(targetSchoolId, classId, className);
          const result = await this.usersService.findAll(
            UserRole.STUDENT,
            page ?? 1,
            limit ?? 20,
            isActive,
            search,
            resolvedClassId,
            sectionId,
            targetSchoolId,
          );
          const sanitized = {
            ...result,
            data: result.data.map((u: any) => this.stripSensitiveUser(u)),
          };
          return this.ok(
            `Found ${result.total} matching student(s) (showing ${sanitized.data.length}).`,
            sanitized,
          );
        }),
    );

    // 4. List Teachers
    server.registerTool(
      'list_teachers',
      {
        title: 'List Teachers',
        description: 'List or search teachers in the school by name, email, or active status.',
        inputSchema: {
          search: z.string().optional().describe('Search by teacher name or email'),
          isActive: z.boolean().optional().describe('Filter by active status'),
          page: z.number().int().min(1).default(1),
          limit: z.number().int().min(1).max(50).default(20),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ search, isActive, page, limit, schoolId }) =>
        this.safeRun('list_teachers', async () => {
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          const result = await this.usersService.findAll(
            UserRole.TEACHER,
            page ?? 1,
            limit ?? 20,
            isActive,
            search,
            undefined,
            undefined,
            targetSchoolId,
          );
          const sanitized = {
            ...result,
            data: result.data.map((u: any) => this.stripSensitiveUser(u)),
          };
          return this.ok(
            `Found ${result.total} teacher(s) (showing ${sanitized.data.length}).`,
            sanitized,
          );
        }),
    );

    // 5. Get Student Attendance Summary / History
    server.registerTool(
      'get_attendance_summary',
      {
        title: 'Get Student Attendance Summary',
        description:
          'Get monthly student attendance overview (present, absent, leave, late counts) for the school/class, or detailed attendance history for a specific student.',
        inputSchema: {
          studentId: z.string().optional().describe('Specific student ID to get individual attendance history'),
          classId: z.string().optional().describe('Filter overview by class ID'),
          className: z.string().optional().describe('Filter overview by class name (e.g. "Class 10")'),
          sectionId: z.string().optional().describe('Filter overview by section ID'),
          month: z.number().int().min(1).max(12).optional().describe('Month (1-12), defaults to current month'),
          year: z.number().int().min(2020).max(2100).optional().describe('Year (e.g. 2026), defaults to current year'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ studentId, classId, className, sectionId, month, year, schoolId }) =>
        this.safeRun('get_attendance_summary', async () => {
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);

          if (auth.role === UserRole.STUDENT || studentId) {
            const targetStudentId = auth.role === UserRole.STUDENT ? auth.userId : studentId!;
            const records = await this.attendanceService.getStudentAttendance(targetStudentId);
            const scoped = targetSchoolId
              ? records.filter((r: any) => !r.schoolId || r.schoolId === targetSchoolId)
              : records;
            return this.ok(
              `Found ${scoped.length} attendance record(s) for student ${targetStudentId}.`,
              scoped.slice(0, 100),
            );
          }

          const resolvedClassId = await this.resolveClassId(targetSchoolId, classId, className);
          const now = new Date();
          const overview = await this.attendanceService.getAttendanceOverview({
            schoolId: targetSchoolId,
            classId: resolvedClassId,
            sectionId,
            month: String(month ?? now.getMonth() + 1),
            year: String(year ?? now.getFullYear()),
          } as any);

          return this.ok(
            `Attendance overview for ${month ?? now.getMonth() + 1}/${year ?? now.getFullYear()} loaded.`,
            overview,
          );
        }),
    );

    // 6. Get Teacher Attendance
    server.registerTool(
      'get_teacher_attendance',
      {
        title: 'Get Teacher Attendance',
        description:
          'Get teacher attendance records for a specific date or date range. Restricted to admins and teachers (teachers see their own records).',
        inputSchema: {
          teacherId: z.string().optional().describe('Filter by teacher ID'),
          date: z.string().optional().describe('Specific date (YYYY-MM-DD)'),
          startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
          endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ teacherId, date, startDate, endDate, schoolId }) =>
        this.safeRun('get_teacher_attendance', async () => {
          if (auth.role === UserRole.STUDENT) {
            return this.fail('Students cannot view teacher attendance records.');
          }
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          const targetTeacherId =
            auth.role === UserRole.TEACHER ? auth.userId : teacherId;
          const records = await this.attendanceService.getTeacherAttendance(
            targetSchoolId,
            targetTeacherId,
            date,
            startDate,
            endDate,
          );
          return this.ok(
            `Found ${records.length} teacher attendance record(s).`,
            records.slice(0, 100),
          );
        }),
    );

    // 7. Get Fee Statistics
    server.registerTool(
      'get_fee_statistics',
      {
        title: 'Get Fee Collection Statistics',
        description:
          'Get school fee collection summary: total invoiced, total collected, total due, overdue amount, collection rate %, and breakdown by fee type.',
        inputSchema: {
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ schoolId }) =>
        this.safeRun('get_fee_statistics', async () => {
          const targetUser = this.toCurrentUser(auth, schoolId);
          if (auth.role === UserRole.STUDENT) {
            const history = await this.feesService.getStudentFeeHistory(auth.userId, targetUser);
            return this.ok('Loaded your personal fee summary.', history);
          }
          if (auth.role === UserRole.TEACHER) {
            return this.fail('Teachers do not have access to school-wide fee statistics.');
          }
          const stats = await this.feesService.getStats(targetUser);
          return this.ok(
            `Fee collection rate is ${stats.collectionRate}% (Collected: ${stats.totalCollected}, Due: ${stats.totalDue}, Overdue: ${stats.totalOverdue}).`,
            stats,
          );
        }),
    );

    // 8. Get Fee Invoices
    server.registerTool(
      'get_fee_invoices',
      {
        title: 'Search Fee Invoices',
        description:
          'Search fee invoices by status (PAID, UNPAID, PARTIALLY_PAID), student name/roll/ID, month, year, or fee type.',
        inputSchema: {
          status: z.nativeEnum(FeeStatus).optional().describe('Invoice status: PAID, UNPAID, PARTIALLY_PAID'),
          studentId: z.string().optional().describe('Filter by student ID'),
          search: z.string().optional().describe('Search by student name, roll number, or invoice number'),
          month: z.number().int().min(1).max(12).optional().describe('Filter by billing month (1-12)'),
          year: z.number().int().min(2020).max(2100).optional().describe('Filter by billing year'),
          page: z.number().int().min(1).default(1),
          limit: z.number().int().min(1).max(50).default(20),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ status, studentId, search, month, year, page, limit, schoolId }) =>
        this.safeRun('get_fee_invoices', async () => {
          if (auth.role === UserRole.TEACHER) {
            return this.fail('Teachers do not have access to student fee invoices.');
          }
          const targetUser = this.toCurrentUser(auth, schoolId);
          const result = await this.feesService.findAllInvoices(
            { status, studentId, search, month, year, page, limit } as any,
            targetUser,
          );
          return this.ok(
            `Found ${result.total} fee invoice(s) (showing ${result.data.length}).`,
            result,
          );
        }),
    );

    // 9. Get Exams and Marks
    server.registerTool(
      'get_exams_and_marks',
      {
        title: 'Get Exams and Student Marks',
        description:
          'List exams for the school, or retrieve exam marks/results for a specific exam, student, or class.',
        inputSchema: {
          examId: z.string().optional().describe('Exam ID to fetch marks for'),
          studentId: z.string().optional().describe('Student ID to fetch marks for'),
          classId: z.string().optional().describe('Class ID (used with examId for class-level marks)'),
          className: z.string().optional().describe('Class name (resolved to classId)'),
          subjectId: z.string().optional().describe('Optional subject ID filter'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ examId, studentId, classId, className, subjectId, schoolId }) =>
        this.safeRun('get_exams_and_marks', async () => {
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);

          if (!examId && !studentId) {
            const exams = await this.examsService.findAllExams(targetSchoolId);
            return this.ok(`Found ${exams.length} exam(s).`, exams);
          }

          if (auth.role === UserRole.STUDENT) {
            const marks = await this.marksService.getMarks(examId, auth.userId, targetSchoolId);
            return this.ok(`Found ${marks.length} mark record(s) for you.`, marks);
          }

          const resolvedClassId = await this.resolveClassId(targetSchoolId, classId, className);
          if (examId && resolvedClassId) {
            const marks = await this.marksService.getMarksByExamClassSubject({
              examId,
              classId: resolvedClassId,
              subjectId,
              schoolId: targetSchoolId,
            });
            return this.ok(`Loaded class marks for exam ${examId}.`, marks);
          }

          const marks = await this.marksService.getMarks(examId, studentId, targetSchoolId);
          return this.ok(`Found ${marks.length} mark record(s).`, marks);
        }),
    );

    // 10. Get Notices
    server.registerTool(
      'get_notices',
      {
        title: 'Get School Notices',
        description: 'Get recent notices and announcements for the school.',
        inputSchema: {
          limit: z.number().int().min(1).max(50).default(15).describe('Max number of recent notices'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ limit, schoolId }) =>
        this.safeRun('get_notices', async () => {
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          const notices = await this.generalService.getAllNotices(targetSchoolId);
          const sliced = notices.slice(0, limit ?? 15);
          return this.ok(`Found ${notices.length} notice(s) (showing ${sliced.length}).`, sliced);
        }),
    );

    // 11. Get Class or Teacher Routine
    server.registerTool(
      'get_class_routine',
      {
        title: 'Get Class or Teacher Routine',
        description:
          'Get the timetable/routine for a specific class/section, a specific teacher and day, or all routines in the school.',
        inputSchema: {
          classId: z.string().optional().describe('Class ID'),
          className: z.string().optional().describe('Class name (e.g. "Class 10")'),
          sectionId: z.string().optional().describe('Optional section ID'),
          teacherId: z.string().optional().describe('Optional teacher ID'),
          day: z.nativeEnum(Day).optional().describe('Day of week (Monday..Sunday), used with teacherId'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ classId, className, sectionId, teacherId, day, schoolId }) =>
        this.safeRun('get_class_routine', async () => {
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          if (teacherId && day) {
            const routine = await this.generalService.getRoutineByTeacherAndDay(teacherId, day);
            return this.ok(`Found ${routine.length} period(s) for teacher on ${day}.`, routine);
          }
          const resolvedClassId = await this.resolveClassId(targetSchoolId, classId, className);
          if (resolvedClassId) {
            const routine = await this.generalService.getRoutineByClass(resolvedClassId, sectionId);
            return this.ok(`Found ${routine.length} routine period(s) for class.`, routine);
          }
          const routines = await this.generalService.getAllRoutines(targetSchoolId);
          return this.ok(`Found ${routines.length} routine period(s).`, routines.slice(0, 100));
        }),
    );

    // 12. Get Homework
    server.registerTool(
      'get_homework',
      {
        title: 'Get Homework Assignments',
        description: 'Get homework assignments filtered by class, subject, section, or due date.',
        inputSchema: {
          classId: z.string().optional().describe('Class ID'),
          className: z.string().optional().describe('Class name'),
          subjectId: z.string().optional().describe('Subject ID'),
          sectionId: z.string().optional().describe('Section ID'),
          date: z.string().optional().describe('Due date (YYYY-MM-DD)'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ classId, className, subjectId, sectionId, date, schoolId }) =>
        this.safeRun('get_homework', async () => {
          if (auth.role === UserRole.STUDENT) {
            const list = await this.homeworkService.getHomeworkForStudent(auth.userId);
            return this.ok(`Found ${list.length} homework assignment(s) for you.`, list.slice(0, 50));
          }
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          const resolvedClassId = await this.resolveClassId(targetSchoolId, classId, className);
          const list = await this.homeworkService.findAll(
            resolvedClassId,
            subjectId,
            sectionId,
            date,
            targetSchoolId,
          );
          return this.ok(`Found ${list.length} homework assignment(s).`, list.slice(0, 50));
        }),
    );

    // 13. Get Academic Calendar
    server.registerTool(
      'get_academic_calendar',
      {
        title: 'Get Academic Calendar & Holidays',
        description: 'Get upcoming academic calendar events, holidays, exams, or meetings.',
        inputSchema: {
          upcomingOnly: z.boolean().default(true).describe('If true, returns upcoming events'),
          holidaysOnly: z.boolean().default(false).describe('If true, returns holidays only'),
          year: z.number().int().optional().describe('Optional year filter for holidays'),
          limit: z.number().int().min(1).max(50).default(15),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ upcomingOnly, holidaysOnly, year, limit, schoolId }) =>
        this.safeRun('get_academic_calendar', async () => {
          const targetUser = this.toCurrentUser(auth, schoolId);
          if (holidaysOnly) {
            const holidays = await this.calendarService.getHolidays(targetUser, year);
            return this.ok(`Found ${holidays.length} holiday(s).`, holidays.slice(0, limit ?? 15));
          }
          if (upcomingOnly) {
            const events = await this.calendarService.getUpcomingEvents(targetUser, limit ?? 15);
            return this.ok(`Found ${events.length} upcoming calendar event(s).`, events);
          }
          const events = await this.calendarService.findAll({}, targetUser);
          return this.ok(`Found ${events.length} calendar event(s).`, events.slice(0, limit ?? 15));
        }),
    );

    // 14. Search Library Books & Issued Books
    server.registerTool(
      'search_library_books',
      {
        title: 'Search Library Books',
        description:
          'Search school library books by title or category, and optionally include currently issued/borrowed books.',
        inputSchema: {
          search: z.string().optional().describe('Search book title'),
          category: z.string().optional().describe('Filter by book category'),
          includeIssued: z.boolean().default(false).describe('Also return issued books list'),
          schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
        },
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ search, category, includeIssued, schoolId }) =>
        this.safeRun('search_library_books', async () => {
          const targetSchoolId = this.resolveSchoolId(auth, schoolId);
          const books = await this.booksService.findAll(targetSchoolId, search, category);
          let issuedBooks: any[] | undefined;
          if (includeIssued) {
            issuedBooks =
              auth.role === UserRole.STUDENT
                ? await this.issuedBooksService.findByStudent(auth.userId, targetSchoolId)
                : await this.issuedBooksService.findAll(targetSchoolId);
          }
          return this.ok(
            `Found ${books.length} library book(s)${issuedBooks ? ` and ${issuedBooks.length} issued record(s)` : ''}.`,
            { books: books.slice(0, 50), issuedBooks: issuedBooks?.slice(0, 50) },
          );
        }),
    );
  }

  private resolveSchoolId(auth: McpAuthContext, requestedSchoolId?: string): string {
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

  private toCurrentUser(auth: McpAuthContext, requestedSchoolId?: string) {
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
    };
  }

  private async resolveClassId(
    schoolId: string,
    classId?: string,
    className?: string,
  ): Promise<string | undefined> {
    if (classId) return classId;
    if (!className) return undefined;
    const classes = await this.classesService.findAll(schoolId);
    const normalized = className.trim().toLowerCase();
    const exact = classes.find((c) => c.name?.trim().toLowerCase() === normalized);
    if (exact) return exact.id;
    const partial = classes.find((c) => c.name?.toLowerCase().includes(normalized));
    return partial?.id;
  }

  private stripSensitiveUser(user: any) {
    if (!user) return user;
    const { password, ...rest } = user;
    return rest;
  }

  private ok(summary: string, data: unknown) {
    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ summary, data }, null, 2),
        },
      ],
    };
  }

  private fail(message: string) {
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
