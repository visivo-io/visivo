import { relativeTime } from './relativeTime';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const ago = ms => new Date(NOW - ms).toISOString();

describe('relativeTime', () => {
  it.each([
    [10 * 1000, 'Just now'],
    [5 * 60 * 1000, '5 min ago'],
    [3 * 60 * 60 * 1000, '3 h ago'],
    [30 * 60 * 60 * 1000, 'Yesterday'],
    [4 * 24 * 60 * 60 * 1000, '4 days ago'],
  ])('%i ms ago reads as %s', (elapsed, text) => {
    expect(relativeTime(ago(elapsed), NOW)).toBe(text);
  });

  it('gives the date for anything older than a week', () => {
    expect(relativeTime(ago(30 * 24 * 60 * 60 * 1000), NOW)).toMatch(/Nov/);
  });

  it('is empty for something that is not a time', () => {
    expect(relativeTime(undefined, NOW)).toBe('');
  });
});
