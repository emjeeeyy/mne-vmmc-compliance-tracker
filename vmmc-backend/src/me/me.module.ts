import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { DocumentsModule } from '../documents/documents.module';
import { EmailChannel } from '../notifications/channels/email.channel';
import { NotificationsModule } from '../notifications/notifications.module';
import { SignaturesModule } from '../signatures/signatures.module';
import { ActivityService } from './activity.service';
import { DevicesService } from './devices.service';
import { MeController } from './me.controller';
import { ProfileService } from './profile.service';
import { SecurityService } from './security.service';

@Module({
  imports: [AuthModule, ComplianceModule, DocumentsModule, SignaturesModule, NotificationsModule],
  controllers: [MeController],
  // EmailChannel is provided here, as AuthModule does, because NotificationsModule does not export it; it only needs ConfigService.
  providers: [ProfileService, SecurityService, DevicesService, ActivityService, EmailChannel],
})
export class MeModule {}
