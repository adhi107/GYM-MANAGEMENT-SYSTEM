import {describe,expect,it} from 'vitest';
import {dateText,minutes,money} from './ui';

describe('business value formatting',() => {
  it('formats integer minor units with fractional amounts',() => {
    expect(money(50001,'INR')).toContain('500.01');
  });
  it('keeps timezone-independent date-only expiry labels',() => {
    expect(dateText('2026-12-22','Pacific/Honolulu')).toBe('22 Dec');
  });
  it('displays only completed minutes',() => {
    expect(minutes(3690)).toBe('1h 1m');
  });
});

