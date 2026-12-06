import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import type { EmployeeContext } from '../auth/types/role';
import { ClinicalCaseService } from './clinical-case.service';
import { CloseCriticalCaseDto } from './dto/close-critical-case.dto';

@ApiTags('clinical-cases')
@ApiBearerAuth('access-token')
@Controller('clinical-cases')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles('ADMIN')
export class ClinicalCasesController {
  constructor(private readonly clinicalCaseService: ClinicalCaseService) {}

  /** Records the physician's clearance and closes the person's open Critical case (this year's record). ADMIN only. */
  @Post(':employeeId/close')
  close(
    @CurrentUser() admin: EmployeeContext,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: CloseCriticalCaseDto,
  ) {
    return this.clinicalCaseService.close(admin, employeeId, dto);
  }
}
