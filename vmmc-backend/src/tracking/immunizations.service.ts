import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { assertRecordAccess } from '../common/assert-access';
import { NOT_MONITORED_MESSAGE, SCREENING_EXEMPT_ROLE } from '../common/screened';
import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { CreateImmunizationDto } from './dto/create-immunization.dto';
import { todayInManila } from '../common/manila-date';
import { readPages } from '../common/read-pages';

export interface ImmunizationRow {
  id: string;
  employee_id: string;
  vaccine_type: string;
  dose: number;
  administered_date: string;
  next_due_date: string | null;
  quarter: string | null;
}

/** The facts of one dose, as the table stores them. */
export interface DoseFields {
  vaccine_type: string;
  dose: number;
  administered_date: string;
  next_due_date: string | null;
  quarter: string | null;
}

/** Said when the database refuses a dose it already has (migration 20261210010000_immunization_dose_unique.sql). */
const alreadyRecorded = (vaccine: string, dose: number, date: string) =>
  // The vaccine as typed can carry extra spaces; the message names it tidily.
  new ConflictException(`Dose ${dose} of ${vaccine.replace(/\s+/g, ' ').trim()} given on ${date} is already recorded for this person.`);

@Injectable()
export class ImmunizationsService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async listForEmployee(currentUser: EmployeeContext, employeeId: string) {
    const client = this.supabaseService.getClient();
    const { data: employee } = await client.from('employees').select('id, department_id').eq('id', employeeId).maybeSingle();
    if (!employee) throw new NotFoundException('Employee not found.');
    assertRecordAccess(currentUser, employee.department_id, employee.id);

    const { data, error } = await client
      .from('immunizations')
      .select('id, employee_id, vaccine_type, dose, administered_date, next_due_date, quarter')
      .eq('employee_id', employeeId)
      .order('administered_date', { ascending: false });
    if (error) throw error;
    return data ?? [];
  }

  async create(employeeId: string, dto: CreateImmunizationDto) {
    const client = this.supabaseService.getClient();
    const { data: employee } = await client.from('employees').select('id, role').eq('id', employeeId).maybeSingle();
    if (!employee) throw new NotFoundException('Employee not found.');
    if (employee.role === SCREENING_EXEMPT_ROLE) throw new BadRequestException(NOT_MONITORED_MESSAGE);

    const { data, error } = await client
      .from('immunizations')
      .insert({
        employee_id: employeeId,
        vaccine_type: dto.vaccineType,
        dose: dto.dose,
        administered_date: dto.administeredDate,
        next_due_date: dto.nextDueDate ?? null,
        quarter: dto.quarter ?? null,
      })
      .select()
      .single();
    // The same person, vaccine, dose and date a second time (a double click, a retried request): the database refuses it.
    if (error?.code === '23505') throw alreadyRecorded(dto.vaccineType, dto.dose, dto.administeredDate);
    if (error) throw error;
    return data;
  }

  /** The dose an administrator recorded when approving a staff member's uploaded certificate. It remembers its document
   * (`document_id`), and the unique index on that column means one document can produce only one dose: a second attempt for
   * the same document (an approval retried after a half-finished first one) finds the first dose instead of adding another,
   * and brings it up to date with the reading just entered (the document is still pending, so the latest reading wins).
   * `created` says whether this call wrote the row, so the caller only takes back what it added itself. */
  async createFromDocument(employeeId: string, documentId: string, dose: DoseFields): Promise<{ id: string; created: boolean }> {
    const client = this.supabaseService.getClient();
    const { data, error } = await client
      .from('immunizations')
      .insert({ employee_id: employeeId, document_id: documentId, ...dose })
      .select('id')
      .single<{ id: string }>();
    if (!error && data) return { id: data.id, created: true };
    if (error?.code === '23505') {
      const { data: existing } = await client.from('immunizations').select('id').eq('document_id', documentId).maybeSingle<{ id: string }>();
      if (existing) {
        const { error: updateError } = await client.from('immunizations').update(dose).eq('id', existing.id);
        if (updateError) throw new BadRequestException(updateError.message);
        return { id: existing.id, created: false };
      }
    }
    // Not the same certificate, so the same dose was already recorded another way (typed in, or from another certificate).
    if (error?.code === '23505') throw alreadyRecorded(dose.vaccine_type, dose.dose, dose.administered_date);
    throw new BadRequestException(error?.message ?? 'The dose could not be recorded.');
  }

  /** Takes back a dose written by createFromDocument when the approval it belonged to could not be saved. Only ever called
   * for a dose that call really created; doses entered directly have no document and are never touched. */
  async removeFromDocument(documentId: string): Promise<void> {
    const { error } = await this.supabaseService.getClient().from('immunizations').delete().eq('document_id', documentId);
    if (error) throw error;
  }

  /** Overdue = this is the most recent dose per employee+vaccine and its next_due_date has passed
   * (an employee who already logged a newer dose is, by definition, no longer overdue on the old one).
   * Picks the latest dose per employee+vaccine FIRST, then checks overdue-ness on that one row only —
   * otherwise an old overdue dose superseded by an on-time newer one would be wrongly flagged. */
  async findOverdueDoses(): Promise<ImmunizationRow[]> {
    // Every dose on file, a page at a time: the database answers at most 1,000 rows to one request and says nothing when it
    // cuts, and with the newest first the rows cut off would be the oldest, which are the overdue ones (HANDOFF row 34). The
    // id after the date keeps the order the same from one page to the next, so no row is read twice or missed.
    const client = this.supabaseService.getClient();
    const data = await readPages<ImmunizationRow>((from, to) =>
      client
        .from('immunizations')
        .select('id, employee_id, vaccine_type, dose, administered_date, next_due_date, quarter')
        .order('administered_date', { ascending: false })
        .order('id')
        .range(from, to)
        .returns<ImmunizationRow[]>(),
    );

    // The registry tells vaccines apart without regard to case or spacing (registry-builders.ts), so the scan must too: with
    // "Hepatitis B" and "hepatitis b" counted as two vaccines, an old overdue dose written one way was still reported after a
    // newer dose written the other way had superseded it. Doses typed by hand and doses imported from a logbook differ this way.
    const latestByEmployeeVaccine = new Map<string, ImmunizationRow>();
    for (const row of data) {
      const key = `${row.employee_id}:${row.vaccine_type.trim().toLowerCase().replace(/\s+/g, ' ')}`;
      if (!latestByEmployeeVaccine.has(key)) latestByEmployeeVaccine.set(key, row);
    }

    const today = todayInManila();
    return Array.from(latestByEmployeeVaccine.values()).filter((row) => row.next_due_date && row.next_due_date < today);
  }
}
