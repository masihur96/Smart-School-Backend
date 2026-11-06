import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { SuperadminService } from './superadmin.service';
import { User, UserRole } from '../users/entities/user.entity';
import { School } from '../schools/entities/school.entity';
import { Subscription } from '../subscriptions/entities/subscription.entity';
import { PricingPlan } from '../pricing/entities/pricing-plan.entity';
import { Class } from '../classes/entities/class.entity';
import { Subject } from '../subjects/entities/subject.entity';
import { Section } from '../sections/entities/section.entity';
import { Homework } from '../homework/entities/homework.entity';
import { Attendance } from '../attendance/entities/attendance.entity';
import { SmsQuotaService } from '../sms/sms-quota.service';
import { SmsService } from '../sms/sms.service';

describe('SuperadminService - getAllUsers', () => {
  let service: SuperadminService;
  let qb: any;
  let mockUserRepository: any;
  let mockSchoolRepository: any;

  const mockUsers = [
    {
      id: 'u-1',
      name: 'John Doe',
      email: 'john@example.com',
      password: 'hashed-password-1',
      role: UserRole.TEACHER,
      schoolId: 'SCH-100',
      isActive: true,
      createdAt: new Date(),
      school: {
        id: 'sch-uuid-1',
        schoolId: 'SCH-100',
        name: 'Springfield Academy',
      },
    },
    {
      id: 'u-2',
      name: 'Jane Smith',
      email: 'jane@example.com',
      password: 'hashed-password-2',
      role: UserRole.STUDENT,
      schoolId: null,
      isActive: false,
      createdAt: new Date(),
      school: null,
    },
  ];

  beforeEach(async () => {
    qb = {
      leftJoinAndMapOne: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[...mockUsers], 2]),
      getMany: jest.fn().mockResolvedValue([]),
    };

    mockUserRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      findAndCount: jest.fn(),
      count: jest.fn(),
    };

    mockSchoolRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      find: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SuperadminService,
        { provide: getRepositoryToken(User), useValue: mockUserRepository },
        { provide: getRepositoryToken(School), useValue: mockSchoolRepository },
        { provide: getRepositoryToken(Subscription), useValue: {} },
        { provide: getRepositoryToken(PricingPlan), useValue: {} },
        { provide: getRepositoryToken(Class), useValue: {} },
        { provide: getRepositoryToken(Subject), useValue: {} },
        { provide: getRepositoryToken(Section), useValue: {} },
        { provide: getRepositoryToken(Homework), useValue: {} },
        { provide: getRepositoryToken(Attendance), useValue: {} },
        { provide: SmsQuotaService, useValue: {} },
        { provide: SmsService, useValue: {} },
      ],
    }).compile();

    service = module.get<SuperadminService>(SuperadminService);
  });

  it('should return paginated users with school info and strip passwords', async () => {
    const result = await service.getAllUsers({ page: 1, limit: 100 });

    expect(mockUserRepository.createQueryBuilder).toHaveBeenCalledWith('user');
    expect(qb.leftJoinAndMapOne).toHaveBeenCalled();
    expect(qb.skip).toHaveBeenCalledWith(0);
    expect(qb.take).toHaveBeenCalledWith(100);

    expect(result.users).toHaveLength(2);
    expect(result.total).toBe(2);
    expect(result.page).toBe(1);
    expect(result.limit).toBe(100);
    expect(result.lastPage).toBe(1);

    // School info must be attached
    expect(result.users[0].school).toEqual({
      id: 'sch-uuid-1',
      schoolId: 'SCH-100',
      name: 'Springfield Academy',
    });
    expect(result.users[1].school).toBeNull();

    // Sensitive passwords must be removed
    expect(result.users[0].password).toBeUndefined();
    expect(result.users[1].password).toBeUndefined();
  });

  it('should filter by school parameter', async () => {
    await service.getAllUsers({ school: 'Springfield' });

    expect(qb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('LOWER(school.name) LIKE :schoolNameFilter'),
      expect.objectContaining({
        schoolFilter: 'Springfield',
        schoolNameFilter: '%springfield%',
      }),
    );
  });

  it('should filter specifically by schoolId', async () => {
    await service.getAllUsers({ schoolId: 'SCH-100' });

    expect(qb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('user.schoolId = :exactSchoolId'),
      expect.objectContaining({ exactSchoolId: 'SCH-100' }),
    );
  });

  it('should filter by user name', async () => {
    await service.getAllUsers({ name: 'John' });

    expect(qb.andWhere).toHaveBeenCalledWith(
      'LOWER(user.name) LIKE :nameFilter',
      { nameFilter: '%john%' },
    );
  });

  it('should filter by general search keyword', async () => {
    await service.getAllUsers({ search: 'example.com' });

    expect(qb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('LOWER(user.email) LIKE :searchFilter'),
      { searchFilter: '%example.com%' },
    );
  });

  it('should filter by role', async () => {
    await service.getAllUsers({ role: UserRole.TEACHER });

    expect(qb.andWhere).toHaveBeenCalledWith('user.role = :role', {
      role: UserRole.TEACHER,
    });
  });

  it('should filter by status (active / inactive)', async () => {
    await service.getAllUsers({ status: 'active' });
    expect(qb.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', {
      isActive: true,
    });

    await service.getAllUsers({ status: 'inactive' });
    expect(qb.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', {
      isActive: false,
    });
  });

  it('should filter by isActive boolean flag', async () => {
    await service.getAllUsers({ isActive: true });
    expect(qb.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', {
      isActive: true,
    });

    await service.getAllUsers({ isActive: false });
    expect(qb.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', {
      isActive: false,
    });
  });
});
