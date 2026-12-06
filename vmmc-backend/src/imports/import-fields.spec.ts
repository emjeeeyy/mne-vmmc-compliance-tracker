import { ANA, context, HR, TODAY } from './import-test-helpers';
import { RowChecker } from './import-fields';
import { ImportProblem } from './types';

/** One row with one value in `column`, checked on its own, so each rule is tested without the rest of a kind's columns. */
function check(column: string, value: string) {
  const sink: ImportProblem[] = [];
  const checker = new RowChecker({ line: 7, cells: { [column]: value } }, context(), sink);
  return { checker, sink };
}

describe('RowChecker.day', () => {
  const day = (value: string, options: Parameters<RowChecker['day']>[1] = { required: true, person: ANA }) => {
    const { checker, sink } = check('d', value);
    return { value: checker.day('d', options), errors: sink.map((e) => e.message) };
  };

  it('accepts a real past day written year-month-day', () => {
    expect(day('2026-03-15')).toEqual({ value: '2026-03-15', errors: [] });
  });

  it('refuses anything around the date, or in another order, rather than guessing what it meant', () => {
    for (const bad of ['x2026-03-15', '2026-03-15x', '2026-03-155', '12026-03-15', '2026-3-15', '15/03/2026', '03/04/2026', '2026/03/15']) {
      expect(day(bad).value).toBeNull();
      expect(day(bad).errors[0]).toContain('is not a date written as year-month-day');
    }
  });

  it('refuses a day that is not on the calendar (30 February, 31 April, month 13, day 00)', () => {
    for (const bad of ['2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-05-00']) {
      expect(day(bad).errors[0]).toContain('is not a real date');
    }
    expect(day('2024-02-29').value).toBe('2024-02-29');
    expect(day('2026-02-29').errors[0]).toContain('is not a real date');
  });

  it('draws the line at 1950: 1 January 1950 is fine, 31 December 1949 is not', () => {
    const early = { required: true, person: null };
    expect(day('1950-01-01', early).value).toBe('1950-01-01');
    expect(day('1949-12-31', early).errors[0]).toContain('is before 1950');
  });

  it('accepts today and refuses tomorrow', () => {
    expect(day(TODAY).value).toBe(TODAY);
    expect(day('2026-12-07').errors[0]).toContain(`has not happened yet (today is ${TODAY})`);
  });

  it('lets a due date or follow-up date be in the future when the column says so', () => {
    expect(day('2027-03-15', { required: false, notFuture: false, person: ANA }).value).toBe('2027-03-15');
  });

  it('refuses a day before the person was born, and accepts their birth date itself', () => {
    expect(day('1990-05-09').errors[0]).toContain('before Ana Reyes was born (1990-05-10)');
    expect(day('1990-05-10').value).toBe('1990-05-10');
  });

  it('refuses a day before the column it must follow, and accepts the same day', () => {
    const after = { required: false, notFuture: false, person: ANA, notBefore: { column: 'date_given', value: '2026-03-15' } };
    expect(day('2026-03-14', after).errors[0]).toContain('is before the date_given (2026-03-15)');
    expect(day('2026-03-15', after).value).toBe('2026-03-15');
  });

  it('says an empty required day is empty, and returns undefined for an empty optional one', () => {
    expect(day('', { required: true, person: ANA })).toEqual({ value: null, errors: ['The d is empty.'] });
    expect(day('', { required: false, person: ANA })).toEqual({ value: undefined, errors: [] });
  });

  it('puts the line and column on the problem, so the window can say where it is', () => {
    const { checker, sink } = check('date_given', 'nonsense');
    checker.day('date_given', { required: true });
    expect(sink).toEqual([{ line: 7, column: 'date_given', message: expect.stringContaining('nonsense') }]);
  });
});

describe('RowChecker.text', () => {
  const text = (value: string, options = { required: true, max: 20 }) => {
    const { checker, sink } = check('t', value);
    return { value: checker.text('t', options), errors: sink.map((e) => e.message) };
  };

  it('turns line breaks, tabs and runs of spaces into one space, and trims', () => {
    expect(text('  needle\nstick\r\n  injury\t(left   hand)  ', { required: true, max: 100 }).value).toBe('needle stick injury (left hand)');
  });

  it('refuses a control character that is not a line break or tab, even inside a long value', () => {
    expect(text('abc\u0000def').errors[0]).toContain('not text');
    expect(text('abc\u0007def').errors[0]).toContain('not text');
    expect(text('abc\u007fdef').errors[0]).toContain('not text');
  });

  it('allows exactly the limit and refuses one more, saying how long it is', () => {
    expect(text('a'.repeat(20)).value).toBe('a'.repeat(20));
    expect(text('a'.repeat(21)).errors[0]).toBe('This is 21 characters long. The most allowed is 20.');
  });

  it('measures the length after the spaces are collapsed', () => {
    expect(text(`${'a'.repeat(10)}${' '.repeat(30)}${'b'.repeat(9)}`).value).toBe(`${'a'.repeat(10)} ${'b'.repeat(9)}`);
  });

  it('needs a value only when it is required', () => {
    expect(text('', { required: true, max: 5 })).toEqual({ value: null, errors: ['The t is empty.'] });
    expect(text('', { required: false, max: 5 })).toEqual({ value: undefined, errors: [] });
  });
});

