import { manilaYear } from '../common/manila-date';

/** The part of one of a person's uploads that decides whether a rejection of it still needs sending again. */
export interface SendAgainRow {
  id: string;
  doc_type: string;
  review_status: string;
  uploaded_at: string;
  compliance_record_id: string | null;
}

/** Which exam an X-ray upload belongs to: the record it is linked to, or (not linked yet) the year it was sent, Manila time. */
function examOf(row: SendAgainRow): string {
  return row.compliance_record_id ?? `year:${manilaYear(new Date(row.uploaded_at))}`;
}

/**
 * The rejected uploads that still need the person to send the document again: at most one per category.
 * It follows the same rule as the Home screen's rows (`buildClearanceStatus`, `pickTiter`, `pickImmunizationUpload`),
 * so the two screens never disagree about whether something is still owed:
 *  - an upload waiting for review closes it (something was already sent again);
 *  - only the newest rejection in a category can be open, and only if it is also the newest upload (a newer approval ends it);
 *  - an approval in the same exam (X-ray) or an approval at all (the one-time Hep B titer) turns a later rejection into history;
 *  - an immunization certificate recurs, so an old approval does not hide a new rejection.
 * Every other rejected upload is history. A pure function (no database), like those.
 */
export function rejectionsToSendAgain(rows: SendAgainRow[]): Set<string> {
  const byCategory = new Map<string, SendAgainRow[]>();
  for (const row of rows) byCategory.set(row.doc_type, [...(byCategory.get(row.doc_type) ?? []), row]);

  const open = new Set<string>();
  for (const [category, group] of byCategory) {
    if (group.some((row) => row.review_status === 'PENDING')) continue;
    const newest = [...group].sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0];
    if (newest.review_status !== 'REJECTED') continue;

    const approved = group.filter((row) => row.review_status === 'APPROVED');
    if (category === 'HEPB_TITER' && approved.length > 0) continue;
    if (category === 'APE' && approved.some((row) => examOf(row) === examOf(newest))) continue;

    open.add(newest.id);
  }
  return open;
}
