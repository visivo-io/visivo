import { turnTime } from './turnTime';

describe('turnTime', () => {
  const now = new Date(2026, 11, 14, 9, 0);

  it('gives the date and time of a turn this year', () => {
    const text = turnTime(new Date(2026, 11, 14, 15, 20).toISOString(), now);
    expect(text).toContain('Dec');
    expect(text).toContain('14');
    expect(text).toMatch(/3:20/);
    expect(text).not.toContain('2026');
  });

  it('adds the year to a turn from another year', () => {
    expect(turnTime(new Date(2025, 0, 2, 8, 5).toISOString(), now)).toContain('2025');
  });

  it('gives nothing for a missing or bad time', () => {
    expect(turnTime(undefined, now)).toBe('');
    expect(turnTime('not a date', now)).toBe('');
  });
});
