import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserRole } from '../../users/entities/user.entity';
import { GeneralService } from '../../general/general.service';
import { Day } from '../../general/entities/routine.entity';
import { MarqueeType } from '../../general/entities/marquee.entity';
import { TeacherService } from '../../teacher/teacher.service';
import { AcademicCalendarService } from '../../academic-calendar/academic-calendar.service';
import {
  AcademicCalendarCategory,
  TargetAudience,
} from '../../academic-calendar/entities/academic-calendar-event.entity';
import { BooksService } from '../../library/books/books.service';
import { IssuedBooksService } from '../../library/issued-books/issued-books.service';
import { AcademicBooksService } from '../../academic-books/academic-books.service';
import { McpAuthContext } from '../mcp.types';
import {
  ADMIN_ONLY_ROLES,
  ADMIN_TEACHER_ROLES,
  ALL_SCHOOL_ROLES,
  McpToolHelper,
  READ_ONLY_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './mcp-tool-helpers';

export interface GeneralCalendarLibraryDeps {
  generalService: GeneralService;
  teacherService: TeacherService;
  calendarService: AcademicCalendarService;
  booksService: BooksService;
  issuedBooksService: IssuedBooksService;
  academicBooksService: AcademicBooksService;
}

export function registerGeneralCalendarLibraryTools(
  server: McpServer,
  auth: McpAuthContext,
  helper: McpToolHelper,
  deps: GeneralCalendarLibraryDeps,
): void {
  // 1. Get Notices (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ limit, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const notices = await deps.generalService.getAllNotices(targetSchoolId);
      const sliced = notices.slice(0, limit ?? 15);
      return helper.ok(
        `Found ${notices.length} notice(s) (showing ${sliced.length}).`,
        sliced,
      );
    },
  );

  // 2. Create Notice (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_notice',
    {
      title: 'Create School Notice',
      description: 'Publish a new school notice or announcement (Admin only).',
      inputSchema: {
        title: z.string().min(1),
        content: z.string().min(1),
        targetAudience: z.string().optional().describe('e.g. all, students, teachers'),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ title, content, targetAudience, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.generalService.createNotice({
        title,
        content,
        targetAudience,
        schoolId: targetSchoolId,
      } as any);
      return helper.ok(`Created notice "${title}".`, created);
    },
  );

  // 3. Update Notice (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_notice',
    {
      title: 'Update School Notice',
      description: 'Update an existing school notice (Admin only).',
      inputSchema: {
        id: z.string().describe('Notice ID'),
        title: z.string().optional(),
        content: z.string().optional(),
        targetAudience: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...updates }) => {
      const updated = await deps.generalService.updateNotice(id, updates as any);
      return helper.ok(`Updated notice ${id}.`, updated);
    },
  );

  // 4. Get Class or Teacher Routine (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ classId, className, sectionId, teacherId, day, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      if (teacherId && day) {
        const routine = await deps.generalService.getRoutineByTeacherAndDay(teacherId, day);
        return helper.ok(`Found ${routine.length} period(s) for teacher on ${day}.`, routine);
      }
      const resolvedClassId = await helper.resolveClassId(targetSchoolId, classId, className);
      if (resolvedClassId) {
        const routine = await deps.generalService.getRoutineByClass(resolvedClassId, sectionId);
        return helper.ok(`Found ${routine.length} routine period(s) for class.`, routine);
      }
      const routines = await deps.generalService.getAllRoutines(targetSchoolId);
      return helper.ok(`Found ${routines.length} routine period(s).`, routines.slice(0, 100));
    },
  );

  // 5. Create Routine Period (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_routine',
    {
      title: 'Create Routine Period',
      description: 'Add a class timetable/routine period (Admin only).',
      inputSchema: {
        classId: z.string(),
        sectionId: z.string().optional(),
        subjectId: z.string(),
        teacherId: z.string(),
        day: z.nativeEnum(Day),
        startTime: z.string().describe('e.g. "09:00"'),
        endTime: z.string().describe('e.g. "09:45"'),
        roomNumber: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.generalService.createRoutine({
        ...dto,
        schoolId: targetSchoolId,
      } as any);
      return helper.ok(`Created routine period for ${dto.day} (${dto.startTime}-${dto.endTime}).`, created);
    },
  );

  // 6. Update Routine Period (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_routine',
    {
      title: 'Update Routine Period',
      description: 'Update an existing class routine period (Admin only).',
      inputSchema: {
        id: z.string().describe('Routine ID'),
        classId: z.string().optional(),
        sectionId: z.string().optional(),
        subjectId: z.string().optional(),
        teacherId: z.string().optional(),
        day: z.nativeEnum(Day).optional(),
        startTime: z.string().optional(),
        endTime: z.string().optional(),
        roomNumber: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...updates }) => {
      const updated = await deps.generalService.updateRoutine(id, updates as any);
      return helper.ok(`Updated routine ${id}.`, updated);
    },
  );

  // 7. Get Teacher Today's Classes (Teacher, Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'get_teacher_todays_classes',
    {
      title: "Get Teacher's Today Classes",
      description: 'Get scheduled routine classes for a teacher on a given date (defaults to today).',
      inputSchema: {
        teacherId: z.string().optional().describe('Teacher ID (defaults to caller for Teacher)'),
        date: z.string().optional().describe('Optional date (YYYY-MM-DD)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ teacherId, date }) => {
      const targetTeacherId =
        auth.role === UserRole.TEACHER ? auth.userId : teacherId ?? auth.userId;
      const classes = await deps.teacherService.getTodaysClasses(targetTeacherId, date);
      return helper.ok(`Loaded today's classes for teacher ${targetTeacherId}.`, classes);
    },
  );

  // 8. Get Marquee (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_marquee',
    {
      title: 'Get School Marquee Banner',
      description: 'Get active marquee announcement banners for teachers or students.',
      inputSchema: {
        type: z.nativeEnum(MarqueeType).optional().describe('TEACHER or STUDENT'),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ type, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const data = type
        ? await deps.generalService.getMarquee(targetSchoolId, type)
        : await deps.generalService.getAllMarquees(targetSchoolId);
      return helper.ok(`Loaded marquee data.`, data);
    },
  );

  // 9. Save / Update Marquee (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'save_marquee',
    {
      title: 'Set School Marquee Banner',
      description: 'Create or update the scrolling marquee banner text for teachers or students (Admin only).',
      inputSchema: {
        text: z.string().min(1),
        type: z.nativeEnum(MarqueeType),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ text, type, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const saved = await deps.generalService.setMarquee({
        text,
        type,
        schoolId: targetSchoolId,
      });
      return helper.ok(`Saved ${type} marquee banner.`, saved);
    },
  );

  // 10. Get Academic Calendar (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ upcomingOnly, holidaysOnly, year, limit, schoolId }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      if (holidaysOnly) {
        const holidays = await deps.calendarService.getHolidays(targetUser, year);
        return helper.ok(`Found ${holidays.length} holiday(s).`, holidays.slice(0, limit ?? 15));
      }
      if (upcomingOnly) {
        const events = await deps.calendarService.getUpcomingEvents(targetUser, limit ?? 15);
        return helper.ok(`Found ${events.length} upcoming calendar event(s).`, events);
      }
      const events = await deps.calendarService.findAll({}, targetUser);
      return helper.ok(`Found ${events.length} calendar event(s).`, events.slice(0, limit ?? 15));
    },
  );

  // 11. Create Academic Calendar Event (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_calendar_event',
    {
      title: 'Create Academic Calendar Event',
      description: 'Create a holiday, exam, meeting, or school event on the academic calendar (Admin only).',
      inputSchema: {
        title: z.string().min(1),
        description: z.string().optional(),
        startDate: z.string().describe('YYYY-MM-DD'),
        endDate: z.string().optional().describe('YYYY-MM-DD'),
        category: z.nativeEnum(AcademicCalendarCategory).optional(),
        targetAudience: z.nativeEnum(TargetAudience).optional(),
        isHoliday: z.boolean().optional(),
        academicYear: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.calendarService.create(dto as any, targetSchoolId, auth.userId);
      return helper.ok(`Created calendar event "${dto.title}".`, created);
    },
  );

  // 12. Bulk Create Academic Calendar Events (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'bulk_create_calendar_events',
    {
      title: 'Bulk Create Academic Calendar Events',
      description: 'Create multiple academic calendar events in one call (Admin only).',
      inputSchema: {
        events: z
          .array(
            z.object({
              title: z.string().min(1),
              description: z.string().optional(),
              startDate: z.string(),
              endDate: z.string().optional(),
              category: z.nativeEnum(AcademicCalendarCategory).optional(),
              targetAudience: z.nativeEnum(TargetAudience).optional(),
              isHoliday: z.boolean().optional(),
              academicYear: z.string().optional(),
            }),
          )
          .min(1),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ events, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.calendarService.bulkCreate({ events } as any, targetSchoolId, auth.userId);
      return helper.ok(`Created ${events.length} calendar event(s).`, created);
    },
  );

  // 13. Update Academic Calendar Event (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_calendar_event',
    {
      title: 'Update Academic Calendar Event',
      description: 'Update an existing academic calendar event (Admin only).',
      inputSchema: {
        id: z.string().describe('Calendar Event ID'),
        title: z.string().optional(),
        description: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        category: z.nativeEnum(AcademicCalendarCategory).optional(),
        targetAudience: z.nativeEnum(TargetAudience).optional(),
        isHoliday: z.boolean().optional(),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, schoolId, ...dto }) => {
      const targetUser = helper.toCurrentUser(auth, schoolId);
      const updated = await deps.calendarService.update(id, dto as any, targetUser);
      return helper.ok(`Updated calendar event ${id}.`, updated);
    },
  );

  // 14. Search Library Books & Issued Books (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ search, category, includeIssued, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const books = await deps.booksService.findAll(targetSchoolId, search, category);
      let issuedBooks: any[] | undefined;
      if (includeIssued) {
        issuedBooks =
          auth.role === UserRole.STUDENT
            ? await deps.issuedBooksService.findByStudent(auth.userId, targetSchoolId)
            : await deps.issuedBooksService.findAll(targetSchoolId);
      }
      return helper.ok(
        `Found ${books.length} library book(s)${issuedBooks ? ` and ${issuedBooks.length} issued record(s)` : ''}.`,
        { books: books.slice(0, 50), issuedBooks: issuedBooks?.slice(0, 50) },
      );
    },
  );

  // 15. Create Library Book (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'create_library_book',
    {
      title: 'Add Library Book',
      description: 'Add a new book to the school library catalog (Admin and Teacher).',
      inputSchema: {
        title: z.string().min(1),
        author: z.string().min(1),
        isbn: z.string().optional(),
        category: z.string().optional(),
        quantity: z.number().int().min(1).default(1),
        shelfLocation: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.booksService.create(dto as any, targetSchoolId);
      return helper.ok(`Added library book "${dto.title}".`, created);
    },
  );

  // 16. Update Library Book (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'update_library_book',
    {
      title: 'Update Library Book',
      description: 'Update library book details or quantity (Admin and Teacher).',
      inputSchema: {
        id: z.string().describe('Book ID'),
        title: z.string().optional(),
        author: z.string().optional(),
        isbn: z.string().optional(),
        category: z.string().optional(),
        quantity: z.number().int().min(0).optional(),
        shelfLocation: z.string().optional(),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const updated = await deps.booksService.update(id, dto as any, targetSchoolId);
      return helper.ok(`Updated library book ${id}.`, updated);
    },
  );

  // 17. Issue Library Book (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'issue_library_book',
    {
      title: 'Issue Library Book to Student',
      description: 'Issue/lend a library book to a student (Admin and Teacher).',
      inputSchema: {
        bookId: z.string(),
        studentId: z.string(),
        dueDate: z.string().optional().describe('YYYY-MM-DD'),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const issued = await deps.issuedBooksService.issueBook(dto as any, targetSchoolId);
      return helper.ok(`Issued book ${dto.bookId} to student ${dto.studentId}.`, issued);
    },
  );

  // 18. Return Library Book (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'return_library_book',
    {
      title: 'Mark Library Book Returned',
      description: 'Mark an issued library book as returned (Admin and Teacher).',
      inputSchema: {
        issuedBookId: z.string().describe('IssuedBook record ID'),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ issuedBookId, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const returned = await deps.issuedBooksService.returnBook(issuedBookId, targetSchoolId);
      return helper.ok(`Marked issued book ${issuedBookId} as returned.`, returned);
    },
  );

  // 19. List Academic Books / Ebooks (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'list_academic_books',
    {
      title: 'List Academic Books & E-Books',
      description: 'List academic textbooks/ebooks by class or search query, or get continue-reading list.',
      inputSchema: {
        classId: z.string().optional(),
        search: z.string().optional(),
        continueReadingOnly: z.boolean().default(false),
        schoolId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ classId, search, continueReadingOnly, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      if (continueReadingOnly) {
        const list = await deps.academicBooksService.getContinueReading(auth.userId, targetSchoolId);
        return helper.ok(`Loaded continue-reading books.`, list);
      }
      const books = await deps.academicBooksService.findAll(targetSchoolId, {
        classId,
        search,
      });
      return helper.ok(`Found academic book(s).`, books);
    },
  );

  // 20. Create Academic Book (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'create_academic_book',
    {
      title: 'Create Academic Book / E-Book',
      description: 'Add a digital academic textbook/ebook (Admin and Teacher).',
      inputSchema: {
        title: z.string().min(1),
        author: z.string().optional(),
        description: z.string().optional(),
        fileUrl: z.string().min(1).describe('PDF or book file URL'),
        coverUrl: z.string().optional(),
        classId: z.string().optional(),
        subjectId: z.string().optional(),
        totalPages: z.number().int().optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.academicBooksService.create(
        dto as any,
        targetSchoolId,
      );
      return helper.ok(`Created academic book "${dto.title}".`, created);
    },
  );

  // 21. Update Academic Book (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'update_academic_book',
    {
      title: 'Update Academic Book',
      description: 'Update an academic textbook/ebook (Admin and Teacher).',
      inputSchema: {
        id: z.string().describe('Academic Book ID'),
        title: z.string().optional(),
        author: z.string().optional(),
        description: z.string().optional(),
        fileUrl: z.string().optional(),
        coverUrl: z.string().optional(),
        classId: z.string().optional(),
        subjectId: z.string().optional(),
        totalPages: z.number().int().optional(),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, schoolId, ...dto }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const updated = await deps.academicBooksService.update(id, dto as any, targetSchoolId);
      return helper.ok(`Updated academic book ${id}.`, updated);
    },
  );

  // 22. Save Academic Book Reading Progress (All)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'save_academic_book_progress',
    {
      title: 'Save Academic Book Reading Progress',
      description: 'Save current page / reading progress for an academic book.',
      inputSchema: {
        bookId: z.string().describe('Academic Book ID'),
        currentPage: z.number().int().min(1),
        totalPages: z.number().int().min(1).optional(),
        schoolId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ bookId, currentPage, totalPages, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const saved = await deps.academicBooksService.saveProgress(
        bookId,
        auth.userId,
        targetSchoolId,
        { currentPage, totalPages } as any,
      );
      return helper.ok(`Saved reading progress for book ${bookId} at page ${currentPage}.`, saved);
    },
  );
}
