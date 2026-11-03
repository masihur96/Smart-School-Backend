import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';
import { SmsPurchasePaymentMethod } from '../entities/sms-purchase.entity';

export class BuySmsPackageDto {
  @ApiProperty({
    description: 'UUID of the SMS Package being purchased',
    example: 'd9b2d63d-a233-4f9e-9d29-677685d0d611',
  })
  @IsUUID()
  @IsNotEmpty()
  packageId: string;

  @ApiProperty({
    enum: SmsPurchasePaymentMethod,
    description: 'Payment method: WALLET (auto-deduct from Treasury Wallet), MOBILE_BANKING, BANK_TRANSFER, ONLINE, CASH',
    example: SmsPurchasePaymentMethod.WALLET,
  })
  @IsEnum(SmsPurchasePaymentMethod)
  @IsNotEmpty()
  paymentMethod: SmsPurchasePaymentMethod;

  @ApiPropertyOptional({
    description: 'Transaction ID / Reference Number (Required for MOBILE_BANKING, BANK_TRANSFER, ONLINE)',
    example: 'BKASH-TXN-98472910',
  })
  @IsString()
  @IsOptional()
  transactionId?: string;

  @ApiPropertyOptional({
    description: 'Additional notes or payment remarks',
    example: 'Paid via bKash Merchant',
  })
  @IsString()
  @IsOptional()
  notes?: string;
}
