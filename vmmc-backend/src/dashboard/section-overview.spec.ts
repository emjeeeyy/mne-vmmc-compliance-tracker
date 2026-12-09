import { buildSectionOverview, SECTION_ACTION_LIMIT, type SectionSource } from './section-overview';

const person = (o: Partial<SectionSource> & { employeeId: string }): SectionSource => ({
  fullName: o.employeeId,
  jobTitle: 'Nurse',
  status: 'PENDING',
  clinicalStatus: 'PENDING',
  dueDate: '2027-03-31',
  bucket: 'DUE_SOON',
  ...o,
});

const cleared = (employeeId: string) => person({ employeeId, status: 'COMPLIANT', clinicalStatus: 'COMPLIANT', bucket: 'UP_TO_DATE' });
const overdue = (employeeId: string, dueDate: string, fullName = employeeId) =>
  person({ employeeId, fullName, status: 'OVERDUE', dueDate, bucket: 'OVERDUE' });
const critical = (employeeId: string, dueDate = '2027-03-31') =>
  person({ employeeId, status: 'COMPLIANT', clinicalStatus: 'CRITICAL', dueDate, bucket: 'OVERDUE' });

describe('buildSectionOverview - what a unit head sees about their own section', () => {
  it('counts the three words from the word each row already carries, and everyone', () => {
    const section = buildSectionOverview([cleared('a'), cleared('b'), person({ employeeId: 'c' }), overdue('d', '2026-11-01'), overdue('e', '2026-10-01'), critical('f')]);
    expect(section.total).toBe(6);
    expect(section.counts).toEqual({ upToDate: 2, dueSoon: 1, overdue: 3 });
  });

  it('an empty section is all zero with nobody to act on', () => {
    expect(buildSectionOverview([])).toEqual({ total: 0, counts: { upToDate: 0, dueSoon: 0, overdue: 0 }, needsAction: [] });
  });

  it('lists only the overdue people, a Critical case counting as overdue', () => {
    const section = buildSectionOverview([cleared('a'), person({ employeeId: 'b' }), overdue('c', '2026-11-01'), critical('d')]);
    expect(section.needsAction.map((p) => p.employeeId).sort()).toEqual(['c', 'd']);
  });

  it('puts Critical first, then the longest overdue, then by name', () => {
    const section = buildSectionOverview([
      overdue('x1', '2026-11-20', 'Zed'),
      overdue('x2', '2026-09-05', 'Mia'),
      critical('x3', '2027-02-28'),
      overdue('x4', '2026-09-05', 'Abe'),
    ]);
    expect(section.needsAction.map((p) => p.employeeId)).toEqual(['x3', 'x4', 'x2', 'x1']);
  });

  it('says Critical for a Critical case even when the paperwork came in on time, and Overdue for the rest', () => {
    const section = buildSectionOverview([critical('a', '2027-02-28'), overdue('b', '2026-11-01')]);
    expect(section.needsAction).toEqual([
      { employeeId: 'a', fullName: 'a', jobTitle: 'Nurse', status: 'CRITICAL', dueDate: '2027-02-28' },
      { employeeId: 'b', fullName: 'b', jobTitle: 'Nurse', status: 'OVERDUE', dueDate: '2026-11-01' },
    ]);
  });

  it('sends nothing about a person beyond what the list shows', () => {
    const [first] = buildSectionOverview([{ ...overdue('a', '2026-11-01'), email: 'a@example.test', phone: '+639170000000' } as SectionSource]).needsAction;
    expect(Object.keys(first).sort()).toEqual(['dueDate', 'employeeId', 'fullName', 'jobTitle', 'status']);
  });

  it('stops the list at the limit but still counts everyone overdue', () => {
    const many = Array.from({ length: SECTION_ACTION_LIMIT + 2 }, (_, i) => overdue(`p${String(i).padStart(2, '0')}`, '2026-11-01'));
    const section = buildSectionOverview(many);
    expect(SECTION_ACTION_LIMIT).toBe(10); // the same length as the administrator's follow-up list
    expect(section.needsAction).toHaveLength(SECTION_ACTION_LIMIT);
    expect(section.counts.overdue).toBe(SECTION_ACTION_LIMIT + 2);
  });

  it('does not change the list it was given', () => {
    // Not in the order it would be sorted into, so an in-place sort would show.
    const given = [overdue('x1', '2026-11-20'), overdue('x2', '2026-09-05'), critical('x3')];
    const before = given.map((p) => p.employeeId);
    buildSectionOverview(given);
    expect(given.map((p) => p.employeeId)).toEqual(before);
  });
});