describe('RowChecker.whole', () => {
  const whole = (value: string) => {
    const { checker, sink } = check('n', value);
    return { value: checker.whole('n', { min: 1, max: 20 }), errors: sink.map((e) => e.message) };
  };

  it('accepts 1 and 20, and refuses 0 and 21', () => {
    expect(whole('1').value).toBe(1);
    expect(whole('20').value).toBe(20);
    expect(whole('0').errors[0]).toBe('"0" is not a whole number from 1 to 20.');
    expect(whole('21').errors[0]).toBe('"21" is not a whole number from 1 to 20.');
  });

  it('refuses text, decimals, signs and long digit strings', () => {
    for (const bad of ['two', '1.5', '+3', '-3', '1e1', '3 ', '00005']) expect(whole(bad).value).toBeNull();
  });

  it('says an empty one is empty', () => {
    expect(whole('')).toEqual({ value: null, errors: ['The n is empty.'] });
  });
});

describe('RowChecker.choice', () => {
  const choice = (value: string) => {
    const { checker, sink } = check('c', value);
    return { value: checker.choice('c', ['PENDING', 'IN_PROGRESS'] as const), errors: sink.map((e) => e.message) };
  };

  it('forgives case, spaces and hyphens, and nothing else', () => {
    expect(choice('pending').value).toBe('PENDING');
    expect(choice('in progress').value).toBe('IN_PROGRESS');
    expect(choice('In-Progress').value).toBe('IN_PROGRESS');
    expect(choice('inprogress').value).toBeNull();
    expect(choice('done').errors[0]).toBe('"done" is not one of: PENDING, IN_PROGRESS.');
  });

  it('lists the choices when it is empty', () => {
    expect(choice('').errors[0]).toBe('The c is empty. Use one of: PENDING, IN_PROGRESS.');
  });
});

describe('RowChecker.yesNo', () => {
  const yesNo = (value: string) => {
    const { checker, sink } = check('y', value);
    return { value: checker.yesNo('y'), errors: sink.map((e) => e.message) };
  };

  it('reads yes, y and true as yes, and no, n and false as no, in any case', () => {
    for (const v of ['yes', 'Y', 'TRUE']) expect(yesNo(v).value).toBe(true);
    for (const v of ['no', 'N', 'False']) expect(yesNo(v).value).toBe(false);
  });

  it('refuses anything else, quoting what was written', () => {
    expect(yesNo('maybe').errors[0]).toBe('"maybe" is not yes or no.');
    expect(yesNo('1').value).toBeNull();
    expect(yesNo('').errors[0]).toBe('The y is empty. Write yes or no.');
  });
});

describe('RowChecker.person', () => {
  const person = (value: string, allowAdmin: boolean) => {
    const { checker, sink } = check('employee_id', value);
    return { value: checker.person({ allowAdmin }), errors: sink.map((e) => e.message) };
  };

  it('finds a person whatever the case and spacing of the ID', () => {
    expect(person('vmmc-26-0001', false).value?.id).toBe('emp-ana');
    expect(person(' VMMC-26-0001 ', false).value?.id).toBe('emp-ana');
  });

  it('says an empty ID is empty, an unknown one is unknown, and an inactive person is not active', () => {
    expect(person('', true).errors[0]).toBe('The employee ID is empty.');
    expect(person('VMMC-99-9999', true).errors[0]).toContain('No employee has the ID "VMMC-99-9999"');
    expect(person('VMMC-26-0003', true).errors[0]).toContain('is not an active employee');
  });

  it(`takes an administrator (${HR.employeeId}) only where the kind allows it`, () => {
    expect(person(HR.employeeId, true).value?.id).toBe('emp-hr');
    expect(person(HR.employeeId, false).errors[0]).toContain('is an administrator');
  });
});
