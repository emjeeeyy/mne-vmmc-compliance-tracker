-- A record gets each "one-shot" event at most once. Until now that rule lived only in the classifier, as "read the
-- record's events, then insert", which two runners can pass at the same instant: on 27 Nov 2026 at midnight Manila,
-- the hosted backend and a backend on a developer's PC (same database) both scanned, and two staff members each got a
-- duplicate FIRST_REMINDER / THREE_MONTH_HR_NOTICE with its own email, text, in-app notice and escalation.
--
-- With this index the second insert is rejected by the database (unique violation 23505), and the classifier skips it
-- without dispatching anything. The repeating subtypes are left out on purpose: WEEKLY_REMINDER, MANUAL_REMINDER
-- (several per record by design) and CLINICAL_ALERT (one per positive document, de-duplicated by payload.sourceId).
--
-- The index starts at 28 Nov 2026 so the two existing duplicate pairs (27 Nov, 16:00 UTC) stay as they are: the
-- `events` table is append-only and those rows are history, not something to delete to make an index fit.
create unique index if not exists events_one_shot_per_record_idx
  on events (compliance_record_id, event_subtype)
  where event_subtype in ('FIRST_REMINDER', 'BIRTHDAY_DUE', 'SLA_BREACH', 'THREE_MONTH_HR_NOTICE', 'CLEARANCE_RECORDED')
    and detected_at >= '2026-11-28T00:00:00Z';
