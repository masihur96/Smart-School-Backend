import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserRole } from '../../users/entities/user.entity';
import { AttendanceService } from '../../attendance/attendance.service';
import { AttendanceStatus } from '../../attendance/entities/attendance.entity';
import { PeriodAttendanceStatus } from '../../attendance/entities/period-attendance.entity';
import { McpAuthContext } from '../mcp.types';
import {
  ADMIN_TEACHER_ROLES,
  ALL_SCHOOL_ROLES,
  McpToolHelper,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './mcp-tool-helpers';

export function registerAttendanceTools(
  server: McpServer,
  auth: McpAuthContext,
  helper: McpToolHelper,
  attendanceService: AttendanceService,
): void {
  // 1. Get Student Attendance Summary / History
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ studentId, classId, className, sectionId, month, year, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);

      if (auth.role === UserRole.STUDENT || studentId) {
        const targetStudentId = auth.role === UserRole.STUDENT ? auth.userId : studentId!;
        const records = await attendanceService.getStudentAttendance(targetStudentId);
        const scoped = targetSchoolId
          ? records.filter((r: any) => !r.schoolId || r.schoolId === targetSchoolId)
          : records;
        return helper.ok(
          `Found ${scoped.length} attendance record(s) for student ${targetStudentId}.`,
          scoped.slice(0, 100),
        );
      }

      const resolvedClassId = await helper.resolveClassId(targetSchoolId, classId, className);
      const now = new Date();
      const overview = await attendanceService.getAttendanceOverview({
        schoolId: targetSchoolId,
        classId: resolvedClassId,
        sectionId,
        month: String(month ?? now.getMonth() + 1),
        year: String(year ?? now.getFullYear()),
      } as any);

      return helper.ok(
        `Attendance overview for ${month ?? now.getMonth() + 1}/${year ?? now.getFullYear()} loaded.`,
        overview,
      );
    },
  );

  // 2. Submit Student Daily Attendance (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'submit_student_attendance',
    {
      title: 'Submit Student Daily Attendance',
      description: 'Submit or update daily attendance records for a class (Admin and Teacher).',
      inputSchema: {
        date: z.string().describe('Attendance date (YYYY-MM-DD)'),
        classId: z.string().optional().describe('Class ID'),
        className: z.string().optional().describe('Class name (resolved to classId)'),
        records: z
          .array(
            z.object({
              studentId: z.string(),
              status: z.nativeEnum(AttendanceStatus).describe('present, absent, late, or leave'),
            }),
          )
          .min(1)
          .describe('Per-student attendance records'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ date, classId, className, records, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const resolvedClassId = await helper.resolveClassId(targetSchoolId, classId, className);
      if (!resolvedClassId) {
        return helper.fail('Please provide a valid classId or className.');
      }
      const result = await attendanceService.submitAttendance({
        date: new Date(date),
        takenBy: auth.userId,
        classId: resolvedClassId,
        schoolId: targetSchoolId,
        records,
      } as any);
      return helper.ok(`Submitted attendance for ${records.length} student(s) on ${date}.`, result);
    },
  );

  // 3. Get Period Attendance
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_period_attendance',
    {
      title: 'Get Period-wise Attendance',
      description:
        'Get period-wise attendance records or daily/monthly period reports. Students can only view their own period attendance analytics.',
      inputSchema: {
        routineId: z.string().optional().describe('Routine/Period ID'),
        classId: z.string().optional().describe('Class ID'),
        sectionId: z.string().optional().describe('Section ID'),
        studentId: z.string().optional().describe('Student ID'),
        date: z.string().optional().describe('Date (YYYY-MM-DD)'),
        month: z.string().optional().describe('Month (1-12)'),
        year: z.string().optional().describe('Year (e.g. 2026)'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ routineId, classId, sectionId, studentId, date, month, year, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      if (auth.role === UserRole.STUDENT) {
        const analytics = await attendanceService.getStudentAttendanceAnalytics(auth.userId, {
          month: month ? Number(month) : undefined,
          year: year ? Number(year) : undefined,
        } as any);
        return helper.ok('Loaded your period attendance analytics.', analytics);
      }

      if (studentId && !routineId && !date) {
        const analytics = await attendanceService.getStudentAttendanceAnalytics(studentId, {
          month: month ? Number(month) : undefined,
          year: year ? Number(year) : undefined,
        } as any);
        return helper.ok(`Loaded period attendance analytics for student ${studentId}.`, analytics);
      }

      const records = await attendanceService.getPeriodAttendance({
        routineId,
        classId,
        sectionId,
        studentId,
        date,
        schoolId: targetSchoolId,
      } as any);
      return helper.ok(`Loaded period attendance records.`, records);
    },
  );

  // 4. Submit Period Attendance (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'submit_period_attendance',
    {
      title: 'Submit Period Attendance',
      description: 'Submit or update period-wise attendance for a scheduled routine period (Admin and Teacher).',
      inputSchema: {
        routineId: z.string().describe('Routine/Period ID'),
        date: z.string().describe('Date (YYYY-MM-DD)'),
        records: z
          .array(
            z.object({
              studentId: z.string(),
              status: z.nativeEnum(PeriodAttendanceStatus).describe('present, absent, late, or leave'),
            }),
          )
          .min(1),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ routineId, date, records, schoolId }) => {
      const isAdmin = auth.role === UserRole.ADMIN || auth.role === UserRole.SUPER_ADMIN;
      const result = isAdmin
        ? await attendanceService.adminSubmitPeriodAttendance({ routineId, date, records })
        : await attendanceService.submitPeriodAttendance(auth.userId, { routineId, date, records });
      return helper.ok(`Submitted period attendance for ${records.length} student(s).`, result);
    },
  );

  // 5. Get Teacher Attendance
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'get_teacher_attendance',
    {
      title: 'Get Teacher Attendance',
      description:
        'Get teacher attendance records for a specific date or date range. Teachers see their own records.',
      inputSchema: {
        teacherId: z.string().optional().describe('Filter by teacher ID (Admin only)'),
        date: z.string().optional().describe('Specific date (YYYY-MM-DD)'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ teacherId, date, startDate, endDate, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const targetTeacherId = auth.role === UserRole.TEACHER ? auth.userId : teacherId;
      const records = await attendanceService.getTeacherAttendance(
        targetSchoolId,
        targetTeacherId,
        date,
        startDate,
        endDate,
      );
      return helper.ok(`Found ${records.length} teacher attendance record(s).`, records.slice(0, 100));
    },
  );

  // 6. Submit Teacher Attendance (Admin marks any teacher; Teacher submits self-attendance)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'submit_teacher_attendance',
    {
      title: 'Submit Teacher Attendance',
      description:
        'Record teacher attendance. Admins can mark any teacher (clock-in, clock-out, absent); Teachers submit their own self-attendance (clock-in or clock-out).',
      inputSchema: {
        teacherId: z.string().optional().describe('Teacher ID (required for Admin; ignored for Teacher)'),
        date: z.string().describe('Date (YYYY-MM-DD)'),
        status: z.enum(['clock-in', 'clock-out', 'absent']).describe('Attendance status'),
        startTime: z.string().optional().describe('Clock-in ISO timestamp'),
        endTime: z.string().optional().describe('Clock-out ISO timestamp'),
        time: z.string().optional().describe('Exact ISO timestamp'),
        lat: z.number().optional().describe('Latitude (for Teacher geofenced self-attendance)'),
        lon: z.number().optional().describe('Longitude (for Teacher geofenced self-attendance)'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ teacherId, date, status, startTime, endTime, time, lat, lon, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      if (auth.role === UserRole.TEACHER) {
        if (status === 'absent') {
          return helper.fail('Teachers can only submit clock-in or clock-out self-attendance.');
        }
        const res = await attendanceService.submitTeacherAttendance(
          auth.userId,
          { date, status: status as 'clock-in' | 'clock-out', time, lat, lon } as any,
        );
        return helper.ok(`Submitted teacher self-attendance (${status}) on ${date}.`, res);
      }

      if (!teacherId) {
        return helper.fail('teacherId is required when Admin submits teacher attendance.');
      }
      const res = await attendanceService.adminCreateTeacherAttendance(
        { teacherId, date, status, startTime, endTime, time } as any,
        targetSchoolId,
      );
      return helper.ok(`Recorded teacher attendance (${status}) for ${teacherId} on ${date}.`, res);
    },
  );
}
