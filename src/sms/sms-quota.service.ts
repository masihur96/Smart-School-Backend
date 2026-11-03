import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, In } from 'typeorm';
import { SchoolSmsQuota } from './entities/school-sms-quota.entity';
import {
  SmsQuotaTransaction,
  SmsQuotaTransactionType,
} from './entities/sms-quota-transaction.entity';
import { SmsPackage } from './entities/sms-package.entity';
import {
  SmsPurchase,
  SmsPurchasePaymentMethod,
  SmsPurchaseStatus,
} from './entities/sms-purchase.entity';
import { School } from '../schools/entities/school.entity';
import { AdjustQuotaDto, QuotaAdjustmentAction } from './dto/adjust-quota.dto';
import { BuySmsPackageDto } from './dto/buy-sms-package.dto';
import { CreateSmsPackageDto } from './dto/create-sms-package.dto';
import { UpdateSmsPackageDto } from './dto/update-sms-package.dto';
import { QuerySmsTransactionsDto } from './dto/query-sms-transactions.dto';
import { QuerySmsPurchasesDto } from './dto/query-sms-purchases.dto';
import { WalletService } from '../wallet/wallet.service';
import { PaymentMethod } from '../wallet/entities/wallet-transaction.entity';

@Injectable()
export class SmsQuotaService {
  private readonly logger = new Logger(SmsQuotaService.name);

  constructor(
    @InjectRepository(SchoolSmsQuota)
    private readonly quotaRepository: Repository<SchoolSmsQuota>,
    @InjectRepository(SmsQuotaTransaction)
    private readonly transactionRepository: Repository<SmsQuotaTransaction>,
    @InjectRepository(SmsPackage)
    private readonly packageRepository: Repository<SmsPackage>,
    @InjectRepository(SmsPurchase)
    private readonly purchaseRepository: Repository<SmsPurchase>,
    @InjectRepository(School)
    private readonly schoolRepository: Repository<School>,
    private readonly dataSource: DataSource,
    @Inject(forwardRef(() => WalletService))
    private readonly walletService: WalletService,
  ) {}

  /**
   * Calculate number of SMS parts/segments for a given message text.
   * Standard GSM 03.38: 160 chars for 1 part, 153 chars per part for multi-part.
   * Unicode / Bengali: 70 chars for 1 part, 67 chars per part for multi-part.
   */
  calculateSmsParts(message: string): { parts: number; isUnicode: boolean } {
    if (!message || message.length === 0) {
      return { parts: 1, isUnicode: false };
    }

    // Check if message contains non-GSM characters (e.g. Bengali or emojis)
    // GSM-7 basic character set test regex
    const isUnicode = /[^\u0020-\u007E\r\n\t€]/.test(message);

    const length = message.length;
    let parts = 1;

    if (isUnicode) {
      if (length <= 70) {
        parts = 1;
      } else {
        parts = Math.ceil(length / 67);
      }
    } else {
      if (length <= 160) {
        parts = 1;
      } else {
        parts = Math.ceil(length / 153);
      }
    }

    return { parts: Math.max(1, parts), isUnicode };
  }

  /**
   * Retrieves or initializes the SMS Quota record for a school
   */
  async getOrCreateQuota(schoolId: string): Promise<SchoolSmsQuota> {
    if (!schoolId) {
      throw new BadRequestException('schoolId is required for SMS quota');
    }

    let quota = await this.quotaRepository.findOne({ where: { schoolId } });
    if (!quota) {
      quota = this.quotaRepository.create({
        schoolId,
        balance: 0,
        totalPurchased: 0,
        totalAllocated: 0,
        totalUsed: 0,
        isEnabled: true,
        lowBalanceThreshold: 50,
      });
      quota = await this.quotaRepository.save(quota);
      this.logger.log(`Initialized SMS Quota record for schoolId: ${schoolId}`);
    }

    return quota;
  }

