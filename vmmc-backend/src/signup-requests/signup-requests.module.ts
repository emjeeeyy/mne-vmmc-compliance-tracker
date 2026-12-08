import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { EmailChannel } from '../notifications/channels/email.channel';
import { SignupRequestsController } from './signup-requests.controller';
import { SignupRequestsService } from './signup-requests.service';

// EmailChannel is provided here, as in AuthModule: it depends only on ConfigService.
@Module({
  imports: [AuthModule, ComplianceModule],
  controllers: [SignupRequestsController],
  providers: [SignupRequestsService, EmailChannel],
})
export class SignupRequestsModule {}
