import { BadRequestException } from '@nestjs/common';
import { assertExamDateNotInFuture, todayInManila } from './exam-date';

describe('todayInManila', () => {
  it('is already the next day in Manila from 4 p.m. UTC (midnight there)', () => {
    expect(todayInManila(new Date('2026-12-04T15:59:00Z'))).toBe('2026-12-04');
    expect(todayInManila(new Date('2026-12-04T16:00:00Z'))).toBe('2026-12-05');
  });
});

describe('assertExamDateNotInFuture', () => {
  const NOW = new Date('2026-12-05T10:00:00Z'); // 6 p.m. on 5 December in Manila

  it('accepts a past date and today', () => {
    expect(() => assertExamDateNotInFuture('2026-06-15', NOW)).not.toThrow();
    expect(() => assertExamDateNotInFuture('2026-12-05', NOW)).not.toThrow();
  });

  it('refuses tomorrow and a mistyped far-future year', () => {
    expect(() => assertExamDateNotInFuture('2026-12-06', NOW)).toThrow(BadRequestException);
    expect(() => assertExamDateNotInFuture('2062-06-15', NOW)).toThrow(/cannot be in the future/);
  });

  it('accepts today early in the Manila morning, when the server clock (UTC) still says yesterday', () => {
    const earlyMorning = new Date('2026-12-04T22:30:00Z'); // 6:30 a.m. on 5 December in Manila
    expect(() => assertExamDateNotInFuture('2026-12-05', earlyMorning)).not.toThrow();
    expect(() => assertExamDateNotInFuture('2026-12-06', earlyMorning)).toThrow(BadRequestException);
  });

  it('looks only at the day when a full timestamp is sent', () => {
    expect(() => assertExamDateNotInFuture('2026-12-05T23:00:00Z', NOW)).not.toThrow();
    expect(() => assertExamDateNotInFuture('2026-12-06T00:00:00Z', NOW)).toThrow(BadRequestException);
  });
});
