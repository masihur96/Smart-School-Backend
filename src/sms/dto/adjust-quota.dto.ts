import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString } from 'class-validator';

export enum QuotaAdjustmentAction {
  ADD = 'ADD',
  DEDUCT = 'DEDUCT',
}

export class AdjustQuotaDto {
  @ApiProperty({
    description: 'Number of SMS credits to add or deduct',
    example: 500,
  })
  @IsInt()
  @IsPositive()
  amount: number;

  @ApiProperty({
    enum: QuotaAdjustmentAction,
    description: 'Whether to add (credit) or deduct (debit) the quota',
    example: QuotaAdjustmentAction.ADD,
  })
  @IsEnum(QuotaAdjustmentAction)
  @IsNotEmpty()
  action: QuotaAdjustmentAction;

  @ApiPropertyOptional({
    description: 'Reason for the adjustment (e.g. Promotional bonus, Correction, etc.)',
    example: 'Complimentary onboarding credits',
  })
  @IsString()
  @IsOptional()
  reason?: string;
}
