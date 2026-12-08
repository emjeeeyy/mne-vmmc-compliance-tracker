import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmployeeContext } from '../auth/types/role';
import { getNextEmployeeId, normalizeEmployeeId, validateEmployeeId } from '../common/assert-access';
import { likeLiteral } from '../common/like-literal';
import { todayInManila } from '../common/manila-date';
import { emailLinkAddress } from '../common/web-address';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { EmailChannel } from '../notifications/channels/email.channel';
import { buildRequestAcceptedEmail, buildRequestRejectedEmail } from '../notifications/email-templates/signup.template';
import { SupabaseService } from '../supabase/supabase.service';
import { ApproveSignupRequestDto, RejectSignupRequestDto } from './dto/decide-signup-request.dto';

interface RequestRow {
  id: string;
  email: string;
  full_name: string;
  department_id: string;
  job_title: string | null;
  birth_date: string | null;
  date_hired: string | null;
  phone: string | null;
  employment_type: 'PERMANENT' | 'COS';
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  created_at: string;
  departments?: { name: string } | { name: string }[] | null;
}

const DECIDED = { APPROVED: 'accepted', REJECTED: 'rejected' } as const;

const departmentName = (row: RequestRow) =>
  (Array.isArray(row.departments) ? row.departments[0] : row.departments)?.name ?? '';

/**
 * The administrator's side of "ask to be added": the waiting requests, and accepting or rejecting one. Accepting puts the
 * person on the staff list as STAFF (a unit head or administrator is still set by a developer, because it also changes who
 * a department's alerts go to). They then create their account like anyone else on the list.
 */
@Injectable()
export class SignupRequestsService {
  private readonly logger = new Logger(SignupRequestsService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly complianceRecords: ComplianceRecordService,
    private readonly emailChannel: EmailChannel,
    private readonly configService: ConfigService,
  ) {}

  async findPending() {
    const client = this.supabaseService.getClient();
    const { data, error } = await client
      .from('signup_requests')
      .select('*, departments!signup_requests_department_id_fkey(name)')
      .eq('status', 'PENDING')
      .order('created_at', { ascending: true });
    if (error) throw new BadRequestException(error.message);
    const requests = (data ?? []) as unknown as RequestRow[];
    if (requests.length === 0) return [];

    const { data: people, error: peopleError } = await client.from('employees').select('employee_id').like('employee_id', 'VMMC-%');
    if (peopleError) throw new BadRequestException(peopleError.message);
    const ids = (people ?? []).map((p) => p.employee_id as string);
    const suggestedIds = { PERMANENT: getNextEmployeeId('PERMANENT', ids), COS: getNextEmployeeId('COS', ids) };

    return Promise.all(
      requests.map(async (row) => {
        const holder = await this.personWithEmail(row.email);
        return {
          id: row.id,
          email: row.email,
          fullName: row.full_name,
          department: departmentName(row),
          jobTitle: row.job_title,
          birthDate: row.birth_date,
          dateHired: row.date_hired,
          mobileNumber: row.phone,
          employmentType: row.employment_type,
          createdAt: row.created_at,
          suggestedIds,
          alreadyOnList: holder ? `${holder.full_name} (${holder.employee_id})` : null,
        };
      }),
    );
  }

  async approve(currentUser: EmployeeContext, id: string, dto: ApproveSignupRequestDto) {
    const employeeId = validateEmployeeId(normalizeEmployeeId(dto.employeeId), dto.employmentType);
    const request = await this.getPendingOrThrow(id);
    const client = this.supabaseService.getClient();

    const holder = await this.personWithEmail(request.email);
    if (holder) {
      throw new BadRequestException(
        `This email is already on the staff list as ${holder.full_name} (${holder.employee_id}). Reject this request: they can create their account with it.`,
      );
    }
    const { data: taken, error: takenError } = await client.from('employees').select('full_name').eq('employee_id', employeeId).maybeSingle();
    if (takenError) throw new BadRequestException(takenError.message);
    if (taken) throw new BadRequestException(`${employeeId} already belongs to ${taken.full_name}. Give a different Employee ID.`);

    // Claimed first, so two administrators (or a double click) cannot both add the person.
    await this.decide(request.id, { status: 'APPROVED', reviewed_by: currentUser.id, reviewed_at: new Date().toISOString() });

    const { data: added, error: addError } = await client
      .from('employees')
      .insert({
        employee_id: employeeId,
        full_name: request.full_name,
        email: request.email,
        department_id: request.department_id,
        job_title: request.job_title ?? `${departmentName(request)} Staff`,
        birth_date: request.birth_date,
        date_hired: request.date_hired,
        phone: request.phone,
        role: 'STAFF',
      })
      .select('id')
      .single();
    if (addError || !added) {
      this.logger.error(`Could not add the person from sign-up request ${request.id}: ${addError?.message}`);
      await client.from('signup_requests').update({ status: 'PENDING', reviewed_by: null, reviewed_at: null }).eq('id', request.id);
      throw new BadRequestException('The person could not be added. The request is still waiting; please try again.');
    }
    const { error: linkError } = await client.from('signup_requests').update({ employee_id: added.id }).eq('id', request.id);
    if (linkError) this.logger.error(`Could not link sign-up request ${request.id} to its record: ${linkError.message}`);

    try {
      await this.complianceRecords.ensureCurrentCycleRecords(todayInManila(), { force: true });
    } catch (error) {
      // The person is added either way, and the daily check makes any record that is missing.
      this.logger.error(`Exam record not made yet for sign-up request ${request.id}: ${error instanceof Error ? error.message : String(error)}`);
    }

    const address = emailLinkAddress(this.configService.get<string>('APP_URL'), this.configService.get<string>('CORS_ORIGIN'));
    const message = buildRequestAcceptedEmail({ name: request.full_name, employeeId, signupUrl: `${address}/signup` });
    void this.emailChannel.send(request.email, message.subject, message.text, message.html);
    return { employeeId };
  }

  async reject(currentUser: EmployeeContext, id: string, dto: RejectSignupRequestDto) {
    const request = await this.getPendingOrThrow(id);
    const reason = dto.reason?.replace(/\s+/g, ' ').trim() || null;
    await this.decide(request.id, {
      status: 'REJECTED',
      reviewed_by: currentUser.id,
      reviewed_at: new Date().toISOString(),
      review_notes: reason,
      // Someone who was not accepted: only who asked and what was decided is kept.
      birth_date: null,
      date_hired: null,
      phone: null,
      job_title: null,
    });
    const message = buildRequestRejectedEmail({ name: request.full_name, reason });
    void this.emailChannel.send(request.email, message.subject, message.text, message.html);
    return { ok: true };
  }

  /** Writes the decision only if the request is still waiting. */
  private async decide(id: string, values: Record<string, unknown>) {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('signup_requests')
      .update(values)
      .eq('id', id)
      .eq('status', 'PENDING')
      .select('id')
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new BadRequestException('This request has just been decided by someone else.');
  }

  private async getPendingOrThrow(id: string): Promise<RequestRow> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('signup_requests')
      .select('*, departments!signup_requests_department_id_fkey(name)')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const request = data as unknown as RequestRow | null;
    if (!request) throw new NotFoundException('Sign-up request not found.');
    if (request.status !== 'PENDING') throw new BadRequestException(`This request has already been ${DECIDED[request.status]}.`);
    return request;
  }

  private async personWithEmail(email: string): Promise<{ full_name: string; employee_id: string } | null> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('full_name, employee_id')
      .ilike('email', likeLiteral(email))
      .limit(1)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    return data as { full_name: string; employee_id: string } | null;
  }
}
