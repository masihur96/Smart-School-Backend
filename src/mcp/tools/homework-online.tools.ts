import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserRole } from '../../users/entities/user.entity';
import { HomeworkService } from '../../homework/homework.service';
import { StudentHomeworkStatus } from '../../homework/entities/student-homework.entity';
import { OnlineClassesService } from '../../online-classes/online-classes.service';
import { McpAuthContext } from '../mcp.types';
import {
  ADMIN_TEACHER_ROLES,
  ALL_SCHOOL_ROLES,
  McpToolHelper,
  READ_ONLY_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './mcp-tool-helpers';

export function registerHomeworkOnlineTools(
  server: McpServer,
  auth: McpAuthContext,
  helper: McpToolHelper,
  deps: {
    homeworkService: HomeworkService;
    onlineClassesService: OnlineClassesService;
  },
): void {
  // 1. Get Homework
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ classId, className, subjectId, sectionId, date, schoolId }) => {
      if (auth.role === UserRole.STUDENT) {
        const list = await deps.homeworkService.getHomeworkForStudent(auth.userId);
        return helper.ok(`Found ${list.length} homework assignment(s) for you.`, list.slice(0, 50));
      }
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const resolvedClassId = await helper.resolveClassId(targetSchoolId, classId, className);
      const list = await deps.homeworkService.findAll(
        resolvedClassId,
        subjectId,
        sectionId,
        date,
        targetSchoolId,
      );
      return helper.ok(`Found ${list.length} homework assignment(s).`, list.slice(0, 50));
    },
  );

  // 2. Create Homework (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'create_homework',
    {
      title: 'Create Homework Assignment',
      description: 'Assign new homework to a class/section (Admin and Teacher).',
      inputSchema: {
        classId: z.string().optional().describe('Class ID'),
        className: z.string().optional().describe('Class name (resolved to classId)'),
        subjectId: z.string().describe('Subject ID'),
        sectionId: z.string().optional().describe('Optional Section ID'),
        teacherId: z.string().optional().describe('Teacher ID (defaults to caller)'),
        title: z.string().min(1).describe('Homework title'),
        description: z.string().min(1).describe('Homework instructions'),
        dueDate: z.string().describe('Due date (YYYY-MM-DD)'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ classId, className, subjectId, sectionId, teacherId, title, description, dueDate, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const resolvedClassId = await helper.resolveClassId(targetSchoolId, classId, className);
      if (!resolvedClassId) {
        return helper.fail('Please provide a valid classId or className.');
      }
      const created = await deps.homeworkService.create({
        classId: resolvedClassId,
        subjectId,
        sectionId,
        teacherId: teacherId ?? auth.userId,
        title,
        description,
        dueDate: new Date(dueDate),
        schoolId: targetSchoolId,
      });
      return helper.ok(`Created homework "${title}".`, created);
    },
  );

  // 3. Update Homework (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'update_homework',
    {
      title: 'Update Homework Assignment',
      description: 'Update an existing homework title, description, or due date (Admin and Teacher).',
      inputSchema: {
        id: z.string().describe('Homework ID'),
        title: z.string().optional(),
        description: z.string().optional(),
        dueDate: z.string().optional().describe('Due date (YYYY-MM-DD)'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, title, description, dueDate }) => {
      const updated = await deps.homeworkService.update(id, {
        title,
        description,
        dueDate: dueDate ? new Date(dueDate) : undefined,
      });
      return helper.ok(`Updated homework ${id}.`, updated);
    },
  );

  // 4. Get Homework Student Statuses (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'get_homework_student_statuses',
    {
      title: 'Get Homework Student Statuses',
      description: 'List student completion statuses for a specific homework assignment (Admin and Teacher).',
      inputSchema: {
        homeworkId: z.string().describe('Homework ID'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ homeworkId }) => {
      const statuses = await deps.homeworkService.getHomeworkStatusByHomeworkId(homeworkId);
      return helper.ok(`Loaded student statuses for homework ${homeworkId}.`, statuses);
    },
  );

  // 5. Update Student Homework Status (All roles)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'update_homework_student_status',
    {
      title: 'Update Student Homework Status',
      description: 'Update a student homework submission status (pending or done) and optional comment.',
      inputSchema: {
        studentHomeworkId: z.string().describe('StudentHomework record ID'),
        status: z.nativeEnum(StudentHomeworkStatus).describe('pending or done'),
        comment: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ studentHomeworkId, status, comment }) => {
      const updated = await deps.homeworkService.updateStudentStatus(
        studentHomeworkId,
        status,
        auth.userId,
        comment,
      );
      return helper.ok(`Updated student homework ${studentHomeworkId} to ${status}.`, updated);
    },
  );

  // 6. Bulk Update Student Homework Statuses (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'bulk_update_homework_statuses',
    {
      title: 'Bulk Update Homework Statuses',
      description: 'Bulk update completion status for all students on a homework (Admin and Teacher).',
      inputSchema: {
        homeworkId: z.string().describe('Homework ID'),
        status: z.nativeEnum(StudentHomeworkStatus).describe('pending or done'),
        comment: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ homeworkId, status, comment }) => {
      const result = await deps.homeworkService.bulkUpdateStudentStatuses(
        homeworkId,
        status,
        auth.userId,
        comment,
      );
      return helper.ok(`Bulk updated homework ${homeworkId} student statuses to ${status}.`, result);
    },
  );

  // 7. List Online Classes (All roles)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'list_online_classes',
    {
      title: 'List Online Classes',
      description: 'List scheduled online classes visible to the authenticated user.',
      inputSchema: {
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const classes = await deps.onlineClassesService.findAll(user);
      return helper.ok(`Found ${classes.length} online class(es).`, classes);
    },
  );

  // 8. Create Online Class (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'create_online_class',
    {
      title: 'Create Online Class',
      description: 'Schedule a new online class with meeting link (Admin and Teacher).',
      inputSchema: {
        title: z.string().min(1),
        description: z.string().optional(),
        meetLink: z.string().min(1).describe('Video meeting URL'),
        date: z.string().describe('Date/time ISO string or YYYY-MM-DD'),
        startTime: z.string().optional(),
        endTime: z.string().optional(),
        classId: z.string().optional(),
        sectionId: z.string().optional(),
        subjectId: z.string().optional(),
        participantUuids: z.array(z.string()).optional(),
        schoolId: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ date, schoolId, ...rest }) => {
      const user = helper.toCurrentUser(auth, schoolId);
      const created = await deps.onlineClassesService.create(
        { ...rest, date: new Date(date) } as any,
        user,
      );
      return helper.ok(`Created online class "${rest.title}".`, created);
    },
  );

  // 9. Update Online Class (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'update_online_class',
    {
      title: 'Update Online Class',
      description: 'Update an existing online class (Admin and Teacher).',
      inputSchema: {
        id: z.string().describe('Online Class ID'),
        title: z.string().optional(),
        description: z.string().optional(),
        meetLink: z.string().optional(),
        date: z.string().optional(),
        startTime: z.string().optional(),
        endTime: z.string().optional(),
        classId: z.string().optional(),
        sectionId: z.string().optional(),
        subjectId: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, date, ...rest }) => {
      const user = helper.toCurrentUser(auth);
      const updated = await deps.onlineClassesService.update(
        id,
        { ...rest, ...(date ? { date: new Date(date) } : {}) } as any,
        user,
      );
      return helper.ok(`Updated online class ${id}.`, updated);
    },
  );
}
