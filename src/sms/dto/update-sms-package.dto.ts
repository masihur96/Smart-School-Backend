import { PartialType } from '@nestjs/swagger';
import { CreateSmsPackageDto } from './create-sms-package.dto';

export class UpdateSmsPackageDto extends PartialType(CreateSmsPackageDto) {}
