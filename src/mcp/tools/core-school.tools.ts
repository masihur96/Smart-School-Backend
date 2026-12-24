import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserRole } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { ClassesService } from '../../classes/classes.service';
import { SectionsService } from '../../sections/sections.service';
import { SubjectsService } from '../../subjects/subjects.service';
import { DashboardService } from '../../dashboard/dashboard.service';
import { GeneralService } from '../../general/general.service';
import { McpAuthContext } from '../mcp.types';
import {
  ADMIN_ONLY_ROLES,
  ALL_SCHOOL_ROLES,
  McpToolHelper,
  READ_ONLY_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './mcp-tool-helpers';

export interface CoreSchoolDeps {
  usersService: UsersService;
  classesService: ClassesService;
  sectionsService: SectionsService;
  subjectsService: SubjectsService;
  dashboardService: DashboardService;
  generalService: GeneralService;
}

export function registerCoreSchoolTools(
  server: McpServer,
  auth: McpAuthContext,
  helper: McpToolHelper,
  deps: CoreSchoolDeps,
): void {
  // 1. School Overview / Dashboard
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_school_overview',
    {
      title: 'Get School Overview',
      description:
        'Get a high-level summary of the school dashboard (students, teachers, today attendance, recent notices, current exams, upcoming meetings) tailored to the caller role.',
      inputSchema: {
        month: z.number().int().min(1).max(12).optional().describe('Optional month (1-12) for monthly attendance stats'),
        year: z.number().int().min(2020).max(2100).optional().describe('Optional year (e.g. 2026)'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ month, year, schoolId }) => {
      if (auth.role === UserRole.SUPER_ADMIN && !schoolId) {
        const data = await deps.dashboardService.getSuperAdminDashboard();
        return helper.ok(
          `Loaded Super Admin dashboard with ${data.engagedSchools?.length ?? 0} engaged schools.`,
          data,
        );
      }

      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      if (auth.role === UserRole.STUDENT) {
        const data = await deps.dashboardService.getStudentDashboard(auth.userId, targetSchoolId);
        return helper.ok(`Loaded student dashboard for ${auth.name}.`, data);
      }
      if (auth.role === UserRole.TEACHER) {
        const data = await deps.dashboardService.getTeacherDashboard(auth.userId, targetSchoolId);
        return helper.ok(`Loaded teacher dashboard for ${auth.name}.`, data);
      }

      const data = await deps.dashboardService.getAdminDashboard(targetSchoolId, month, year);
      return helper.ok(`Loaded school admin overview for school ${targetSchoolId}.`, data);
    },
  );

  // 2. Get School Data
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_school_data',
    {
      title: 'Get School Metadata',
      description: 'Get school metadata (classes, sections, subjects, teachers, etc.) for the authenticated school.',
      inputSchema: {
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const data = await deps.generalService.getSchoolData(targetSchoolId);
      return helper.ok(`Loaded school data for ${targetSchoolId}.`, data);
    },
  );

  // 3. List Classes, Sections, and Subjects
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'list_classes_and_sections',
    {
      title: 'List Classes, Sections & Subjects',
      description:
        'List all classes, sections, and subjects in the school. Use this first when the user mentions a class or subject by name to resolve its ID.',
      inputSchema: {
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const [classes, sections, subjects] = await Promise.all([
        deps.classesService.findAll(targetSchoolId),
        deps.sectionsService.findAll(targetSchoolId),
        deps.subjectsService.findAll(targetSchoolId),
      ]);
      return helper.ok(
        `Found ${classes.length} classes, ${sections.length} sections, and ${subjects.length} subjects.`,
        { classes, sections, subjects },
      );
    },
  );

  // 4. Create Class (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_class',
    {
      title: 'Create Class',
      description: 'Create a new class in the school (Admin only).',
      inputSchema: {
        name: z.string().min(1).describe('Class name (e.g. "Class 10")'),
        description: z.string().optional().describe('Optional class description'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, description, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.classesService.create({
        name,
        description,
        schoolId: targetSchoolId,
      });
      return helper.ok(`Created class "${name}".`, created);
    },
  );

  // 5. Update Class (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_class',
    {
      title: 'Update Class',
      description: 'Update an existing class name or description (Admin only).',
      inputSchema: {
        id: z.string().describe('Class ID'),
        name: z.string().optional().describe('New class name'),
        description: z.string().optional().describe('New description'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, name, description }) => {
      const targetSchoolId = helper.resolveSchoolId(auth);
      const existing = await deps.classesService.findById(id);
      if (!existing || (auth.role !== UserRole.SUPER_ADMIN && existing.schoolId !== targetSchoolId)) {
        return helper.fail(`Class ${id} not found in your school.`);
      }
      const updated = await deps.classesService.update(id, { name, description });
      return helper.ok(`Updated class ${id}.`, updated);
    },
  );

  // 6. Create Section (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_section',
    {
      title: 'Create Section',
      description: 'Create a new section for a class (Admin only).',
      inputSchema: {
        name: z.string().min(1).describe('Section name (e.g. "Section A")'),
        classId: z.string().describe('Class ID this section belongs to'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, classId }) => {
      const created = await deps.sectionsService.create({ name, classId });
      return helper.ok(`Created section "${name}".`, created);
    },
  );

  // 7. Update Section (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_section',
    {
      title: 'Update Section',
      description: 'Update an existing section (Admin only).',
      inputSchema: {
        id: z.string().describe('Section ID'),
        name: z.string().optional().describe('New section name'),
        classId: z.string().optional().describe('New class ID'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, name, classId }) => {
      const updated = await deps.sectionsService.update(id, { name, classId });
      return helper.ok(`Updated section ${id}.`, updated);
    },
  );

  // 8. Create Subject (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_subject',
    {
      title: 'Create Subject',
      description: 'Create a new subject in the school (Admin only).',
      inputSchema: {
        name: z.string().min(1).describe('Subject name (e.g. "Mathematics")'),
        code: z.string().optional().describe('Subject code (e.g. "MATH101")'),
        classId: z.string().optional().describe('Optional class ID'),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, code, classId, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.subjectsService.create({
        name,
        code,
        classId,
        schoolId: targetSchoolId,
      });
      return helper.ok(`Created subject "${name}".`, created);
    },
  );

  // 9. Update Subject (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_subject',
    {
      title: 'Update Subject',
      description: 'Update an existing subject (Admin only).',
      inputSchema: {
        id: z.string().describe('Subject ID'),
        name: z.string().optional().describe('New subject name'),
        code: z.string().optional().describe('New subject code'),
        classId: z.string().optional().describe('New class ID'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, name, code, classId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth);
      const existing = await deps.subjectsService.findById(id);
      if (!existing || (auth.role !== UserRole.SUPER_ADMIN && existing.schoolId !== targetSchoolId)) {
        return helper.fail(`Subject ${id} not found in your school.`);
      }
      const updated = await deps.subjectsService.update(id, { name, code, classId });
      return helper.ok(`Updated subject ${id}.`, updated);
    },
  );

  // 10. Search Students
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ search, classId, className, sectionId, isActive, page, limit, schoolId }) => {
      if (auth.role === UserRole.STUDENT) {
        const me = await deps.usersService.findByIdWithDetails(auth.userId);
        const safeMe = me ? helper.stripSensitiveUser(me) : null;
        return helper.ok('Returned your student profile.', {
          total: safeMe ? 1 : 0,
          data: safeMe ? [safeMe] : [],
        });
      }

      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const resolvedClassId = await helper.resolveClassId(targetSchoolId, classId, className);
      const result = await deps.usersService.findAll(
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
        data: result.data.map((u: any) => helper.stripSensitiveUser(u)),
      };
      return helper.ok(
        `Found ${result.total} matching student(s) (showing ${sanitized.data.length}).`,
        sanitized,
      );
    },
  );

  // 11. List Teachers
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ search, isActive, page, limit, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const result = await deps.usersService.findAll(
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
        data: result.data.map((u: any) => helper.stripSensitiveUser(u)),
      };
      return helper.ok(
        `Found ${result.total} teacher(s) (showing ${sanitized.data.length}).`,
        sanitized,
      );
    },
  );

  // 12. Get User By ID
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_user_by_id',
    {
      title: 'Get User Profile',
      description:
        'Get detailed profile for a user by ID. Students can only view their own profile.',
      inputSchema: {
        userId: z.string().describe('User ID (optional for students, defaults to self)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ userId }) => {
      const targetId = auth.role === UserRole.STUDENT ? auth.userId : userId;
      const user = await deps.usersService.findByIdWithDetails(targetId);
      if (!user) {
        return helper.fail(`User ${targetId} not found.`);
      }
      if (auth.role !== UserRole.SUPER_ADMIN && user.schoolId !== auth.schoolId) {
        return helper.fail('Access denied: user belongs to a different school.');
      }
      return helper.ok(`Loaded user profile for ${user.name}.`, helper.stripSensitiveUser(user));
    },
  );

  // 13. Create User (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_user',
    {
      title: 'Create User (Student/Teacher/Admin)',
      description:
        'Create a new student, teacher, or admin user in the school (Admin only).',
      inputSchema: {
        name: z.string().min(1).describe('Full name'),
        email: z.string().email().describe('Email address'),
        password: z.string().min(6).describe('Initial password'),
        role: z.enum(['student', 'teacher', 'admin']).describe('User role: student, teacher, or admin'),
        phone: z.string().optional(),
        address: z.string().optional(),
        fatherName: z.string().optional(),
        motherName: z.string().optional(),
        guardianPhone: z.string().optional(),
        classIds: z.array(z.string()).optional().describe('Assigned class IDs'),
        sectionIds: z.array(z.string()).optional().describe('Assigned section IDs'),
        rollNumber: z.string().optional(),
        designation: z.string().optional(),
        isActive: z.boolean().optional(),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const targetSchoolId = helper.resolveSchoolId(auth, args.schoolId);
      const created = await deps.usersService.create({
        ...args,
        role: args.role as UserRole,
        schoolId: targetSchoolId,
      });
      return helper.ok(
        `Created ${args.role} user "${created.name}".`,
        helper.stripSensitiveUser(created),
      );
    },
  );

  // 14. Update User (Admin updates any in school; Teacher/Student updates own profile)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'update_user',
    {
      title: 'Update User Profile',
      description:
        'Update a user profile. Admins can update any user in their school; Teachers and Students can only update their own profile fields (name, phone, address, avatar).',
      inputSchema: {
        userId: z.string().optional().describe('Target user ID (defaults to self for non-admins)'),
        name: z.string().optional(),
        email: z.string().email().optional().describe('Admin only'),
        phone: z.string().optional(),
        address: z.string().optional(),
        fatherName: z.string().optional(),
        motherName: z.string().optional(),
        guardianPhone: z.string().optional(),
        classIds: z.array(z.string()).optional().describe('Admin only'),
        sectionIds: z.array(z.string()).optional().describe('Admin only'),
        rollNumber: z.string().optional().describe('Admin only'),
        designation: z.string().optional().describe('Admin only'),
        isActive: z.boolean().optional().describe('Admin only'),
        avatar: z.string().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ userId, ...updates }) => {
      const isAdmin =
        auth.role === UserRole.ADMIN || auth.role === UserRole.SUPER_ADMIN;
      const targetId = isAdmin ? userId ?? auth.userId : auth.userId;

      if (!isAdmin && userId && userId !== auth.userId) {
        return helper.fail('You can only update your own profile.');
      }

      const existing = await deps.usersService.findById(targetId);
      if (!existing) {
        return helper.fail(`User ${targetId} not found.`);
      }
      if (auth.role !== UserRole.SUPER_ADMIN && existing.schoolId !== auth.schoolId) {
        return helper.fail('Access denied: user belongs to a different school.');
      }

      const safeUpdates: Record<string, any> = isAdmin
        ? updates
        : {
            name: updates.name,
            phone: updates.phone,
            address: updates.address,
            avatar: updates.avatar,
          };

      // Remove undefined keys
      Object.keys(safeUpdates).forEach(
        (k) => safeUpdates[k] === undefined && delete safeUpdates[k],
      );

      const updated = await deps.usersService.update(targetId, safeUpdates);
      return helper.ok(
        `Updated user ${targetId}.`,
        helper.stripSensitiveUser(updated),
      );
    },
  );
}
