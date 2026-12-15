import { describe, expect, it } from 'vitest';

import type { SeatState } from './gap.ts';
import { chooseOfferSeats } from './offer.ts';
import { formatSeatId } from './seat-id.ts';

/** A section from pictures, one per row from row 1: `.` free, `x` taken, seat 1 first. */
function section(...rows: string[]): SeatState[] {
  return rows.flatMap((picture, r) =>
    [...picture].map((c, i) => ({ section: 'B', row: r + 1, number: i + 1, free: c === '.' })),
  );
}

const ids = (seats: SeatState[] | undefined) => seats?.map(formatSeatId);

describe('chooseOfferSeats', () => {
  it('takes the first run of seats next to each other, lowest row first', () => {
    const map = section('x.x.xxxxxx', 'xxx...xxxx', 'xx...xxxxx');
    expect(ids(chooseOfferSeats(map, 3))).toEqual(['B-2-4', 'B-2-5', 'B-2-6']);
  });

  it('takes the lowest seat numbers of a longer run', () => {
    const map = section('xx......xx');
    expect(ids(chooseOfferSeats(map, 2))).toEqual(['B-1-3', 'B-1-4']);
  });

  it('prefers a run in a later row over scattered seats in earlier rows', () => {
    const map = section('.x.x.xxxxx', 'xxxxxxxx..');
    expect(ids(chooseOfferSeats(map, 2))).toEqual(['B-2-9', 'B-2-10']);
  });

  it('never counts seats in two rows as next to each other', () => {
    const map = section('xxxxxxxxx.', '.xxxxxxxxx');
    expect(ids(chooseOfferSeats(map, 2))).toEqual(['B-1-10', 'B-2-1']);
  });

  it('falls back to any free seats, nearest rows and lowest numbers first', () => {
    const map = section('x.x.xxxxxx', 'xxxxxxxxxx', '.x.xxxxxxx');
    expect(ids(chooseOfferSeats(map, 3))).toEqual(['B-1-2', 'B-1-4', 'B-3-1']);
  });

  it('fits against every free seat in the section, and no more', () => {
    const map = section('x.x.xxxxxx', 'xxxxxxxxxx', '.x.xxxxxxx');
    expect(chooseOfferSeats(map, 4)).toHaveLength(4);
    expect(chooseOfferSeats(map, 5)).toBeUndefined();
    expect(chooseOfferSeats(section('xxxxxxxxxx'), 1)).toBeUndefined();
  });

  it('reads the seats in any order', () => {
    const map = section('xxxxxxx...', '...xxxxxxx').reverse();
    expect(ids(chooseOfferSeats(map, 3))).toEqual(['B-1-8', 'B-1-9', 'B-1-10']);
  });

  it('returns the seat objects it was given', () => {
    const map = section('xx.xxxxxxx').map((s) => ({ ...s, key: s.number * 100 }));
    expect(chooseOfferSeats(map, 1)?.[0]?.key).toBe(300);
  });
});
