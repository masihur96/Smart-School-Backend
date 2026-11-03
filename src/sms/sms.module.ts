import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SmsService } from './sms.service';
import { SmsController } from './sms.controller';
import { SmsQuotaService } from './sms-quota.service';
import { SmsQuotaController } from './sms-quota.controller';
import { SmsLog } from './entities/sms-log.entity';
import { SchoolSmsQuota } from './entities/school-sms-quota.entity';
import { SmsQuotaTransaction } from './entities/sms-quota-transaction.entity';
import { SmsPackage } from './entities/sms-package.entity';
import { SmsPurchase } from './entities/sms-purchase.entity';
import { User } from '../users/entities/user.entity';
import { School } from '../schools/entities/school.entity';
import { WalletModule } from '../wallet/wallet.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SmsLog,
      SchoolSmsQuota,
      SmsQuotaTransaction,
      SmsPackage,
      SmsPurchase,
      User,
      School,
    ]),
    forwardRef(() => WalletModule),
  ],
  controllers: [SmsController, SmsQuotaController],
  providers: [SmsService, SmsQuotaService],
  exports: [SmsService, SmsQuotaService],
})
export class SmsModule {}
