import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { SmsPurchaseStatus } from '../entities/sms-purchase.entity';

export class QuerySmsPurchasesDto {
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

  @ApiPropertyOptional({ enum: SmsPurchaseStatus })
  @IsEnum(SmsPurchaseStatus)
  @IsOptional()
  status?: SmsPurchaseStatus;

  @ApiPropertyOptional({ description: 'Filter by schoolId (Super Admin use)' })
  @IsUUID()
  @IsOptional()
  schoolId?: string;

  @ApiPropertyOptional({ description: 'Search transactionId or notes' })
  @IsString()
  @IsOptional()
  search?: string;
}
