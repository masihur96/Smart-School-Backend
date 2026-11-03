import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SmsQuotaService } from './sms-quota.service';
import { BuySmsPackageDto } from './dto/buy-sms-package.dto';
import { QuerySmsTransactionsDto } from './dto/query-sms-transactions.dto';
import { QuerySmsPurchasesDto } from './dto/query-sms-purchases.dto';
import { JwtAuthGuard } from '../auth/jwt/jwt.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('Bulk SMS - Quota & Packages')
@ApiBearerAuth('bearer')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('sms/quota')
export class SmsQuotaController {
  constructor(private readonly smsQuotaService: SmsQuotaService) {}

  @Get('status')
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Get Current School SMS Quota Balance and Usage Statistics',
    description:
      'Returns remaining balance, total consumed credits, total purchased credits, and threshold alerts for the authenticated school.',
  })
  @ApiResponse({ status: 200, description: 'Quota summary returned successfully' })
  async getQuotaStatus(@CurrentUser() user: any) {
    const schoolId = user?.schoolId;
    if (!schoolId) {
      throw new BadRequestException('schoolId not found on current user session');
    }
    return await this.smsQuotaService.getSchoolQuotaSummary(schoolId);
  }

  @Get('packages')
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Get Active SMS Packages for Purchase',
    description:
      'Lists all active SMS bundles with credit count, price in BDT, and per-SMS cost.',
  })
  @ApiResponse({ status: 200, description: 'List of active SMS packages' })
  async getActivePackages() {
    return await this.smsQuotaService.getPackages(true);
  }

  @Post('buy')
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Purchase SMS Package with Automated Quota Provisioning',
    description:
      'Purchases an SMS bundle. Paying via WALLET automatically deducts funds from institutional treasury and instantly provisions the SMS credits. Paying via MOBILE_BANKING/ONLINE with transactionId immediately activates credits with payment audit.',
  })
  @ApiResponse({ status: 201, description: 'SMS bundle successfully purchased and credited' })
  async purchasePackage(
    @Body() dto: BuySmsPackageDto,
    @CurrentUser() user: any,
  ) {
    const schoolId = user?.schoolId;
    if (!schoolId) {
      throw new BadRequestException('schoolId not found on current user session');
    }
    return await this.smsQuotaService.purchasePackage(schoolId, dto, user);
  }

  @Get('transactions')
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Get School SMS Quota Usage & Credit History',
    description:
      'Returns chronological ledger of SMS deductions (usage), additions (purchases), bonuses (allocations), and refunds.',
  })
  @ApiResponse({ status: 200, description: 'Paginated SMS quota transactions' })
  async getTransactions(
    @Query() query: QuerySmsTransactionsDto,
    @CurrentUser() user: any,
  ) {
    const schoolId = user?.schoolId;
    if (!schoolId) {
      throw new BadRequestException('schoolId not found on current user session');
    }
    return await this.smsQuotaService.getTransactions(query, schoolId);
  }

  @Get('purchases')
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Get School SMS Purchase Orders History',
    description:
      'Returns past purchase invoices, amounts, payment methods, transaction references, and statuses.',
  })
  @ApiResponse({ status: 200, description: 'Paginated SMS purchase orders' })
  async getPurchases(
    @Query() query: QuerySmsPurchasesDto,
    @CurrentUser() user: any,
  ) {
    const schoolId = user?.schoolId;
    if (!schoolId) {
      throw new BadRequestException('schoolId not found on current user session');
    }
    return await this.smsQuotaService.getPurchases(query, schoolId);
  }
}
