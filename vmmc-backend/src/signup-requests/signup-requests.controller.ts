import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import type { EmployeeContext } from '../auth/types/role';
import { ApproveSignupRequestDto, RejectSignupRequestDto } from './dto/decide-signup-request.dto';
import { SignupRequestsService } from './signup-requests.service';

@ApiTags('signup-requests')
@ApiBearerAuth('access-token')
@Controller('signup-requests')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles('ADMIN')
export class SignupRequestsController {
  constructor(private readonly signupRequestsService: SignupRequestsService) {}

  @Get()
  findPending() {
    return this.signupRequestsService.findPending();
  }

  @Patch(':id/approve')
  approve(@CurrentUser() employee: EmployeeContext, @Param('id') id: string, @Body() dto: ApproveSignupRequestDto) {
    return this.signupRequestsService.approve(employee, id, dto);
  }

  @Patch(':id/reject')
  reject(@CurrentUser() employee: EmployeeContext, @Param('id') id: string, @Body() dto: RejectSignupRequestDto) {
    return this.signupRequestsService.reject(employee, id, dto);
  }
}
