import type { SeatState } from './gap.ts';

/**
 * ASSUMPTIONS 2.6: the seats a waitlist offer of `count` seats gets in one section, given the
 * state of every seat in that section. Undefined when the entry does not fit: the whole section
 * has fewer than `count` free seats.
 *
 * The first run of `count` free seats next to each other in one row, rows from 1 and lowest seat
 * numbers first; if no row has one, the first `count` free seats in that same order.
 */
export function chooseOfferSeats<T extends SeatState>(
  section: readonly T[],
  count: number,
): T[] | undefined {
  const free = section
    .filter((seat) => seat.free)
    .sort((a, b) => a.row - b.row || a.number - b.number);
  if (count < 1 || free.length < count) return undefined;

  for (let start = 0; start + count <= free.length; start++) {
    const block = free.slice(start, start + count);
    const first = block[0] as T;
    const last = block[count - 1] as T;
    if (first.row === last.row && last.number - first.number === count - 1) return block;
  }
  return free.slice(0, count);
}
