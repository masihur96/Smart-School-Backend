import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { School } from '../schools/entities/school.entity';
import { UsersModule } from '../users/users.module';
import { ClassesModule } from '../classes/classes.module';
import { SectionsModule } from '../sections/sections.module';
import { SubjectsModule } from '../subjects/subjects.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { FeesModule } from '../fees/fees.module';
import { ExamsModule } from '../exams/exams.module';
import { MarksModule } from '../marks/marks.module';
import { GeneralModule } from '../general/general.module';
import { HomeworkModule } from '../homework/homework.module';
import { AcademicCalendarModule } from '../academic-calendar/academic-calendar.module';
import { LibraryModule } from '../library/library.module';
import { McpAuthService } from './mcp-auth.service';
import { McpOAuthService } from './mcp-oauth.service';
import { McpToolsService } from './mcp-tools.service';
import { McpService } from './mcp.service';
import { McpController } from './mcp.controller';
import { McpOAuthController, McpWellKnownController } from './mcp-oauth.controller';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([School]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET', 'your-secret-key'),
      }),
      inject: [ConfigService],
    }),
    UsersModule,
    ClassesModule,
    SectionsModule,
    SubjectsModule,
    DashboardModule,
    AttendanceModule,
    FeesModule,
    ExamsModule,
    MarksModule,
    GeneralModule,
    HomeworkModule,
    AcademicCalendarModule,
    LibraryModule,
  ],
  controllers: [McpController, McpOAuthController, McpWellKnownController],
  providers: [McpAuthService, McpOAuthService, McpToolsService, McpService],
  exports: [McpService, McpAuthService, McpOAuthService],
})
export class McpModule {}
