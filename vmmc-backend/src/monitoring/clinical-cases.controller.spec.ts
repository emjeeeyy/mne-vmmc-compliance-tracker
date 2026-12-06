import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { ClinicalCasesController } from './clinical-cases.controller';

describe('ClinicalCasesController — who may call what', () => {
  it('POST /clinical-cases/:employeeId/close is ADMIN-only at the route level, not just inside the service', () => {
    // Closing a case records that a physician cleared the person, which changes their clearance status. The service
    // refuses non-admins too; this guards the decorator so the route itself cannot quietly widen.
    expect(Reflect.getMetadata(ROLES_KEY, ClinicalCasesController)).toEqual([
      'ADMIN',
    ]);
  });

  it('runs the sign-in check and the role check before the route', () => {
    // @Roles only records the role; RolesGuard is what enforces it, so both guards must stay on the controller.
    expect(
      Reflect.getMetadata(GUARDS_METADATA, ClinicalCasesController),
    ).toEqual([SupabaseAuthGuard, RolesGuard]);
  });
});
