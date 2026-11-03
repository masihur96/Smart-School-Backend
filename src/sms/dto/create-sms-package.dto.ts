import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';

export class CreateSmsPackageDto {
  @ApiProperty({
    description: 'Name of the SMS package',
    example: '1,000 SMS Bundle',
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    description: 'Number of SMS credits included in the package',
    example: 1000,
  })
  @IsInt()
  @IsPositive()
  smsCount: number;

  @ApiProperty({
    description: 'Price in BDT',
    example: 450.00,
  })
  @IsNumber()
  @IsPositive()
  price: number;

  @ApiPropertyOptional({
    description: 'Description or perks included with this bundle',
    example: 'Standard bundle for school campaigns with no expiration.',
  })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({
    description: 'Whether this package is featured / popular',
    default: false,
  })
  @IsBoolean()
  @IsOptional()
  isPopular?: boolean;

  @ApiPropertyOptional({
    description: 'Whether this package is active and visible for schools',
    default: true,
  })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
