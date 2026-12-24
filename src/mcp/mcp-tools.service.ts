import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { UsersService } from '../users/users.service';
import { ClassesService } from '../classes/classes.service';
import { SectionsService } from '../sections/sections.service';
import { SubjectsService } from '../subjects/subjects.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { AttendanceService } from '../attendance/attendance.service';
import { FeesService } from '../fees/fees.service';
import { WalletService } from '../wallet/wallet.service';
import { ExamsService } from '../exams/exams.service';
import { MarksService } from '../marks/marks.service';
import { TeacherService } from '../teacher/teacher.service';
import { StudentService } from '../student/student.service';
import { PerformanceService } from '../performance/performance.service';
import { GeneralService } from '../general/general.service';
import { HomeworkService } from '../homework/homework.service';
import { OnlineClassesService } from '../online-classes/online-classes.service';
import { AcademicCalendarService } from '../academic-calendar/academic-calendar.service';
import { BooksService } from '../library/books/books.service';
import { IssuedBooksService } from '../library/issued-books/issued-books.service';
import { AcademicBooksService } from '../academic-books/academic-books.service';
import { ChatService } from '../chat/chat.service';
import { RequestComplaintsService } from '../request-complaints/request-complaints.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SmsService } from '../sms/sms.service';
import { SmsQuotaService } from '../sms/sms-quota.service';
import { McpAuthContext } from './mcp.types';
import { McpToolHelper } from './tools/mcp-tool-helpers';
import { registerCoreSchoolTools } from './tools/core-school.tools';
import { registerAttendanceTools } from './tools/attendance.tools';
import { registerExamsMarksTools } from './tools/exams-marks.tools';
import { registerHomeworkOnlineTools } from './tools/homework-online.tools';
import { registerFeesWalletTools } from './tools/fees-wallet.tools';
import { registerGeneralCalendarLibraryTools } from './tools/general-calendar-library.tools';
import { registerCommunicationTools } from './tools/communication.tools';

@Injectable()
export class McpToolsService {
  private readonly logger = new Logger(McpToolsService.name);
  private readonly helper: McpToolHelper;

  constructor(
    private readonly usersService: UsersService,
    private readonly classesService: ClassesService,
    private readonly sectionsService: SectionsService,
    private readonly subjectsService: SubjectsService,
    private readonly dashboardService: DashboardService,
    private readonly attendanceService: AttendanceService,
    private readonly feesService: FeesService,
    private readonly walletService: WalletService,
    private readonly examsService: ExamsService,
    private readonly marksService: MarksService,
    private readonly teacherService: TeacherService,
    private readonly studentService: StudentService,
    private readonly performanceService: PerformanceService,
    private readonly generalService: GeneralService,
    private readonly homeworkService: HomeworkService,
    private readonly onlineClassesService: OnlineClassesService,
    private readonly calendarService: AcademicCalendarService,
    private readonly booksService: BooksService,
    private readonly issuedBooksService: IssuedBooksService,
    private readonly academicBooksService: AcademicBooksService,
    private readonly chatService: ChatService,
    private readonly requestComplaintsService: RequestComplaintsService,
    private readonly notificationsService: NotificationsService,
    private readonly smsService: SmsService,
    private readonly smsQuotaService: SmsQuotaService,
  ) {
    this.helper = new McpToolHelper(this.logger, this.classesService);
  }

  /**
   * Registers role-scoped Smart School MCP tools (Read, Write, Update — NO Delete)
   * on the given McpServer instance for the authenticated Admin, Teacher, or Student.
   */
  registerTools(server: McpServer, auth: McpAuthContext): void {
    registerCoreSchoolTools(server, auth, this.helper, {
      usersService: this.usersService,
      classesService: this.classesService,
      sectionsService: this.sectionsService,
      subjectsService: this.subjectsService,
      dashboardService: this.dashboardService,
      generalService: this.generalService,
    });

    registerAttendanceTools(server, auth, this.helper, this.attendanceService);

    registerExamsMarksTools(server, auth, this.helper, {
      examsService: this.examsService,
      marksService: this.marksService,
      teacherService: this.teacherService,
      studentService: this.studentService,
      performanceService: this.performanceService,
    });

    registerHomeworkOnlineTools(server, auth, this.helper, {
      homeworkService: this.homeworkService,
      onlineClassesService: this.onlineClassesService,
    });

    registerFeesWalletTools(server, auth, this.helper, {
      feesService: this.feesService,
      walletService: this.walletService,
    });

    registerGeneralCalendarLibraryTools(server, auth, this.helper, {
      generalService: this.generalService,
      teacherService: this.teacherService,
      calendarService: this.calendarService,
      booksService: this.booksService,
      issuedBooksService: this.issuedBooksService,
      academicBooksService: this.academicBooksService,
    });

    registerCommunicationTools(server, auth, this.helper, {
      chatService: this.chatService,
      requestComplaintsService: this.requestComplaintsService,
      notificationsService: this.notificationsService,
      smsService: this.smsService,
      smsQuotaService: this.smsQuotaService,
    });
  }
}
