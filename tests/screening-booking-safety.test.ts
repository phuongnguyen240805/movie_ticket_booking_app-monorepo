import { describe, expect, it } from 'vitest';
import { findSeatGroup, suggestAlternativeSeats } from '../apps/mobile/src/presentation/screeningAssistant';

describe('seat revalidation helpers', () => {
  it('suggests a different contiguous seat group and never repeats the unavailable selection', () => {
    const selected = ['B3', 'B4'];
    const alternative = suggestAlternativeSeats(['B3'], selected, 2, 'middle');
    expect(alternative).not.toBeNull();
    expect(alternative).toHaveLength(2);
    expect(alternative?.some(seat => selected.includes(seat))).toBe(false);
  });

  it('returns no alternative when the seating layout has no available group', () => {
    const occupied = Array.from('ABCDEFGHIJ').flatMap(row => Array.from({ length: 9 }, (_, index) => `${row}${index + 1}`));
    expect(suggestAlternativeSeats(occupied, ['A1'], 2, 'any')).toBeNull();
    expect(findSeatGroup(occupied, 1, 'any')).toBeNull();
  });
});
