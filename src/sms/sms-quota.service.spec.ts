import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SmsQuotaService } from './sms-quota.service';
import { SchoolSmsQuota } from './entities/school-sms-quota.entity';
import { SmsQuotaTransaction } from './entities/sms-quota-transaction.entity';
import { SmsPackage } from './entities/sms-package.entity';
import { SmsPurchase, SmsPurchasePaymentMethod, SmsPurchaseStatus } from './entities/sms-purchase.entity';
import { School } from '../schools/entities/school.entity';
import { WalletService } from '../wallet/wallet.service';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { QuotaAdjustmentAction } from './dto/adjust-quota.dto';

describe('SmsQuotaService', () => {
  let service: SmsQuotaService;

  const mockQuotaRepository = {
    findOne: jest.fn(),
    create: jest.fn((dto) => dto),
    save: jest.fn((entity) => Promise.resolve({ id: 'quota-uuid', ...entity })),
    find: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  const mockTransactionRepository = {
    create: jest.fn((dto) => dto),
    save: jest.fn((entity) => Promise.resolve({ id: 'txn-uuid', ...entity })),
    find: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  const mockPackageRepository = {
    findOne: jest.fn(),
    create: jest.fn((dto) => dto),
    save: jest.fn((entity) => Promise.resolve({ id: 'pkg-uuid', ...entity })),
    find: jest.fn(),
    remove: jest.fn(),
  };

  const mockPurchaseRepository = {
    findOne: jest.fn(),
    create: jest.fn((dto) => dto),
    save: jest.fn((entity) => Promise.resolve({ id: 'purchase-uuid', ...entity })),
    find: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
    createQueryBuilder: jest.fn(),
  };

  const mockSchoolRepository = {
    findOne: jest.fn(),
    count: jest.fn().mockResolvedValue(10),
    createQueryBuilder: jest.fn(),
  };

  const mockQueryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
      findOne: jest.fn(),
      create: jest.fn((entityClass, dto) => dto),
      save: jest.fn((entity) => Promise.resolve({ id: 'saved-uuid', ...entity })),
    },
  };

  const mockDataSource = {
    createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
  };

  const mockWalletService = {
    addExpense: jest.fn().mockResolvedValue({ success: true }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SmsQuotaService,
        {
          provide: getRepositoryToken(SchoolSmsQuota),
          useValue: mockQuotaRepository,
        },
        {
          provide: getRepositoryToken(SmsQuotaTransaction),
          useValue: mockTransactionRepository,
        },
        {
          provide: getRepositoryToken(SmsPackage),
          useValue: mockPackageRepository,
        },
        {
          provide: getRepositoryToken(SmsPurchase),
          useValue: mockPurchaseRepository,
        },
        {
          provide: getRepositoryToken(School),
          useValue: mockSchoolRepository,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        {
          provide: WalletService,
          useValue: mockWalletService,
        },
      ],
    }).compile();

    service = module.get<SmsQuotaService>(SmsQuotaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('calculateSmsParts', () => {
    it('returns 1 part for standard English message <= 160 chars', () => {
      const res = service.calculateSmsParts('Welcome to Smart School System.');
      expect(res.parts).toBe(1);
      expect(res.isUnicode).toBe(false);
    });

    it('returns 2 parts for English message of 165 chars', () => {
      const longMessage = 'A'.repeat(165);
      const res = service.calculateSmsParts(longMessage);
      expect(res.parts).toBe(2);
      expect(res.isUnicode).toBe(false);
    });

    it('detects Unicode / Bengali message and calculates parts correctly', () => {
      const bengaliMessage = 'প্রিয় অভিভাবক, আপনার সন্তানের উপস্থিতি নিশ্চিত করা হয়েছে।';
      const res = service.calculateSmsParts(bengaliMessage);
      expect(res.isUnicode).toBe(true);
      expect(res.parts).toBe(1);
    });

    it('calculates multi-part for Bengali message exceeding 70 characters', () => {
      const longBengaliMessage = 'বাংলা লেখা '.repeat(10); // > 70 characters
      const res = service.calculateSmsParts(longBengaliMessage);
      expect(res.isUnicode).toBe(true);
      expect(res.parts).toBeGreaterThan(1);
    });
  });

  describe('getOrCreateQuota', () => {
    it('returns existing quota if found', async () => {
      const existing = { id: 'q1', schoolId: 'sch-1', balance: 500 };
      mockQuotaRepository.findOne.mockResolvedValue(existing);

      const result = await service.getOrCreateQuota('sch-1');
      expect(result).toBe(existing);
      expect(mockQuotaRepository.create).not.toHaveBeenCalled();
    });

    it('creates and returns initial quota if none exists', async () => {
      mockQuotaRepository.findOne.mockResolvedValue(null);

      const result = await service.getOrCreateQuota('sch-new');
      expect(mockQuotaRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          schoolId: 'sch-new',
          balance: 0,
          isEnabled: true,
        }),
      );
      expect(result).toBeDefined();
    });
  });

  describe('checkQuota', () => {
    it('passes when school has sufficient balance', async () => {
      mockQuotaRepository.findOne.mockResolvedValue({
        schoolId: 'sch-1',
        balance: 100,
        isEnabled: true,
      });

      const res = await service.checkQuota('sch-1', 50);
      expect(res.balance).toBe(100);
    });

    it('throws ForbiddenException when SMS module is disabled', async () => {
      mockQuotaRepository.findOne.mockResolvedValue({
        schoolId: 'sch-1',
        balance: 100,
        isEnabled: false,
      });

      await expect(service.checkQuota('sch-1', 10)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws BadRequestException when balance is insufficient', async () => {
      mockQuotaRepository.findOne.mockResolvedValue({
        schoolId: 'sch-1',
        balance: 20,
        isEnabled: true,
      });

      await expect(service.checkQuota('sch-1', 50)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('adjustQuotaBySuperAdmin', () => {
    it('adds quota when action is ADD', async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        schoolId: 'sch-1',
        balance: 100,
        totalAllocated: 50,
      });

      await service.adjustQuotaBySuperAdmin('sch-1', {
        amount: 200,
        action: QuotaAdjustmentAction.ADD,
        reason: 'Bonus credits',
      });

      expect(mockQueryRunner.manager.save).toHaveBeenCalled();
      expect(mockQueryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('deducts quota when action is DEDUCT', async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        schoolId: 'sch-1',
        balance: 100,
      });

      await service.adjustQuotaBySuperAdmin('sch-1', {
        amount: 40,
        action: QuotaAdjustmentAction.DEDUCT,
        reason: 'Correction',
      });

      expect(mockQueryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('rejects deduction when amount exceeds current balance', async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        schoolId: 'sch-1',
        balance: 30,
      });

      await expect(
        service.adjustQuotaBySuperAdmin('sch-1', {
          amount: 50,
          action: QuotaAdjustmentAction.DEDUCT,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockQueryRunner.rollbackTransaction).toHaveBeenCalled();
    });
  });

  describe('purchasePackage', () => {
    const mockPackage = {
      id: 'pkg-1',
      name: 'Standard 1,000 SMS',
      smsCount: 1000,
      price: 450.0,
      perSmsRate: 0.45,
      isActive: true,
    };

    it('automatically credits quota when paid via WALLET', async () => {
      mockPackageRepository.findOne.mockResolvedValue(mockPackage);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        schoolId: 'sch-1',
        balance: 50,
        totalPurchased: 100,
      });

      const res = await service.purchasePackage(
        'sch-1',
        {
          packageId: 'pkg-1',
          paymentMethod: SmsPurchasePaymentMethod.WALLET,
        },
        { id: 'admin-1', role: 'admin' },
      );

      expect(mockWalletService.addExpense).toHaveBeenCalledWith(
        'sch-1',
        expect.anything(),
        expect.objectContaining({ amount: 450 }),
      );
      expect(mockQueryRunner.commitTransaction).toHaveBeenCalled();
      expect(res.success).toBe(true);
      expect(res.purchase.status).toBe(SmsPurchaseStatus.COMPLETED);
    });

    it('fails purchase if package is not found', async () => {
      mockPackageRepository.findOne.mockResolvedValue(null);

      await expect(
        service.purchasePackage('sch-1', {
          packageId: 'non-existing',
          paymentMethod: SmsPurchasePaymentMethod.WALLET,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('requires transactionId when paying via MOBILE_BANKING', async () => {
      mockPackageRepository.findOne.mockResolvedValue(mockPackage);

      await expect(
        service.purchasePackage('sch-1', {
          packageId: 'pkg-1',
          paymentMethod: SmsPurchasePaymentMethod.MOBILE_BANKING,
          transactionId: '',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
