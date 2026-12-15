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
    expect(checkGaps(map, seats('C-1-1', 'C-2-3'))).toMatchObject({
      ok: false,
      isolated: ['C-2-2', 'C-2-4'],
    });
    expect(checkGaps(map, seats('C-1-1', 'C-2-2'))).toEqual({ ok: true });
  });

  describe('alternatives', () => {
    it('are at most 3, the same size, closest row first, then closest seat', () => {
      const map = [
        row('B', 3, '..........'),
        row('B', 4, 'x...xxxxxx'),
        row('B', 5, '..........'),
        ...[1, 2].map((r) => takenRow('B', r)),
      ].flat();
      const check = checkGaps(map, seats('B-4-3'));
      expect(check).toMatchObject({ alternatives: [['B-4-2'], ['B-4-4'], ['B-3-3']] });
    });

    it('are blocks next to each other in one row that pass the rule themselves', () => {
      // Row 4: taking 4 and 5 leaves 3 alone. Row 6: of a run of 4, only the two ends pass.
      const map = [row('D', 4, 'xx.....xxx'), row('D', 6, 'xxxxxx....')].flat();
      const check = checkGaps(map, seats('D-4-4', 'D-4-5'));
      expect(check).toEqual({
        ok: false,
        isolated: ['D-4-3'],
        alternatives: [
          ['D-4-3', 'D-4-4'],
          ['D-4-6', 'D-4-7'],
          ['D-6-7', 'D-6-8'],
        ],
      });
    });

    it('stay in the section of the selection', () => {
      const map = [row('A', 4, '..........'), row('B', 4, 'x...xxxxxx')].flat();
      expect(checkGaps(map, seats('B-4-3'))).toMatchObject({
        alternatives: [['B-4-2'], ['B-4-4']],
      });
    });

    it('are empty when nothing in the section passes', () => {
      expect(checkGaps(row('E', 1, 'x...xxxxxx'), seats('E-1-2', 'E-1-3'))).toEqual({
        ok: false,
        isolated: ['E-1-4'],
        alternatives: [],
      });
    });
  });
});
