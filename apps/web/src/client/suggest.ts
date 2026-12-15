import { checkGaps, formatSeatId, parseSeatId, type SeatState } from '@app/booking';
import type { Seat } from '@app/contracts';

/** What the page offers after SEAT_UNAVAILABLE (ASSUMPTIONS 1.2). */
export type Suggestion =
  | { kind: 'seats'; seatIds: string[] }
  | { kind: 'waitlist'; section: string; count: number }
  | { kind: 'none' };

/**
 * With enough free seats in the section, the block of `count` free seats next to each other
 * closest to `near` that leaves no isolated seat; without, the section's waitlist.
 */
export function suggestInstead(
  seats: readonly Seat[],
  section: string,
  count: number,
  near: string,
): Suggestion {
  const inSection = seats.filter((s) => s.section === section);
  const free = inSection.filter((s) => s.status === 'free');
  if (free.length < count) return { kind: 'waitlist', section, count };

  const anchor = parseSeatId(near);
  const rows = new Map<number, SeatState[]>();
  for (const seat of inSection) {
    const row = rows.get(seat.row) ?? [];
    row.push({ ...seat, free: seat.status === 'free' });
    rows.set(seat.row, row);
  }

  let best: { seatIds: string[]; distance: number } | undefined;
  for (const row of rows.values()) {
    row.sort((a, b) => a.number - b.number);
    for (let start = 0; start + count <= row.length; start++) {
      const block = row.slice(start, start + count);
      const consecutive = block.every(
        (s, i) => s.free && (i === 0 || s.number === (block[i - 1]?.number ?? 0) + 1),
      );
      if (!consecutive || !checkGaps(row, block).ok) continue;
      const first = block[0] as SeatState;
      const distance =
        anchor === undefined
          ? 0
          : Math.abs(first.row - anchor.row) * 100 + Math.abs(first.number - anchor.number);
      if (best === undefined || distance < best.distance)
        best = { seatIds: block.map(formatSeatId), distance };
    }
  }
  return best === undefined ? { kind: 'none' } : { kind: 'seats', seatIds: best.seatIds };
}
