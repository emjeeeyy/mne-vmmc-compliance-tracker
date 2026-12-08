import { ConflictException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AuditService } from '../audit/audit.service';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { examsToCheck, examYears } from '../compliance/current-exam';
import { readPages } from '../common/read-pages';
import { ACTIVE_STATUS, isActiveEmployee } from '../common/employment-status';
import { manilaHour, todayInManila } from '../common/manila-date';
import { isScanPaused } from '../common/scan-pause';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { SupabaseService } from '../supabase/supabase.service';
import { ImmunizationsService } from '../tracking/immunizations.service';
import { PepLogsService } from '../tracking/pep-logs.service';
import { EventClassifierService } from './event-classifier.service';
import { ComplianceRecordRow, EventSubtype } from './types';

/** 'nightly' is the stored name of the daily run, which used to be at midnight. */
export type ScanTrigger = 'nightly' | 'manual' | 'catch-up';

export interface ScanSummary {
  recordsProcessed: number;
  /** Records, follow-ups and doses that could not be checked. The next scan tries them again. */
  failed: number;
  /** Whole parts of the scan that could not run at all. */
  skipped: string[];
  eventsEmitted: Partial<Record<EventSubtype, number>>;
}

/** What is kept about a run, and shown to administrators as "Last scan". */
export interface ScanRecord {
  finishedAt: string;
  trigger: ScanTrigger;
  /** False when the scan stopped before it could go through the records. */
  completed: boolean;
  recordsProcessed: number;
  failed: number;
  skipped: string[];
}

/** Each run is one row of the append-only audit log (counts only, nothing about any person). */
const SCAN_ACTION = 'COMPLIANCE_SCAN';

/** A catch-up sends texts, so it runs only between these hours, Manila time. */
const CATCH_UP_FROM_HOUR = 8;
const CATCH_UP_UNTIL_HOUR = 20;

const reason = (error: unknown) => (error as { message?: string })?.message ?? String(error);

