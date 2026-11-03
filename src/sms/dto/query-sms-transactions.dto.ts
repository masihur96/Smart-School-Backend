import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { SmsQuotaTransactionType } from '../entities/sms-quota-transaction.entity';

export class QuerySmsTransactionsDto {
  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  limit?: number = 20;

  @ApiPropertyOptional({ enum: SmsQuotaTransactionType })
  @IsEnum(SmsQuotaTransactionType)
  @IsOptional()
  type?: SmsQuotaTransactionType;

  @ApiPropertyOptional({ description: 'Filter by schoolId (Super Admin use)' })
  @IsUUID()
  @IsOptional()
  schoolId?: string;

  @ApiPropertyOptional({ description: 'Filter from start date (ISO string)' })
  @IsDateString()
  @IsOptional()
  startDate?: string;

  @ApiPropertyOptional({ description: 'Filter to end date (ISO string)' })
  @IsDateString()
  @IsOptional()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Search in notes or reference ID' })
  @IsString()
  @IsOptional()
  search?: string;
}
