import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { SignupRequestsController } from './signup-requests.controller';

describe('SignupRequestsController', () => {
  it('is for administrators only: accepting adds a person to the staff list', () => {
    expect(Reflect.getMetadata(ROLES_KEY, SignupRequestsController)).toEqual(['ADMIN']);
  });

  it('is behind the sign-in and role guards, and no single route loosens the role', () => {
    const guards = Reflect.getMetadata('__guards__', SignupRequestsController) as unknown[];
    expect(guards).toEqual([SupabaseAuthGuard, RolesGuard]);
    for (const route of ['findPending', 'approve', 'reject'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, SignupRequestsController.prototype[route])).toBeUndefined();
    }
  });
});
