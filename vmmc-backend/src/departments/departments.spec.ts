import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { DepartmentsController } from './departments.controller';
import { DepartmentsService } from './departments.service';

/** Someone asking to move to another department picks it from a list instead of typing its code. */
describe('GET /departments/options: the department list for anyone who has to choose one', () => {
  function service() {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'd-2', name: 'Radiology', code: 'RAD', unit_head_id: 'emp-head-2' });
    db.seed('departments', { id: 'd-1', name: 'Nursing', code: 'NUR', unit_head_id: 'emp-head-1' });
    db.seed('departments', { id: 'd-3', name: 'Laboratory', code: 'LAB', unit_head_id: null });
    return new DepartmentsService({ getClient: () => db.client } as unknown as SupabaseService);
  }

  it('is open to staff, unit heads and administrators', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DepartmentsController.prototype.findOptions)).toEqual(['STAFF', 'UNIT_HEAD', 'ADMIN']);
  });

  it('gives each department its id, name and code, in name order', async () => {
    expect(await service().findOptions()).toEqual([
      { id: 'd-3', name: 'Laboratory', code: 'LAB' },
      { id: 'd-1', name: 'Nursing', code: 'NUR' },
      { id: 'd-2', name: 'Radiology', code: 'RAD' },
    ]);
  });

  it('does not say who heads a department (a staff member is allowed to read this list)', async () => {
    for (const row of await service().findOptions()) expect(Object.keys(row).sort()).toEqual(['code', 'id', 'name']);
  });

  it('the full list, with the unit head, stays with unit heads and administrators', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DepartmentsController.prototype.findAll)).toEqual(['UNIT_HEAD', 'ADMIN']);
  });
});
