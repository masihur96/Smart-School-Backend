import { Test, TestingModule } from '@nestjs/testing';
import { SuperadminController } from './superadmin.controller';
import { SuperadminService } from './superadmin.service';
import { UserRole } from '../users/entities/user.entity';
import { QuerySuperadminUsersDto } from './dto/query-superadmin-users.dto';

describe('SuperadminController - getAllUsers', () => {
  let controller: SuperadminController;
  let service: SuperadminService;

  const mockUsersResult = {
    users: [
      {
        id: 'u-1',
        name: 'John Doe',
        school: { id: 's-1', name: 'School 1' },
      },
    ],
    total: 1,
    page: 1,
    limit: 100,
    lastPage: 1,
  };

  const mockSuperadminService = {
    getAllUsers: jest.fn().mockResolvedValue(mockUsersResult),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SuperadminController],
      providers: [
        {
          provide: SuperadminService,
          useValue: mockSuperadminService,
        },
      ],
    }).compile();

    controller = module.get<SuperadminController>(SuperadminController);
    service = module.get<SuperadminService>(SuperadminService);
  });

  it('should pass query parameters to superadminService.getAllUsers', async () => {
    const query: QuerySuperadminUsersDto = {
      page: 1,
      limit: 100,
      school: 'Springfield',
      name: 'John',
      role: UserRole.TEACHER,
      status: 'active',
    };

    const result = await controller.getAllUsers(query);

    expect(service.getAllUsers).toHaveBeenCalledWith(query);
    expect(result).toEqual(mockUsersResult);
  });
});
