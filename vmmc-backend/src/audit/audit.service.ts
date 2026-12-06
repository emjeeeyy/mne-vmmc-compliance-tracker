import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';

export interface AuditLogParams {
  actorId: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  location?: string | null;
  before?: unknown;
  after?: unknown;
}

/** Pauses before the 2nd and 3rd attempt at a failed audit write. Short on purpose: the request is still waiting on it. */
const RETRY_DELAYS_MS = [250, 750];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Writes to the append-only `audit_logs` table — nothing here ever updates or deletes a row. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly supabaseService: SupabaseService) {}

  /**
   * Never throws into the request. A failed write used to be logged once and forgotten, so a blip in the database lost the
   * record of who did what (found in the 3 Dec 2026 review). It is now tried up to three times, and if every try fails the
   * entry's identifying details go to the server log so it can be reconstructed.
   *
   * The row's id is made here, once, and sent with every attempt. If a try reached the database but its answer was lost, the
   * next try collides on the primary key (23505), which means "already written", so a retry can never put the same event in
   * the log twice.
   */
  async log(params: AuditLogParams) {
    const row = {
      id: randomUUID(),
      actor_id: params.actorId,
      action: params.action,
      entity_type: params.entityType ?? null,
      entity_id: params.entityId ?? null,
      ip_address: params.ipAddress ?? null,
      user_agent: params.userAgent ?? null,
      location: params.location ?? null,
      before: params.before ?? null,
      after: params.after ?? null,
    };

    let lastFailure = '';
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1]);
      try {
        const { error } = await this.supabaseService.getClient().from('audit_logs').insert(row);
        if (!error || error.code === '23505') return;
        lastFailure = error.message;
      } catch (error) {
        lastFailure = error instanceof Error ? (error.stack ?? error.message) : String(error);
      }
    }

    // The before/after values are left out of this line on purpose: they can hold personal or health details.
    const identity = JSON.stringify({
      id: row.id,
      actorId: row.actor_id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      ipAddress: row.ip_address,
    });
    this.logger.error(
      `Failed to write audit log (${params.action}) after ${RETRY_DELAYS_MS.length + 1} attempts: ${lastFailure}. Entry: ${identity}`,
    );
  }
}
