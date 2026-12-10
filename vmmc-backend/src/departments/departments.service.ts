import { BadRequestException, Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';

@Injectable()
export class DepartmentsService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async findAll() {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('departments')
      .select('id, name, code, unit_head_id, created_at')
      .order('name');
    if (error) throw new BadRequestException(error.message);
    return data;
  }

  /**
   * What someone choosing a department needs: its id, name and code, nothing else. Open to every signed-in role (a staff member
   * asking to move to another department picks it from this list instead of typing its code), so it must not carry what
   * `findAll` does: who heads each department.
   */
  async findOptions() {
    const { data, error } = await this.supabaseService.getClient().from('departments').select('id, name, code').order('name');
    if (error) throw new BadRequestException(error.message);
    return data;
  }
}
