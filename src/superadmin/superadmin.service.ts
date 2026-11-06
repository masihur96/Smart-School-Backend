import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { School } from '../schools/entities/school.entity';
import { Subscription } from '../subscriptions/entities/subscription.entity';
import { PricingPlan } from '../pricing/entities/pricing-plan.entity';
import { Class } from '../classes/entities/class.entity';
import { Subject } from '../subjects/entities/subject.entity';
import { Section } from '../sections/entities/section.entity';
import { Homework } from '../homework/entities/homework.entity';
import { Attendance } from '../attendance/entities/attendance.entity';
import {
  CreateSchoolDto,
  UpdateSchoolDto,
} from '../schools/dto/create-school.dto';
import { SmsQuotaService } from '../sms/sms-quota.service';
import { SmsService } from '../sms/sms.service';
import { AdjustQuotaDto } from '../sms/dto/adjust-quota.dto';
import { CreateSmsPackageDto } from '../sms/dto/create-sms-package.dto';
import { UpdateSmsPackageDto } from '../sms/dto/update-sms-package.dto';
import { QuerySmsTransactionsDto } from '../sms/dto/query-sms-transactions.dto';
import { QuerySmsPurchasesDto } from '../sms/dto/query-sms-purchases.dto';
import { SmsPurchaseStatus } from '../sms/entities/sms-purchase.entity';
import { QuerySuperadminUsersDto } from './dto/query-superadmin-users.dto';

