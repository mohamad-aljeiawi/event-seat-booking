import { describe, expect, it } from 'vitest';

import { checkGaps, type SeatState } from './gap.ts';
import { parseSeatId, type SeatPosition } from './seat-id.ts';

/** One row from a picture: `.` free, `x` taken, seat 1 first. `row('B', 4, 'x...xxxxxx')`. */
function row(section: string, rowNo: number, picture: string): SeatState[] {
  return [...picture].map((c, i) => ({ section, row: rowNo, number: i + 1, free: c === '.' }));
}

function seats(...ids: string[]): SeatPosition[] {
  return ids.map((id) => {
    const seat = parseSeatId(id);
    if (seat === undefined) throw new Error(`bad seat id ${id}`);
    return seat;
  });
}

const takenRow = (section: string, rowNo: number) => row(section, rowNo, 'xxxxxxxxxx');

describe('checkGaps', () => {
  describe('a free run of exactly 2 (the exception)', () => {
    const map = row('B', 4, 'x..xxxxxxx');

    it('allows taking either seat of the pair', () => {
      expect(checkGaps(map, seats('B-4-2'))).toEqual({ ok: true });
      expect(checkGaps(map, seats('B-4-3'))).toEqual({ ok: true });
    });

    it('allows taking both', () => {
      expect(checkGaps(map, seats('B-4-2', 'B-4-3'))).toEqual({ ok: true });
    });

    it('allows a pair at the end of the row', () => {
      expect(checkGaps(row('B', 4, 'xxxxxxxx..'), seats('B-4-10'))).toEqual({ ok: true });
    });
  });

  describe('the middle of a free run of 3', () => {
    // Seats 2, 3 and 4 are free between taken seats; every other row of B is taken.
    const map = [row('B', 4, 'x...xxxxxx'), ...[1, 2, 3, 5].map((r) => takenRow('B', r))].flat();

    it('rejects seat 3 and suggests 2 or 4', () => {
      expect(checkGaps(map, seats('B-4-3'))).toEqual({
        ok: false,
        isolated: ['B-4-2', 'B-4-4'],
        alternatives: [['B-4-2'], ['B-4-4']],
      });
    });

    it('allows either end of the run, leaving a pair', () => {
      expect(checkGaps(map, seats('B-4-2'))).toEqual({ ok: true });
      expect(checkGaps(map, seats('B-4-4'))).toEqual({ ok: true });
    });

    it('allows the whole run', () => {
      expect(checkGaps(map, seats('B-4-2', 'B-4-3', 'B-4-4'))).toEqual({ ok: true });
    });
  });

  describe('a seat that is already isolated', () => {
    // Seat 1 is alone already: seat 2 is taken.
    const map = row('B', 4, '.x......xx');

    it('does not block a selection that creates no new one', () => {
      expect(checkGaps(map, seats('B-4-3', 'B-4-4'))).toEqual({ ok: true });
    });

    it('may itself be taken', () => {
      expect(checkGaps(map, seats('B-4-1'))).toEqual({ ok: true });
    });

    it('does not excuse a new one elsewhere in the row', () => {
      const check = checkGaps(map, seats('B-4-4'));
      expect(check).toMatchObject({ ok: false, isolated: ['B-4-3'] });
    });
  });

  it('counts the end of a row as taken', () => {
    expect(checkGaps(row('B', 4, '....xxxxxx'), seats('B-4-2'))).toMatchObject({
      ok: false,
      isolated: ['B-4-1'],
    });
  });

  it('checks every row the selection touches', () => {
    const map = [row('C', 1, '..........'), row('C', 2, 'x...xxxxxx')].flat();
    expect(checkGaps(map, seats('C-1-1', 'C-2-3'))).toEqual({
      ok: false,
      isolated: ['C-2-2', 'C-2-4'],
      alternatives: [['C-2-2'], ['C-2-4']],
    });
    expect(checkGaps(map, seats('C-1-1', 'C-2-2'))).toEqual({ ok: true });
  });

  describe('alternatives', () => {
    it('come from the row of the isolation only, closest seat first, at most 3', () => {
      // Rows 3 and 5 are all free, but the isolation is in row 4: no alternative there.
      const map = [
        row('B', 3, '..........'),
        row('B', 4, 'x...x.....'),
        row('B', 5, '..........'),
      ].flat();
      expect(checkGaps(map, seats('B-4-3'))).toEqual({
        ok: false,
        isolated: ['B-4-2', 'B-4-4'],
        alternatives: [['B-4-2'], ['B-4-4'], ['B-4-6']],
      });
    });

    it('are blocks next to each other, as many as the selection takes in the row', () => {
      // Taking 4 and 5 leaves 3 alone. Of the blocks of 2, [5, 6] would leave 7 alone.
      const map = row('D', 4, 'xx.....xxx');
      expect(checkGaps(map, seats('D-4-4', 'D-4-5'))).toEqual({
        ok: false,
        isolated: ['D-4-3'],
        alternatives: [
          ['D-4-3', 'D-4-4'],
          ['D-4-6', 'D-4-7'],
        ],
      });
    });

    it('are given for each row that breaks the rule, in row order', () => {
      const map = [
        row('B', 4, 'x...xxxxxx'),
        row('A', 2, '.....xxxxx'),
        row('A', 7, '..........'),
      ].flat();
      // Row A-2 gets blocks of 2, row B-4 blocks of 1; row A-7 breaks nothing.
      expect(checkGaps(map, seats('B-4-3', 'A-7-1', 'A-2-2', 'A-2-3'))).toEqual({
        ok: false,
        isolated: ['A-2-1', 'B-4-2', 'B-4-4'],
        alternatives: [['A-2-1', 'A-2-2'], ['A-2-4', 'A-2-5'], ['B-4-2'], ['B-4-4']],
      });
    });

    it('are empty for a row where nothing passes', () => {
      expect(checkGaps(row('E', 1, 'x...xxxxxx'), seats('E-1-2', 'E-1-3'))).toEqual({
        ok: false,
        isolated: ['E-1-4'],
        alternatives: [],
      });
    });
  });
});
