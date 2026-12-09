import { rejectionsToSendAgain, type SendAgainRow } from './send-again';

let n = 0;
/** One upload. `at` is the upload time; ids are made up so a test can name the one it expects. */
function doc(docType: string, review: 'PENDING' | 'APPROVED' | 'REJECTED', at: string, extra: Partial<SendAgainRow> = {}): SendAgainRow {
  n += 1;
  return { id: `d${n}-${docType}-${review}`, doc_type: docType, review_status: review, uploaded_at: at, compliance_record_id: null, ...extra };
}

/** The ids that come back, sorted so a test does not depend on order. */
const open = (rows: SendAgainRow[]) => [...rejectionsToSendAgain(rows)].sort();
const ids = (...rows: SendAgainRow[]) => rows.map((r) => r.id).sort();

describe('rejectionsToSendAgain', () => {
  it('has nothing to send again when nothing was rejected', () => {
    expect(open([])).toEqual([]);
    expect(open([doc('APE', 'PENDING', '2026-03-01T01:00:00Z'), doc('HEPB_TITER', 'APPROVED', '2026-03-02T01:00:00Z')])).toEqual([]);
  });

  it('a lone rejection is still open', () => {
    const rejected = doc('HEPB_TITER', 'REJECTED', '2026-03-01T01:00:00Z');
    expect(open([rejected])).toEqual(ids(rejected));
  });

  it('only the newest of several rejections in a category is open; the older ones are history', () => {
    const older = doc('HEPB_TITER', 'REJECTED', '2026-03-01T01:00:00Z');
    const newer = doc('HEPB_TITER', 'REJECTED', '2026-04-01T01:00:00Z');
    expect(open([older, newer])).toEqual(ids(newer));
    // the order the rows arrive in does not matter
    expect(open([newer, older])).toEqual(ids(newer));
  });

  it('a rejection followed by a newer upload that is waiting is history: something was already sent again', () => {
    const rejected = doc('HEPB_TITER', 'REJECTED', '2026-03-01T01:00:00Z');
    const resent = doc('HEPB_TITER', 'PENDING', '2026-03-05T01:00:00Z');
    expect(open([rejected, resent])).toEqual([]);
  });

  it('a waiting upload anywhere in the category closes the rejection, even an older waiting one (same as the Home screen)', () => {
    const waiting = doc('IMMUNIZATION', 'PENDING', '2026-03-01T01:00:00Z');
    const rejected = doc('IMMUNIZATION', 'REJECTED', '2026-03-05T01:00:00Z');
    expect(open([waiting, rejected])).toEqual([]);
  });

  it('a rejection followed by an approved upload is history', () => {
    const rejected = doc('IMMUNIZATION', 'REJECTED', '2026-03-01T01:00:00Z');
    const approved = doc('IMMUNIZATION', 'APPROVED', '2026-03-05T01:00:00Z');
    expect(open([rejected, approved])).toEqual([]);
  });

  it('categories are judged separately', () => {
    const titerRejected = doc('HEPB_TITER', 'REJECTED', '2026-03-01T01:00:00Z');
    const apeApproved = doc('APE', 'APPROVED', '2026-03-05T01:00:00Z');
    const certWaiting = doc('IMMUNIZATION', 'PENDING', '2026-03-06T01:00:00Z');
    expect(open([titerRejected, apeApproved, certWaiting])).toEqual(ids(titerRejected));
  });

  it('two categories can each have an open rejection', () => {
    const titer = doc('HEPB_TITER', 'REJECTED', '2026-03-01T01:00:00Z');
    const cert = doc('IMMUNIZATION', 'REJECTED', '2026-03-02T01:00:00Z');
    expect(open([titer, cert])).toEqual(ids(titer, cert));
  });

  describe('Hep B titer: an approved one ends the matter for good', () => {
    it('a rejected duplicate sent after an approval is not something to send again', () => {
      const approved = doc('HEPB_TITER', 'APPROVED', '2026-03-01T01:00:00Z');
      const duplicate = doc('HEPB_TITER', 'REJECTED', '2026-04-01T01:00:00Z');
      expect(open([approved, duplicate])).toEqual([]);
    });
  });

  describe('immunization certificate: it recurs, so an old approval does not close a new rejection', () => {
    it('a rejection after an older approved certificate is open', () => {
      const approved = doc('IMMUNIZATION', 'APPROVED', '2025-03-01T01:00:00Z');
      const rejected = doc('IMMUNIZATION', 'REJECTED', '2026-03-01T01:00:00Z');
      expect(open([approved, rejected])).toEqual(ids(rejected));
    });
  });

  describe('APE: judged inside the exam the upload belongs to', () => {
    it('a rejection after an approval in the same exam (same record) is history: the person is cleared', () => {
      const approved = doc('APE', 'APPROVED', '2026-03-01T01:00:00Z', { compliance_record_id: 'rec-2026' });
      const duplicate = doc('APE', 'REJECTED', '2026-04-01T01:00:00Z', { compliance_record_id: 'rec-2026' });
      expect(open([approved, duplicate])).toEqual([]);
    });

    it('a rejection in a new exam is open even though the last exam was approved', () => {
      const approved = doc('APE', 'APPROVED', '2025-03-01T01:00:00Z', { compliance_record_id: 'rec-2025' });
      const rejected = doc('APE', 'REJECTED', '2026-03-01T01:00:00Z', { compliance_record_id: 'rec-2026' });
      expect(open([approved, rejected])).toEqual(ids(rejected));
    });

    it('uploads not linked to an exam yet are grouped by the year (Manila) they were sent', () => {
      const approved = doc('APE', 'APPROVED', '2026-03-01T01:00:00Z');
      const sameYear = doc('APE', 'REJECTED', '2026-05-01T01:00:00Z');
      expect(open([approved, sameYear])).toEqual([]);

      const lastYear = doc('APE', 'APPROVED', '2025-03-01T01:00:00Z');
      const newYear = doc('APE', 'REJECTED', '2026-05-01T01:00:00Z');
      expect(open([lastYear, newYear])).toEqual(ids(newYear));
    });

    it('a late-evening upload on 31 December in Manila counts as the next year (UTC would say the old one)', () => {
      // 2026-12-31 17:00 UTC is 2027-01-01 01:00 in Manila.
      const lastYear = doc('APE', 'APPROVED', '2026-06-01T01:00:00Z');
      const newYearInManila = doc('APE', 'REJECTED', '2026-12-31T17:00:00Z');
      expect(open([lastYear, newYearInManila])).toEqual(ids(newYearInManila));
    });

    it('an approval linked to another exam does not close this exam\'s rejection', () => {
      const approvedElsewhere = doc('APE', 'APPROVED', '2026-02-01T01:00:00Z', { compliance_record_id: 'rec-other' });
      const rejected = doc('APE', 'REJECTED', '2026-03-01T01:00:00Z', { compliance_record_id: 'rec-2026' });
      expect(open([approvedElsewhere, rejected])).toEqual(ids(rejected));
    });

    it('a waiting upload still closes the rejection', () => {
      const rejected = doc('APE', 'REJECTED', '2026-03-01T01:00:00Z', { compliance_record_id: 'rec-2026' });
      const resent = doc('APE', 'PENDING', '2026-03-03T01:00:00Z', { compliance_record_id: 'rec-2026' });
      expect(open([rejected, resent])).toEqual([]);
    });
  });
});