  /**
   * Check if a school has enough SMS quota balance
   */
  async checkQuota(schoolId: string, requiredUnits: number): Promise<SchoolSmsQuota> {
    const quota = await this.getOrCreateQuota(schoolId);

    if (!quota.isEnabled) {
      throw new ForbiddenException(
        'Bulk SMS sending is disabled for your school. Please contact system administration.',
      );
    }

    if (quota.balance < requiredUnits) {
      throw new BadRequestException(
        `Insufficient SMS balance. Required: ${requiredUnits} SMS credits, Available: ${quota.balance} credits. Please purchase an SMS bundle to continue.`,
      );
    }

    return quota;
  }

  /**
   * Atomically deduct quota from a school's balance
   */
  async deductQuota(
    schoolId: string,
    amount: number,
    referenceId: string,
    description: string,
    performedById?: string,
  ): Promise<SchoolSmsQuota> {
    if (amount <= 0) return await this.getOrCreateQuota(schoolId);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let quota = await queryRunner.manager.findOne(SchoolSmsQuota, {
        where: { schoolId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!quota) {
        quota = queryRunner.manager.create(SchoolSmsQuota, {
          schoolId,
          balance: 0,
          totalPurchased: 0,
          totalAllocated: 0,
          totalUsed: 0,
          isEnabled: true,
          lowBalanceThreshold: 50,
        });
        quota = await queryRunner.manager.save(quota);
      }

      if (!quota.isEnabled) {
        throw new ForbiddenException('SMS module is currently suspended for this school.');
      }

      if (quota.balance < amount) {
        throw new BadRequestException(
          `Insufficient SMS credits. Required: ${amount}, Available: ${quota.balance}.`,
        );
      }

      const previousBalance = quota.balance;
      const newBalance = previousBalance - amount;

      quota.balance = newBalance;
      quota.totalUsed = (quota.totalUsed || 0) + amount;
      await queryRunner.manager.save(quota);

      const txn = queryRunner.manager.create(SmsQuotaTransaction, {
        schoolId,
        type: SmsQuotaTransactionType.USAGE,
        amount: -amount,
        previousBalance,
        newBalance,
        referenceId,
        description,
        performedById: performedById || null,
      });
      await queryRunner.manager.save(txn);

      await queryRunner.commitTransaction();
      return quota;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Atomically refund quota in case SMS gateway dispatch fails
   */
  async refundQuota(
    schoolId: string,
    amount: number,
    referenceId: string,
    description: string,
  ): Promise<SchoolSmsQuota> {
    if (amount <= 0) return await this.getOrCreateQuota(schoolId);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const quota = await queryRunner.manager.findOne(SchoolSmsQuota, {
        where: { schoolId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!quota) {
        throw new NotFoundException(`Quota record not found for school ${schoolId}`);
      }

      const previousBalance = quota.balance;
      const newBalance = previousBalance + amount;

      quota.balance = newBalance;
      quota.totalUsed = Math.max(0, (quota.totalUsed || 0) - amount);
      await queryRunner.manager.save(quota);

      const txn = queryRunner.manager.create(SmsQuotaTransaction, {
        schoolId,
        type: SmsQuotaTransactionType.REFUND,
        amount: amount,
        previousBalance,
        newBalance,
        referenceId,
        description: `Refund: ${description}`,
      });
      await queryRunner.manager.save(txn);

      await queryRunner.commitTransaction();
      this.logger.log(
        `Refunded ${amount} SMS credits to school ${schoolId}. New balance: ${newBalance}`,
      );
      return quota;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Super Admin Manual Quota Adjustment (Add or Deduct)
   */
  async adjustQuotaBySuperAdmin(
    schoolId: string,
    dto: AdjustQuotaDto,
    adminId?: string,
  ): Promise<SchoolSmsQuota> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let quota = await queryRunner.manager.findOne(SchoolSmsQuota, {
        where: { schoolId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!quota) {
        quota = queryRunner.manager.create(SchoolSmsQuota, {
          schoolId,
          balance: 0,
          totalPurchased: 0,
          totalAllocated: 0,
          totalUsed: 0,
          isEnabled: true,
          lowBalanceThreshold: 50,
        });
        quota = await queryRunner.manager.save(quota);
      }

      const previousBalance = quota.balance;
      const isAdd = dto.action === QuotaAdjustmentAction.ADD;
      const changeAmount = isAdd ? dto.amount : -dto.amount;

      if (!isAdd && quota.balance < dto.amount) {
        throw new BadRequestException(
          `Cannot deduct ${dto.amount} credits. Current balance is only ${quota.balance}.`,
        );
      }

      const newBalance = previousBalance + changeAmount;
      quota.balance = newBalance;

      if (isAdd) {
        quota.totalAllocated = (quota.totalAllocated || 0) + dto.amount;
      }

      await queryRunner.manager.save(quota);

      const txn = queryRunner.manager.create(SmsQuotaTransaction, {
        schoolId,
        type: SmsQuotaTransactionType.ALLOCATION,
        amount: changeAmount,
        previousBalance,
        newBalance,
        referenceId: adminId || 'SUPER_ADMIN',
        description:
          dto.reason ||
          `Super Admin quota ${isAdd ? 'allocation' : 'deduction'} of ${dto.amount} credits`,
        performedById: adminId || null,
      });
      await queryRunner.manager.save(txn);

      await queryRunner.commitTransaction();
      return quota;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Super Admin toggle enabling / disabling SMS service for a school
   */
  async toggleSchoolSmsStatus(
    schoolId: string,
    isEnabled: boolean,
  ): Promise<SchoolSmsQuota> {
    const quota = await this.getOrCreateQuota(schoolId);
    quota.isEnabled = isEnabled;
    return await this.quotaRepository.save(quota);
  }

  /**
   * School Buys an SMS Package (Automatic Quota Provisioning upon payment)
   */
  async purchasePackage(
    schoolId: string,
    dto: BuySmsPackageDto,
    currentUser?: any,
  ): Promise<{
    success: boolean;
    purchase: SmsPurchase;
    quota: SchoolSmsQuota;
    message: string;
  }> {
    const pkg = await this.packageRepository.findOne({
      where: { id: dto.packageId },
    });

    if (!pkg) {
      throw new NotFoundException(`SMS Package with ID ${dto.packageId} not found`);
    }

    if (!pkg.isActive) {
      throw new BadRequestException('Selected SMS package is currently inactive.');
    }

    const price = Number(pkg.price);
    const smsCount = Number(pkg.smsCount);
    const userId = currentUser?.id || currentUser?.userId || null;
    const userName = currentUser?.name || currentUser?.fullName || 'School Admin';

    // 1. Process payment if payment method is WALLET
    if (dto.paymentMethod === SmsPurchasePaymentMethod.WALLET) {
      try {
        await this.walletService.addExpense(
          schoolId,
          {
            id: userId,
            name: userName,
            email: currentUser?.email,
            role: currentUser?.role,
          },
          {
            amount: price,
            category: 'SMS Purchase',
            title: `SMS Bundle: ${pkg.name}`,
            description: `Auto-purchase of ${smsCount} SMS credits for school`,
            paymentMethod: PaymentMethod.ONLINE,
          },
        );
      } catch (err: any) {
        throw new BadRequestException(
          `Treasury Wallet deduction failed: ${err.message || 'Insufficient funds in school wallet'}`,
        );
      }
    } else {
      // Offline / Direct mobile banking requires transactionId
      if (!dto.transactionId || dto.transactionId.trim() === '') {
        throw new BadRequestException(
          'transactionId is required when paying via mobile banking, bank transfer, or online.',
        );
      }
    }

    // 2. Provision Quota and Save Purchase inside an atomic transaction
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let quota = await queryRunner.manager.findOne(SchoolSmsQuota, {
        where: { schoolId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!quota) {
        quota = queryRunner.manager.create(SchoolSmsQuota, {
          schoolId,
          balance: 0,
          totalPurchased: 0,
          totalAllocated: 0,
          totalUsed: 0,
          isEnabled: true,
          lowBalanceThreshold: 50,
        });
        quota = await queryRunner.manager.save(quota);
      }

      const previousBalance = quota.balance;
      const newBalance = previousBalance + smsCount;

      quota.balance = newBalance;
      quota.totalPurchased = (quota.totalPurchased || 0) + smsCount;
      const savedQuota = await queryRunner.manager.save(quota);

      const purchase = queryRunner.manager.create(SmsPurchase, {
        schoolId,
        packageId: pkg.id,
        smsCount,
        amount: price,
        paymentMethod: dto.paymentMethod,
        transactionId: dto.transactionId || `WALLET-TXN-${Date.now()}`,
        status: SmsPurchaseStatus.COMPLETED,
        notes: dto.notes || `Purchased package ${pkg.name}`,
        approvedById: userId,
        paymentDetails: {
          packageName: pkg.name,
          perSmsRate: pkg.perSmsRate,
          autoProvisioned: true,
          purchasedBy: userName,
          timestamp: new Date().toISOString(),
        },
      });
      const savedPurchase = await queryRunner.manager.save(purchase);

      const txn = queryRunner.manager.create(SmsQuotaTransaction, {
        schoolId,
        type: SmsQuotaTransactionType.PURCHASE,
        amount: smsCount,
        previousBalance,
        newBalance,
        referenceId: savedPurchase.id,
        description: `Purchased package: ${pkg.name} (${smsCount} credits)`,
        performedById: userId,
      });
      await queryRunner.manager.save(txn);

      await queryRunner.commitTransaction();

      this.logger.log(
        `Successfully purchased package ${pkg.name} for school ${schoolId}. Added ${smsCount} credits. New balance: ${newBalance}`,
      );

      return {
        success: true,
        purchase: savedPurchase,
        quota: savedQuota,
        message: `Successfully purchased ${smsCount} SMS credits. Your new balance is ${newBalance}.`,
      };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Get quota summary for a specific school
   */
  async getSchoolQuotaSummary(schoolId: string) {
    const quota = await this.getOrCreateQuota(schoolId);
    const school = await this.schoolRepository.findOne({
      where: [{ schoolId }, { id: schoolId }],
    });

    const isLowBalance = quota.balance <= quota.lowBalanceThreshold;

    // Recent 5 transactions
    const recentTransactions = await this.transactionRepository.find({
      where: { schoolId },
      order: { createdAt: 'DESC' },
      take: 5,
    });

    return {
      schoolId,
      schoolName: school?.name || 'School',
      balance: quota.balance,
      totalPurchased: quota.totalPurchased,
      totalAllocated: quota.totalAllocated,
      totalUsed: quota.totalUsed,
      isEnabled: quota.isEnabled,
      lowBalanceThreshold: quota.lowBalanceThreshold,
      isLowBalance,
      recentTransactions,
      updatedAt: quota.updatedAt,
    };
  }

  /**
   * Super Admin: View all schools' SMS Quotas with filters & pagination
   */
  async getAllSchoolsQuota(page = 1, limit = 20, search?: string) {
    const skip = (page - 1) * limit;

    const qb = this.schoolRepository.createQueryBuilder('school');

    if (search && search.trim()) {
      qb.where(
        '(school.name ILIKE :search OR school.schoolId ILIKE :search OR school.email ILIKE :search)',
        { search: `%${search.trim()}%` },
      );
    }

    qb.orderBy('school.name', 'ASC').skip(skip).take(limit);

    const [schools, total] = await qb.getManyAndCount();

    const schoolIds = schools.map((s) => s.schoolId || s.id);
    let quotas: SchoolSmsQuota[] = [];
    if (schoolIds.length > 0) {
      quotas = await this.quotaRepository.find({
        where: { schoolId: In(schoolIds) },
      });
    }

    const quotaMap = new Map<string, SchoolSmsQuota>();
    for (const q of quotas) {
      quotaMap.set(q.schoolId, q);
    }

    const items = schools.map((s) => {
      const sid = s.schoolId || s.id;
      const q = quotaMap.get(sid) || {
        schoolId: sid,
        balance: 0,
        totalPurchased: 0,
        totalAllocated: 0,
        totalUsed: 0,
        isEnabled: true,
        lowBalanceThreshold: 50,
      };

      return {
        id: s.id,
        schoolId: sid,
        name: s.name,
        email: s.email,
        phone: s.phone,
        isActive: s.isActive,
        quota: {
          balance: q.balance,
          totalPurchased: q.totalPurchased,
          totalAllocated: q.totalAllocated,
          totalUsed: q.totalUsed,
          isEnabled: q.isEnabled,
          isLowBalance: q.balance <= q.lowBalanceThreshold,
        },
      };
    });

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  /**
   * Super Admin Global SMS Overview
   */
  async getGlobalOverview() {
    const totalSchools = await this.schoolRepository.count();

    const quotaTotals = await this.quotaRepository
      .createQueryBuilder('q')
      .select('SUM(q.balance)', 'totalBalance')
      .addSelect('SUM(q.totalPurchased)', 'totalPurchased')
      .addSelect('SUM(q.totalAllocated)', 'totalAllocated')
      .addSelect('SUM(q.totalUsed)', 'totalUsed')
      .getRawOne();

    const revenueTotal = await this.purchaseRepository
      .createQueryBuilder('p')
      .select('SUM(p.amount)', 'totalRevenue')
      .addSelect('COUNT(p.id)', 'totalOrders')
      .where('p.status = :status', { status: SmsPurchaseStatus.COMPLETED })
      .getRawOne();

    const pendingPurchases = await this.purchaseRepository.count({
      where: { status: SmsPurchaseStatus.PENDING },
    });

    return {
      totalSchools,
      totalRemainingBalance: parseInt(quotaTotals?.totalBalance || '0', 10),
      totalPurchasedCredits: parseInt(quotaTotals?.totalPurchased || '0', 10),
      totalAllocatedCredits: parseInt(quotaTotals?.totalAllocated || '0', 10),
      totalUsedCredits: parseInt(quotaTotals?.totalUsed || '0', 10),
      totalRevenue: parseFloat(revenueTotal?.totalRevenue || '0'),
      totalCompletedOrders: parseInt(revenueTotal?.totalOrders || '0', 10),
      pendingPurchasesCount: pendingPurchases,
    };
  }

  // ─── SMS Packages Management ────────────────────────────────────

  async getPackages(activeOnly = true): Promise<SmsPackage[]> {
    const where = activeOnly ? { isActive: true } : {};
    return await this.packageRepository.find({
      where,
      order: { smsCount: 'ASC' },
    });
  }

  async getPackageById(id: string): Promise<SmsPackage> {
    const pkg = await this.packageRepository.findOne({ where: { id } });
    if (!pkg) {
      throw new NotFoundException(`SMS Package with ID ${id} not found`);
    }
    return pkg;
  }

  async createPackage(dto: CreateSmsPackageDto): Promise<SmsPackage> {
    const perSmsRate = Number((dto.price / dto.smsCount).toFixed(4));
    const pkg = this.packageRepository.create({
      ...dto,
      perSmsRate,
    });
    return await this.packageRepository.save(pkg);
  }

  async updatePackage(id: string, dto: UpdateSmsPackageDto): Promise<SmsPackage> {
    const pkg = await this.getPackageById(id);
    Object.assign(pkg, dto);

    if (dto.price !== undefined || dto.smsCount !== undefined) {
      pkg.perSmsRate = Number((pkg.price / pkg.smsCount).toFixed(4));
    }

    return await this.packageRepository.save(pkg);
  }

  async deletePackage(id: string): Promise<void> {
    const pkg = await this.getPackageById(id);
    await this.packageRepository.remove(pkg);
  }

  // ─── Quota Transaction & Purchase History ───────────────────────

  async getTransactions(query: QuerySmsTransactionsDto, schoolIdFilter?: string) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const qb = this.transactionRepository.createQueryBuilder('txn');

    const effectiveSchoolId = schoolIdFilter || query.schoolId;
    if (effectiveSchoolId) {
      qb.andWhere('txn.schoolId = :schoolId', { schoolId: effectiveSchoolId });
    }

    if (query.type) {
      qb.andWhere('txn.type = :type', { type: query.type });
    }

    if (query.search) {
      qb.andWhere(
        '(txn.description ILIKE :search OR txn.referenceId ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    if (query.startDate) {
      qb.andWhere('txn.createdAt >= :startDate', { startDate: query.startDate });
    }

    if (query.endDate) {
      qb.andWhere('txn.createdAt <= :endDate', { endDate: query.endDate });
    }

    qb.orderBy('txn.createdAt', 'DESC').skip(skip).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  async getPurchases(query: QuerySmsPurchasesDto, schoolIdFilter?: string) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const qb = this.purchaseRepository
      .createQueryBuilder('purchase')
      .leftJoinAndSelect('purchase.package', 'package');

    const effectiveSchoolId = schoolIdFilter || query.schoolId;
    if (effectiveSchoolId) {
      qb.andWhere('purchase.schoolId = :schoolId', {
        schoolId: effectiveSchoolId,
      });
    }

    if (query.status) {
      qb.andWhere('purchase.status = :status', { status: query.status });
    }

    if (query.search) {
      qb.andWhere(
        '(purchase.transactionId ILIKE :search OR purchase.notes ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    qb.orderBy('purchase.createdAt', 'DESC').skip(skip).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  /**
   * Super Admin: Update purchase status (e.g. approve pending bank transfer)
   */
  async updatePurchaseStatus(
    purchaseId: string,
    status: SmsPurchaseStatus,
    adminId?: string,
  ): Promise<SmsPurchase> {
    const purchase = await this.purchaseRepository.findOne({
      where: { id: purchaseId },
    });

    if (!purchase) {
      throw new NotFoundException(`Purchase with ID ${purchaseId} not found`);
    }

    // If previously not completed, and now completing, credit the school quota!
    if (
      purchase.status !== SmsPurchaseStatus.COMPLETED &&
      status === SmsPurchaseStatus.COMPLETED
    ) {
      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction();

      try {
        let quota = await queryRunner.manager.findOne(SchoolSmsQuota, {
          where: { schoolId: purchase.schoolId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!quota) {
          quota = queryRunner.manager.create(SchoolSmsQuota, {
            schoolId: purchase.schoolId,
            balance: 0,
            totalPurchased: 0,
            totalAllocated: 0,
            totalUsed: 0,
            isEnabled: true,
            lowBalanceThreshold: 50,
          });
          quota = await queryRunner.manager.save(quota);
        }

        const previousBalance = quota.balance;
        const newBalance = previousBalance + purchase.smsCount;

        quota.balance = newBalance;
        quota.totalPurchased = (quota.totalPurchased || 0) + purchase.smsCount;
        await queryRunner.manager.save(quota);

        purchase.status = SmsPurchaseStatus.COMPLETED;
        purchase.approvedById = adminId || null;
        await queryRunner.manager.save(purchase);

        const txn = queryRunner.manager.create(SmsQuotaTransaction, {
          schoolId: purchase.schoolId,
          type: SmsQuotaTransactionType.PURCHASE,
          amount: purchase.smsCount,
          previousBalance,
          newBalance,
          referenceId: purchase.id,
          description: `Approved purchase order (${purchase.smsCount} credits)`,
          performedById: adminId || null,
        });
        await queryRunner.manager.save(txn);

        await queryRunner.commitTransaction();
        return purchase;
      } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
      } finally {
        await queryRunner.release();
      }
    } else {
      purchase.status = status;
      purchase.approvedById = adminId || null;
      return await this.purchaseRepository.save(purchase);
    }
  }
}
