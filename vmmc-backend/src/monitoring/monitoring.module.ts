import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { EscalationsModule } from '../escalations/escalations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TrackingModule } from '../tracking/tracking.module';
import { ClinicalCaseService } from './clinical-case.service';
import { ClinicalCasesController } from './clinical-cases.controller';
import { EventClassifierService } from './event-classifier.service';
import { MonitoringController } from './monitoring.controller';
import { MonitoringService } from './monitoring.service';

@Module({
  imports: [AuthModule, ComplianceModule, EscalationsModule, NotificationsModule, TrackingModule],
  controllers: [MonitoringController, ClinicalCasesController],
  providers: [EventClassifierService, MonitoringService, ClinicalCaseService],
  exports: [MonitoringService, EventClassifierService],
})
export class MonitoringModule {}
