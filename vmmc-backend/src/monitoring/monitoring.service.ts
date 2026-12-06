import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { ACTIVE_STATUS, isActiveEmployee } from '../common/employment-status';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { SupabaseService } from '../supabase/supabase.service';
import { ImmunizationsService } from '../tracking/immunizations.service';
import { PepLogsService } from '../tracking/pep-logs.service';
import { EventClassifierService } from './event-classifier.service';
import { ComplianceRecordRow, EventSubtype } from './types';

@Injectable()
export class MonitoringService {
  private readonly logger = new Logger(MonitoringService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly complianceRecordService: ComplianceRecordService,
    private readonly eventClassifier: EventClassifierService,
    private readonly pepLogsService: PepLogsService,
    private readonly immunizationsService: ImmunizationsService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT, { timeZone: 'Asia/Manila' })
  async scheduledScan() {
    const summary = await this.runScan();
    this.logger.log(`Scheduled scan: ${JSON.stringify(summary)}`);
  }

  async runScan() {
    // Always re-checks (bypasses the once-per-process cache), so a person added since the last scan gets a record tonight.
    await this.complianceRecordService.ensureCurrentCycleRecords(undefined, { force: true });
    const cycleYear = new Date().getUTCFullYear();
    const today = new Date();

    // Two groups are left out of the exam scan, found in one query (a handful of ids, so excluding by id is cheap):
    //  - administrators are not screened (common/screened.ts);
    //  - people who are not active (common/employment-status.ts) get no reminders, no breach and no escalation. Before this the
    //    scan did not look at employment_status at all, so someone set to "Inactive" kept being texted and escalated.
    // Their existing records stay as history. Inactive people are also dropped from the exposure and vaccine checks below;
    // administrators are not (see there).
    const client = this.supabaseService.getClient();
    const { data: excluded, error: excludedError } = await client
      .from('employees')
      .select('id, role, employment_status')
      .or(`role.eq.${SCREENING_EXEMPT_ROLE},employment_status.neq.${ACTIVE_STATUS}`);
    if (excludedError) throw excludedError;
    const exemptIds = (excluded ?? []).map((e) => e.id);
    const inactiveIds = new Set((excluded ?? []).filter((e) => !isActiveEmployee(e.employment_status)).map((e) => e.id));

    let recordQuery = client
      .from('compliance_records')
      .select('id, employee_id, cycle_year, birthday_date, window_open_date, due_date, status, clinical_status')
      .eq('cycle_year', cycleYear);
    if (exemptIds.length > 0) recordQuery = recordQuery.not('employee_id', 'in', `(${exemptIds.join(',')})`);
    const { data: records, error } = await recordQuery.returns<ComplianceRecordRow[]>();
    if (error) throw error;

    const eventsEmitted: Partial<Record<EventSubtype, number>> = {};
    let recordsProcessed = 0;

    for (const record of records ?? []) {
      const emitted = await this.eventClassifier.classify(record, today);
      recordsProcessed += 1;
      for (const subtype of emitted) {
        eventsEmitted[subtype] = (eventsEmitted[subtype] ?? 0) + 1;
      }
    }

    // Exposure follow-ups and vaccine doses are watched for everyone who is active, administrators included (only the exam is
    // waived). A person who is not active is left out, the same as in the exam scan above.
    const overduePepLogs = (await this.pepLogsService.findOverdueFollowUps()).filter((log) => !inactiveIds.has(log.employee_id));
    for (const log of overduePepLogs) {
      const emitted = await this.eventClassifier.classifyPepFollowUp(log);
      if (emitted) eventsEmitted.PEP_FOLLOWUP_MISSED = (eventsEmitted.PEP_FOLLOWUP_MISSED ?? 0) + 1;
    }

    const overdueDoses = (await this.immunizationsService.findOverdueDoses()).filter((dose) => !inactiveIds.has(dose.employee_id));
    for (const dose of overdueDoses) {
      const emitted = await this.eventClassifier.classifyImmunizationOverdue(dose);
      if (emitted) eventsEmitted.IMMUNIZATION_OVERDUE = (eventsEmitted.IMMUNIZATION_OVERDUE ?? 0) + 1;
    }

    return { recordsProcessed, eventsEmitted };
  }
}