@Injectable()
export class SuperadminService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(School)
    private readonly schoolRepository: Repository<School>,
    @InjectRepository(Subscription)
    private readonly subscriptionRepository: Repository<Subscription>,
    @InjectRepository(PricingPlan)
    private readonly pricingRepository: Repository<PricingPlan>,
    @InjectRepository(Class)
    private readonly classRepository: Repository<Class>,
    @InjectRepository(Subject)
    private readonly subjectRepository: Repository<Subject>,
    @InjectRepository(Section)
    private readonly sectionRepository: Repository<Section>,
    @InjectRepository(Homework)
    private readonly homeworkRepository: Repository<Homework>,
    @InjectRepository(Attendance)
    private readonly attendanceRepository: Repository<Attendance>,
    private readonly smsQuotaService: SmsQuotaService,
    private readonly smsService: SmsService,
  ) {}

  // ─── Dashboard Stats ───────────────────────────────────────────
  async getDashboardStats() {
    const totalSchools = await this.schoolRepository.count();
    const totalStudents = await this.userRepository.count({
      where: { role: 'student' as any },
    });
    const totalTeachers = await this.userRepository.count({
      where: { role: 'teacher' as any },
    });
    const activeSubscriptions = await this.subscriptionRepository.count({
      where: { isActive: true },
    });

    return {
      totalSchools,
      totalStudents,
      totalTeachers,
      activeSubscriptions,
    };
  }

  // ─── School Management ─────────────────────────────────────────
  async createSchool(dto: CreateSchoolDto) {
    const school = this.schoolRepository.create(dto);
    return await this.schoolRepository.save(school);
  }

  async getAllSchools() {
    return await this.schoolRepository.find();
  }

  async updateSchool(id: string, dto: UpdateSchoolDto) {
    const school = await this.schoolRepository.preload({ id, ...dto });
    if (!school) throw new NotFoundException(`School with ID ${id} not found`);
    return await this.schoolRepository.save(school);
  }

  async deleteSchool(id: string) {
    const result = await this.schoolRepository.softDelete(id);
    if (!result.affected) throw new NotFoundException(`School ${id} not found`);
    return { message: `School ${id} moved to trash` };
  }

  // ─── User Management ───────────────────────────────────────────
  async getAllUsers(query: QuerySuperadminUsersDto = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Number(query.limit) || 20);
    const skip = (page - 1) * limit;

    const qb = this.userRepository.createQueryBuilder('user');

    // Join school table (matches either logical schoolId or uuid)
    qb.leftJoinAndMapOne(
      'user.school',
      School,
      'school',
      '(school.schoolId = user.schoolId OR school.id::text = user.schoolId)',
    );

    // Filter by specific schoolId
    if (query.schoolId) {
      const trimmedSchoolId = query.schoolId.trim();
      qb.andWhere(
        '(user.schoolId = :exactSchoolId OR school.schoolId = :exactSchoolId OR school.id::text = :exactSchoolId)',
        { exactSchoolId: trimmedSchoolId },
      );
    }

    // Filter by school (accepts ID, code, or school name)
    if (query.school) {
      const trimmedSchool = query.school.trim();
      qb.andWhere(
        '(user.schoolId = :schoolFilter OR school.schoolId = :schoolFilter OR school.id::text = :schoolFilter OR LOWER(school.name) LIKE :schoolNameFilter)',
        {
          schoolFilter: trimmedSchool,
          schoolNameFilter: `%${trimmedSchool.toLowerCase()}%`,
        },
      );
    }

    // Filter by user name
    if (query.name) {
      qb.andWhere('LOWER(user.name) LIKE :nameFilter', {
        nameFilter: `%${query.name.trim().toLowerCase()}%`,
      });
    }

    // General search across name, email, or phone
    if (query.search) {
      const searchFilter = `%${query.search.trim().toLowerCase()}%`;
      qb.andWhere(
        '(LOWER(user.name) LIKE :searchFilter OR LOWER(user.email) LIKE :searchFilter OR LOWER(user.phone) LIKE :searchFilter)',
        { searchFilter },
      );
    }

    // Filter by role
    if (query.role) {
      qb.andWhere('user.role = :role', { role: query.role });
    }

    // Filter by status / isActive
    let resolvedIsActive: boolean | undefined = undefined;
    if (query.isActive !== undefined) {
      resolvedIsActive = Boolean(query.isActive);
    } else if (query.status !== undefined) {
      const normalizedStatus = query.status.trim().toLowerCase();
      if (
        normalizedStatus === 'active' ||
        normalizedStatus === 'true' ||
        normalizedStatus === '1'
      ) {
        resolvedIsActive = true;
      } else if (
        normalizedStatus === 'inactive' ||
        normalizedStatus === 'false' ||
        normalizedStatus === '0'
      ) {
        resolvedIsActive = false;
      }
    }

    if (resolvedIsActive !== undefined) {
      qb.andWhere('user.isActive = :isActive', { isActive: resolvedIsActive });
    }

    qb.orderBy('user.createdAt', 'DESC');
    qb.skip(skip).take(limit);

    const [users, total] = await qb.getManyAndCount();

    // Fallback: in case any users have a schoolId that was not resolved by the join
    const missingSchoolIds = [
      ...new Set(
        users
          .filter((u: any) => u.schoolId && !u.school)
          .map((u) => u.schoolId),
      ),
    ];

    if (missingSchoolIds.length > 0) {
      const fallbackSchools = await this.schoolRepository
        .createQueryBuilder('fallbackSchool')
        .where(
          'fallbackSchool.schoolId IN (:...ids) OR fallbackSchool.id::text IN (:...ids)',
          { ids: missingSchoolIds },
        )
        .getMany();

      const schoolMap = new Map<string, School>();
      for (const s of fallbackSchools) {
        if (s.schoolId) schoolMap.set(s.schoolId, s);
        if (s.id) schoolMap.set(s.id, s);
      }

      for (const u of users as any[]) {
        if (u.schoolId && !u.school && schoolMap.has(u.schoolId)) {
          u.school = schoolMap.get(u.schoolId) || null;
        }
      }
    }

    // Sanitize user output (remove sensitive password) and guarantee school is an object or null
    const sanitizedUsers = users.map((user: any) => {
      const { password, ...userWithoutPassword } = user;
      return {
        ...userWithoutPassword,
        school: user.school ?? null,
      };
    });

    return {
      users: sanitizedUsers,
      total,
      page,
      limit,
      lastPage: Math.ceil(total / limit) || 1,
    };
  }

  // ─── Subscription Management ───────────────────────────────────
  async getAllSubscriptions() {
    return await this.subscriptionRepository.find({
      relations: ['pricingPlan', 'school'],
      order: { createdAt: 'DESC' },
    });
  }

  async updateSubscriptionStatus(id: string, isActive: boolean) {
    const subscription = await this.subscriptionRepository.findOne({
      where: { id },
    });
    if (!subscription)
      throw new NotFoundException(`Subscription with ID ${id} not found`);
    subscription.isActive = isActive;
    return await this.subscriptionRepository.save(subscription);
  }

  // ─── Trash: Get All Soft-Deleted Records ───────────────────────
  async getTrash() {
    // Run queries sequentially to avoid PostgreSQL 'already executing' errors
    // and provide better stability.
    const users = await this.userRepository
      .createQueryBuilder('user')
      .withDeleted()
      .where('user.deletedAt IS NOT NULL')
      .orderBy('user.deletedAt', 'DESC')
      .getMany();

    const schools = await this.schoolRepository
      .createQueryBuilder('school')
      .withDeleted()
      .where('school.deletedAt IS NOT NULL')
      .orderBy('school.deletedAt', 'DESC')
      .getMany();

    const classes = await this.classRepository
      .createQueryBuilder('class')
      .withDeleted()
      .where('class.deletedAt IS NOT NULL')
      .orderBy('class.deletedAt', 'DESC')
      .getMany();

    const subjects = await this.subjectRepository
      .createQueryBuilder('subject')
      .withDeleted()
      .where('subject.deletedAt IS NOT NULL')
      .orderBy('subject.deletedAt', 'DESC')
      .getMany();

    const sections = await this.sectionRepository
      .createQueryBuilder('section')
      .withDeleted()
      .where('section.deletedAt IS NOT NULL')
      .orderBy('section.deletedAt', 'DESC')
      .getMany();

    const pricingPlans = await this.pricingRepository
      .createQueryBuilder('plan')
      .withDeleted()
      .where('plan.deletedAt IS NOT NULL')
      .orderBy('plan.deletedAt', 'DESC')
      .getMany();

    const subscriptions = await this.subscriptionRepository
      .createQueryBuilder('sub')
      .withDeleted()
      .where('sub.deletedAt IS NOT NULL')
      .leftJoinAndSelect('sub.pricingPlan', 'pricingPlan')
      .leftJoinAndSelect('sub.school', 'school')
      .orderBy('sub.deletedAt', 'DESC')
      .getMany();

    const homework = await this.homeworkRepository
      .createQueryBuilder('homework')
      .withDeleted()
      .where('homework.deletedAt IS NOT NULL')
      .orderBy('homework.deletedAt', 'DESC')
      .getMany();

    const attendance = await this.attendanceRepository
      .createQueryBuilder('attendance')
      .withDeleted()
      .where('attendance.deletedAt IS NOT NULL')
      .orderBy('attendance.deletedAt', 'DESC')
      .getMany();

    return {
      summary: {
        users: (users || []).length,
        schools: (schools || []).length,
        classes: (classes || []).length,
        subjects: (subjects || []).length,
        sections: (sections || []).length,
        pricingPlans: (pricingPlans || []).length,
        subscriptions: (subscriptions || []).length,
        homework: (homework || []).length,
        attendance: (attendance || []).length,
        total:
          (users?.length || 0) +
          (schools?.length || 0) +
          (classes?.length || 0) +
          (subjects?.length || 0) +
          (sections?.length || 0) +
          (pricingPlans?.length || 0) +
          (subscriptions?.length || 0) +
          (homework?.length || 0) +
          (attendance?.length || 0),
      },
      users: users || [],
      schools: schools || [],
      classes: classes || [],
      subjects: subjects || [],
      sections: sections || [],
      pricingPlans: pricingPlans || [],
      subscriptions: subscriptions || [],
      homework: homework || [],
      attendance: attendance || [],
    };
  }

  // ─── Restore: Generic Dispatcher ───────────────────────────────
  async restoreEntity(entity: string, id: string) {
    const entityMap: Record<string, () => Promise<any>> = {
      user: () => this.restoreUser(id),
      school: () => this.restoreSchool(id),
      class: () => this.restoreClass(id),
      subject: () => this.restoreSubject(id),
      section: () => this.restoreSection(id),
      pricing: () => this.restorePricingPlan(id),
      subscription: () => this.restoreSubscription(id),
      homework: () => this.restoreHomework(id),
      attendance: () => this.restoreAttendance(id),
    };

    const handler = entityMap[entity.toLowerCase()];
    if (!handler) {
      throw new BadRequestException(
        `Unknown entity type "${entity}". Valid types: user, school, class, subject, section, pricing, subscription, homework, attendance`,
      );
    }
    return await handler();
  }

  // ─── Individual Restore Methods ────────────────────────────────
  async restoreUser(id: string) {
    const result = await this.userRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`User ${id} not found in trash`);
    return await this.userRepository.findOne({ where: { id } });
  }

  async restoreSchool(id: string) {
    const result = await this.schoolRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`School ${id} not found in trash`);
    return await this.schoolRepository.findOne({ where: { id } });
  }

  async restoreClass(id: string) {
    const result = await this.classRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`Class ${id} not found in trash`);
    return await this.classRepository.findOne({ where: { id } });
  }

  async restoreSubject(id: string) {
    const result = await this.subjectRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`Subject ${id} not found in trash`);
    return await this.subjectRepository.findOne({ where: { id } });
  }

  async restoreSection(id: string) {
    const result = await this.sectionRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`Section ${id} not found in trash`);
    return await this.sectionRepository.findOne({ where: { id } });
  }

  async restorePricingPlan(id: string) {
    const result = await this.pricingRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`Pricing plan ${id} not found in trash`);
    return await this.pricingRepository.findOne({ where: { id } });
  }

  async restoreSubscription(id: string) {
    const result = await this.subscriptionRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`Subscription ${id} not found in trash`);
    return await this.subscriptionRepository.findOne({
      where: { id },
      relations: ['pricingPlan', 'school'],
    });
  }

  async restoreHomework(id: string) {
    const result = await this.homeworkRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`Homework ${id} not found in trash`);
    return await this.homeworkRepository.findOne({ where: { id } });
  }

  async restoreAttendance(id: string) {
    const result = await this.attendanceRepository.restore(id);
    if (!result.affected)
      throw new NotFoundException(`Attendance ${id} not found in trash`);
    return await this.attendanceRepository.findOne({ where: { id } });
  }

  // ─── Bulk SMS Management ─────────────────────────────────────
  async getSmsOverview() {
    const stats = await this.smsQuotaService.getGlobalOverview();
    let gatewayBalance: any = null;
    try {
      gatewayBalance = await this.smsService.checkBalance();
    } catch (e: any) {
      gatewayBalance = { error: e.message };
    }
    return {
      ...stats,
      gatewayBalance,
    };
  }

  async getAllSchoolsSmsQuota(page = 1, limit = 20, search?: string) {
    return await this.smsQuotaService.getAllSchoolsQuota(page, limit, search);
  }

  async getSchoolSmsDetail(schoolId: string) {
    return await this.smsQuotaService.getSchoolQuotaSummary(schoolId);
  }

  async adjustSchoolSmsQuota(schoolId: string, dto: AdjustQuotaDto, adminId?: string) {
    return await this.smsQuotaService.adjustQuotaBySuperAdmin(schoolId, dto, adminId);
  }

  async toggleSchoolSmsStatus(schoolId: string, isEnabled: boolean) {
    return await this.smsQuotaService.toggleSchoolSmsStatus(schoolId, isEnabled);
  }

  async getSmsTransactions(query: QuerySmsTransactionsDto) {
    return await this.smsQuotaService.getTransactions(query);
  }

  async getSmsPackages() {
    return await this.smsQuotaService.getPackages(false);
  }

  async createSmsPackage(dto: CreateSmsPackageDto) {
    return await this.smsQuotaService.createPackage(dto);
  }

  async updateSmsPackage(id: string, dto: UpdateSmsPackageDto) {
    return await this.smsQuotaService.updatePackage(id, dto);
  }

  async deleteSmsPackage(id: string) {
    return await this.smsQuotaService.deletePackage(id);
  }

  async getSmsPurchases(query: QuerySmsPurchasesDto) {
    return await this.smsQuotaService.getPurchases(query);
  }

  async updateSmsPurchaseStatus(id: string, status: SmsPurchaseStatus, adminId?: string) {
    return await this.smsQuotaService.updatePurchaseStatus(id, status, adminId);
  }
}
