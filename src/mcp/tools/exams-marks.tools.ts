import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserRole } from '../../users/entities/user.entity';
import { ExamsService } from '../../exams/exams.service';
import { MarksService } from '../../marks/marks.service';
import { TeacherService } from '../../teacher/teacher.service';
import { StudentService } from '../../student/student.service';
import { PerformanceService } from '../../performance/performance.service';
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

export interface ExamsMarksDeps {
  examsService: ExamsService;
  marksService: MarksService;
  teacherService: TeacherService;
  studentService: StudentService;
  performanceService: PerformanceService;
}

export function registerExamsMarksTools(
  server: McpServer,
  auth: McpAuthContext,
  helper: McpToolHelper,
  deps: ExamsMarksDeps,
): void {
  // 1. Get Exams and Marks
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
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
    async ({ examId, studentId, classId, className, subjectId, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);

      if (!examId && !studentId) {
        const exams = await deps.examsService.findAllExams(targetSchoolId);
        return helper.ok(`Found ${exams.length} exam(s).`, exams);
      }

      if (auth.role === UserRole.STUDENT) {
        const marks = await deps.marksService.getMarks(examId, auth.userId, targetSchoolId);
        return helper.ok(`Found ${marks.length} mark record(s) for you.`, marks);
      }

      const resolvedClassId = await helper.resolveClassId(targetSchoolId, classId, className);
      if (examId && resolvedClassId) {
        const marks = await deps.marksService.getMarksByExamClassSubject({
          examId,
          classId: resolvedClassId,
          subjectId,
          schoolId: targetSchoolId,
        });
        return helper.ok(`Loaded class marks for exam ${examId}.`, marks);
      }

      const marks = await deps.marksService.getMarks(examId, studentId, targetSchoolId);
      return helper.ok(`Found ${marks.length} mark record(s).`, marks);
    },
  );

  // 2. Create Exam (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'create_exam',
    {
      title: 'Create Exam',
      description: 'Create a new exam for the school (Admin only).',
      inputSchema: {
        exam_name: z.string().min(1).describe('Exam name (e.g. "Mid-Term Exam 2026")'),
        description: z.string().optional(),
        start_date: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        end_date: z.string().optional().describe('End date (YYYY-MM-DD)'),
        isPublished: z.boolean().optional(),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ exam_name, description, start_date, end_date, isPublished, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const created = await deps.examsService.createExam({
        exam_name,
        description,
        start_date,
        end_date,
        isPublished,
        schoolId: targetSchoolId,
      } as any);
      return helper.ok(`Created exam "${exam_name}".`, created);
    },
  );

  // 3. Update Exam (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'update_exam',
    {
      title: 'Update Exam',
      description: 'Update an existing exam (Admin only).',
      inputSchema: {
        id: z.string().describe('Exam ID'),
        exam_name: z.string().optional(),
        description: z.string().optional(),
        start_date: z.string().optional(),
        end_date: z.string().optional(),
        isPublished: z.boolean().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...updates }) => {
      const updated = await deps.examsService.updateExam(id, updates as any);
      return helper.ok(`Updated exam ${id}.`, updated);
    },
  );

  // 4. Publish / Unpublish Exam Results (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'publish_exam_results',
    {
      title: 'Publish or Unpublish Exam Results',
      description: 'Publish or unpublish exam results for students (Admin only).',
      inputSchema: {
        id: z.string().describe('Exam ID'),
        isPublished: z.boolean().describe('true to publish, false to unpublish'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, isPublished }) => {
      const updated = await deps.examsService.setPublishStatus(id, isPublished);
      return helper.ok(
        `Exam ${id} publish status set to ${isPublished}.`,
        updated,
      );
    },
  );

  // 5. Duplicate Exam (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'duplicate_exam',
    {
      title: 'Duplicate Exam',
      description: 'Duplicate an existing exam and its assignments (Admin only).',
      inputSchema: {
        id: z.string().describe('Source Exam ID'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ id }) => {
      const duplicated = await deps.examsService.duplicateExam(id);
      return helper.ok(`Duplicated exam ${id}.`, duplicated);
    },
  );

  // 6. Add Exam Assignment (Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_ONLY_ROLES,
    'add_exam_assignment',
    {
      title: 'Assign Exam Subject/Teacher/Class',
      description: 'Add a class, subject, examiner, schedule, or syllabus assignment to an exam (Admin only).',
      inputSchema: {
        examId: z.string().describe('Exam ID'),
        classId: z.string().describe('Class ID'),
        subjectId: z.string().describe('Subject ID'),
        examinerId: z.string().optional().describe('Teacher/Examiner user ID'),
        examDate: z.string().optional().describe('Exam date (YYYY-MM-DD)'),
        startTime: z.string().optional().describe('Start time (e.g. "09:00")'),
        endTime: z.string().optional().describe('End time (e.g. "12:00")'),
        totalMarks: z.number().optional(),
        syllabus: z.string().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ examId, ...dto }) => {
      const res = await deps.examsService.addAcademicAssignment(examId, dto as any);
      return helper.ok(`Added assignment to exam ${examId}.`, res);
    },
  );

  // 7. Submit Marks (Admin, Teacher)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'submit_marks',
    {
      title: 'Submit Student Marks',
      description: 'Submit or update exam marks for students (Admin and Teacher).',
      inputSchema: {
        examId: z.string().describe('Exam ID'),
        teacherId: z.string().optional().describe('Teacher ID (defaults to caller for Teacher)'),
        marks: z
          .array(
            z.object({
              studentId: z.string(),
              subjectId: z.string(),
              marksObtained: z.number(),
              totalMarks: z.number(),
            }),
          )
          .min(1),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ examId, teacherId, marks, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const effectiveTeacherId =
        auth.role === UserRole.TEACHER ? auth.userId : teacherId ?? auth.userId;

      const res =
        auth.role === UserRole.TEACHER
          ? await deps.teacherService.submitMarks(
              {
                examId,
                teacherId: effectiveTeacherId,
                schoolId: targetSchoolId,
                marks,
              },
              auth.userId,
            )
          : await deps.marksService.submitMarks({
              examId,
              teacherId: effectiveTeacherId,
              schoolId: targetSchoolId,
              marks,
            });
      return helper.ok(`Submitted ${marks.length} mark record(s) for exam ${examId}.`, res);
    },
  );

  // 8. Get Teacher Exam Assignments (Teacher, Admin)
  helper.registerRoleTool(
    server,
    auth,
    ADMIN_TEACHER_ROLES,
    'get_teacher_exam_assignments',
    {
      title: 'Get Teacher Exam Assignments',
      description:
        'Get exams, classes, subjects, and students assigned to a teacher for marks entry.',
      inputSchema: {
        teacherId: z.string().optional().describe('Teacher ID (Admin only; defaults to self for Teacher)'),
        examId: z.string().optional().describe('Optional Exam ID to drill down into classes/subjects'),
        classId: z.string().optional().describe('Optional Class ID to get assigned students'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ teacherId, examId, classId }) => {
      const targetTeacherId =
        auth.role === UserRole.TEACHER ? auth.userId : teacherId ?? auth.userId;

      if (examId && classId) {
        const students = await deps.teacherService.getAssignedStudents(
          targetTeacherId,
          examId,
          classId,
        );
        return helper.ok(`Loaded assigned students for exam ${examId}, class ${classId}.`, students);
      }
      if (examId) {
        const [classes, subjects] = await Promise.all([
          deps.teacherService.getAssignedClasses(targetTeacherId, examId),
          deps.teacherService.getAssignedSubjectsByExam(targetTeacherId, examId),
        ]);
        return helper.ok(`Loaded assigned classes and subjects for exam ${examId}.`, {
          classes,
          subjects,
        });
      }
      const exams = await deps.teacherService.getAssignedExams(targetTeacherId);
      return helper.ok(`Loaded ${exams.length} assigned exam(s).`, exams);
    },
  );

  // 9. Get Student Exam Details (Routine, Syllabus, Results)
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_student_exam_details',
    {
      title: 'Get Exam Routine, Syllabus, or Results',
      description:
        'Get exam routine, syllabus, or published results for a student (Students automatically query their own).',
      inputSchema: {
        examId: z.string().describe('Exam ID'),
        studentId: z.string().optional().describe('Student ID (ignored for Student role)'),
        type: z
          .enum(['routine', 'syllabus', 'results'])
          .default('results')
          .describe('Which exam detail to retrieve'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ examId, studentId, type }) => {
      const targetStudentId =
        auth.role === UserRole.STUDENT ? auth.userId : studentId ?? auth.userId;
      if (type === 'routine') {
        const data = await deps.studentService.getExamRoutine(targetStudentId, examId);
        return helper.ok(`Loaded exam routine for exam ${examId}.`, data);
      }
      if (type === 'syllabus') {
        const data = await deps.studentService.getExamSyllabus(targetStudentId, examId);
        return helper.ok(`Loaded exam syllabus for exam ${examId}.`, data);
      }
      const data = await deps.studentService.getExamResults(targetStudentId, examId);
      return helper.ok(`Loaded exam results for exam ${examId}.`, data);
    },
  );

  // 10. Get Performance Report
  helper.registerRoleTool(
    server,
    auth,
    ALL_SCHOOL_ROLES,
    'get_performance_report',
    {
      title: 'Get Student or Teacher Performance Report',
      description:
        'Get academic/attendance performance analytics. Students see their own; Teachers see their own or a student; Admins can view any student, teacher, or school-wide summary.',
      inputSchema: {
        targetType: z.enum(['student', 'teacher', 'all_students', 'all_teachers']).default('student'),
        targetId: z.string().optional().describe('Student or Teacher ID'),
        month: z.number().int().min(1).max(12).optional(),
        year: z.number().int().min(2020).max(2100).optional(),
        schoolId: z.string().optional().describe('Optional schoolId (superadmin only)'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ targetType, targetId, month, year, schoolId }) => {
      const targetSchoolId = helper.resolveSchoolId(auth, schoolId);
      const query = { month, year, schoolId: targetSchoolId } as any;

      if (auth.role === UserRole.STUDENT) {
        const report = await deps.performanceService.getStudentPerformance(auth.userId, query);
        return helper.ok('Loaded your student performance report.', report);
      }

      if (auth.role === UserRole.TEACHER) {
        if (targetType === 'student' && targetId) {
          const report = await deps.performanceService.getStudentPerformance(targetId, query);
          return helper.ok(`Loaded student performance for ${targetId}.`, report);
        }
        const report = await deps.performanceService.getTeacherPerformance(auth.userId, query);
        return helper.ok('Loaded your teacher performance report.', report);
      }

      if (targetType === 'all_students') {
        const report = await deps.performanceService.getAllStudentsPerformance(targetSchoolId, query);
        return helper.ok('Loaded all students performance summary.', report);
      }
      if (targetType === 'all_teachers') {
        const report = await deps.performanceService.getAllTeachersPerformance(targetSchoolId, query);
        return helper.ok('Loaded all teachers performance summary.', report);
      }
      if (targetType === 'teacher' && targetId) {
        const report = await deps.performanceService.getTeacherPerformance(targetId, query);
        return helper.ok(`Loaded teacher performance for ${targetId}.`, report);
      }
      if (targetId) {
        const report = await deps.performanceService.getStudentPerformance(targetId, query);
        return helper.ok(`Loaded student performance for ${targetId}.`, report);
      }
      const report = await deps.performanceService.getAllStudentsPerformance(targetSchoolId, query);
      return helper.ok('Loaded all students performance summary.', report);
    },
  );
}
