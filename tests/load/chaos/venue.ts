import type { Seat } from '@app/contracts';

import type { Random } from './random.ts';

const SECTION_WEIGHT: Record<string, number> = { A: 6, B: 5, C: 2, D: 1, E: 1 };

/** How much people want a seat: the front rows of the first sections most. */
export function popularity(section: string, row: number): number {
  const rowWeight = row <= 2 ? 8 : row <= 4 ? 4 : row <= 6 ? 2 : 1;
  return (SECTION_WEIGHT[section] ?? 1) * rowWeight;
}

export function freeIn(map: readonly Seat[], section?: string): Seat[] {
  return map.filter((s) => s.status === 'free' && (section === undefined || s.section === section));
}

export interface PickOptions {
  section?: string;
  /** Click seats here and there instead of a block in one row. */
  scattered?: boolean;
  /** Seats the person will not pick again (they just failed). */
  avoid?: ReadonlySet<string>;
}

/**
 * The seats a person clicks: usually a block of `count` free seats next to each other in a
 * popular row, starting anywhere in the free run (people do not know about gaps). With fewer
 * free seats than wanted, whatever is left (ASSUMPTIONS 6.2). Empty when nothing is free.
 */
export function pickSeats(
  random: Random,
  map: readonly Seat[],
  count: number,
  options: PickOptions = {},
): string[] {
  const free = freeIn(map, options.section).filter((s) => !options.avoid?.has(s.seatId));
  if (free.length === 0) return [];
  if (options.scattered || free.length <= count) return sample(random, free, count);

  const rows = new Map<string, Seat[]>();
  for (const seat of free) {
    const key = `${seat.section}-${seat.row}`;
    const list = rows.get(key) ?? [];
    list.push(seat);
    rows.set(key, list);
  }
  const blocks: (readonly [Seat[], number])[] = [];
  for (const seats of rows.values()) {
    seats.sort((a, b) => a.number - b.number);
    for (let i = 0; i + count <= seats.length; i++) {
      const block = seats.slice(i, i + count);
      const first = block[0] as Seat;
      const last = block[block.length - 1] as Seat;
      if (last.number - first.number !== count - 1) continue;
      const w = popularity(first.section, first.row);
      blocks.push([block, w * w]);
    }
  }
  if (blocks.length === 0) return sample(random, free, count);
  return random.weighted(blocks).map((s) => s.seatId);
}

function sample(random: Random, free: readonly Seat[], count: number): string[] {
  const pool = free.map((s) => [s, popularity(s.section, s.row)] as const);
  const chosen: string[] = [];
  while (chosen.length < count && pool.length > 0) {
    const seat = random.weighted(pool);
    chosen.push(seat.seatId);
    pool.splice(
      pool.findIndex(([s]) => s === seat),
      1,
    );
  }
  return chosen;
}

/** The section a person wants most, by the same popularity. */
export function favouriteSection(random: Random): string {
  return random.weighted(Object.entries(SECTION_WEIGHT));
}

export function sectionOf(seatId: string): string {
  return seatId.split('-')[0] as string;
}