@Injectable()
export class MonitoringService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MonitoringService.name);
  private running: Promise<ScanSummary> | null = null;

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly complianceRecordService: ComplianceRecordService,
    private readonly eventClassifier: EventClassifierService,
    private readonly pepLogsService: PepLogsService,
    private readonly immunizationsService: ImmunizationsService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
  ) {}

  /** The scan lives in this process, so a restart around 8 a.m. would skip that day. Catching up is off unless switched
   * on (SCAN_CATCH_UP=true, meant for the hosted server only): a developer's copy uses the same database, and just starting it
   * must not text and email staff. Not awaited, so the server starts serving at once. */
  onApplicationBootstrap() {
    if (this.isPaused()) {
      this.logger.log('The compliance scan is switched off (SCAN_PAUSED=true): no automatic reminders or alerts are sent.');
      return;
    }
    if (!this.runsByItself()) {
      this.logger.log('The daily compliance scan does not run by itself on this copy (neither NODE_ENV=production nor SCAN_CATCH_UP=true).');
    }
    if (this.configService.get<string>('SCAN_CATCH_UP') === 'true') void this.catchUpIfMissed();
  }

  /** Switched off for the launch (common/scan-pause.ts). The screens that promise reminders say so while it is. */
  isPaused(): boolean {
    return isScanPaused(this.configService.get<string>('SCAN_PAUSED'));
  }

  /** Every copy of the backend uses the same database, so only the hosted one may text and email staff on its own: a laptop
   * left running used to. Either of the two settings the hosted server is given is enough. */
  private runsByItself(): boolean {
    if (this.isPaused()) return false;
    return this.configService.get<string>('NODE_ENV') === 'production' || this.configService.get<string>('SCAN_CATCH_UP') === 'true';
  }

  /** Runs a scan if none has finished today (Manila), in the daytime only. */
  async catchUpIfMissed(now: Date = new Date()): Promise<void> {
    const hour = manilaHour(now);
    if (hour < CATCH_UP_FROM_HOUR || hour >= CATCH_UP_UNTIL_HOUR) return;
    try {
      const last = await this.lastScan({ onlyCompleted: true });
      if (last && todayInManila(new Date(last.finishedAt)) >= todayInManila(now)) return;
      this.logger.log('No finished compliance scan yet today, so one is run now.');
      await this.runScan('catch-up');
    } catch (error) {
      this.logger.error(`The catch-up scan did not finish: ${reason(error)}`);
    }
  }

  /** In the morning, not at midnight: the reminders it sends are text messages. */
  @Cron(CronExpression.EVERY_DAY_AT_8AM, { timeZone: 'Asia/Manila' })
  async scheduledScan() {
    if (!this.runsByItself()) return;
    try {
      const summary = await this.runScan('nightly');
      this.logger.log(`Scheduled scan: ${JSON.stringify(summary)}`);
    } catch (error) {
      this.logger.error(`The scheduled scan did not finish: ${reason(error)}`);
    }
  }

  /** One scan at a time: asking again while one runs (a click during the daily run) gets that run's answer, so the same
   * record is never checked twice at once. */
  runScan(trigger: ScanTrigger = 'manual'): Promise<ScanSummary> {
    if (this.isPaused()) {
      return Promise.reject(new ConflictException('The daily check is switched off on this server, so nothing was scanned.'));
    }
    this.running ??= this.scanAndRecord(trigger).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async lastScan(options: { onlyCompleted?: boolean } = {}): Promise<ScanRecord | null> {
    let query = this.supabaseService.getClient().from('audit_logs').select('timestamp, after').eq('action', SCAN_ACTION);
    if (options.onlyCompleted) query = query.eq('after->>completed', 'true');
    const { data, error } = await query
      .order('timestamp', { ascending: false })
      .limit(1)
      .maybeSingle<{ timestamp: string; after: Omit<ScanRecord, 'finishedAt'> }>();
    if (error) throw error;
    if (!data) return null;
    const { trigger, completed, recordsProcessed, failed, skipped } = data.after;
    return { finishedAt: data.timestamp, trigger, completed, recordsProcessed, failed, skipped: skipped ?? [] };
  }

  private async scanAndRecord(trigger: ScanTrigger): Promise<ScanSummary> {
    let summary: ScanSummary;
    try {
      summary = await this.scan();
    } catch (error) {
      await this.recordScan(trigger, false, { recordsProcessed: 0, failed: 0, skipped: [], eventsEmitted: {} });
      throw error;
    }
    await this.recordScan(trigger, true, summary);
    return summary;
  }

  private recordScan(trigger: ScanTrigger, completed: boolean, { recordsProcessed, failed, skipped, eventsEmitted }: ScanSummary) {
    const newEvents = Object.values(eventsEmitted).reduce((total, count) => total + (count ?? 0), 0);
    return this.auditService.log({
      actorId: null,
      action: SCAN_ACTION,
      entityType: 'monitoring',
      after: { trigger, completed, recordsProcessed, failed, skipped, newEvents },
    });
  }

  private async scan(): Promise<ScanSummary> {
    // Always re-checks (bypasses the once-per-process cache), so a person added since the last scan gets a record today.
    const today = new Date();
    const day = todayInManila(today);
    await this.complianceRecordService.ensureCurrentCycleRecords(day, { force: true });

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

    const candidates = await readPages<ComplianceRecordRow>((from, to) => {
      let query = client
        .from('compliance_records')
        .select('id, employee_id, cycle_year, birthday_date, window_open_date, due_date, status, clinical_status')
        .in('cycle_year', examYears(day));
      if (exemptIds.length > 0) query = query.not('employee_id', 'in', `(${exemptIds.join(',')})`);
      return query.order('id').range(from, to).returns<ComplianceRecordRow[]>();
    });
    // The exam each person is on, not simply this calendar year's (compliance/current-exam.ts).
    const records = examsToCheck(candidates, day);

    const summary: ScanSummary = { recordsProcessed: 0, failed: 0, skipped: [], eventsEmitted: {} };
    const count = (subtype: EventSubtype) => (summary.eventsEmitted[subtype] = (summary.eventsEmitted[subtype] ?? 0) + 1);

    // Each person is checked on their own: one record that fails is counted and logged, and the scan goes on.
    for (const record of records) {
      try {
        const emitted = await this.eventClassifier.classify(record, today);
        summary.recordsProcessed += 1;
        emitted.forEach(count);
      } catch (error) {
        summary.failed += 1;
        this.logger.error(`Compliance scan: record ${record.id} could not be checked: ${reason(error)}`);
      }
    }

    // Exposure follow-ups and vaccine doses are watched for everyone who is active, administrators included (only the exam is
    // waived). A person who is not active is left out, the same as in the exam scan above.
    const checkOverdue = async <T extends { id: string; employee_id: string }>(
      what: string,
      list: () => Promise<T[]>,
      check: (item: T) => Promise<boolean>,
      subtype: EventSubtype,
    ) => {
      let items: T[];
      try {
        items = await list();
      } catch (error) {
        summary.skipped.push(what);
        this.logger.error(`Compliance scan: the ${what} could not be read: ${reason(error)}`);
        return;
      }
      for (const item of items.filter((candidate) => !inactiveIds.has(candidate.employee_id))) {
        try {
          if (await check(item)) count(subtype);
        } catch (error) {
          summary.failed += 1;
          this.logger.error(`Compliance scan: one of the ${what} (${item.id}) could not be checked: ${reason(error)}`);
        }
      }
    };

    await checkOverdue(
      'exposure follow-ups',
      () => this.pepLogsService.findOverdueFollowUps(),
      (log) => this.eventClassifier.classifyPepFollowUp(log),
      'PEP_FOLLOWUP_MISSED',
    );
    await checkOverdue(
      'vaccine doses',
      () => this.immunizationsService.findOverdueDoses(),
      (dose) => this.eventClassifier.classifyImmunizationOverdue(dose),
      'IMMUNIZATION_OVERDUE',
    );

    return summary;
  }
}
