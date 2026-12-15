import { MAX_GAP_ALTERNATIVES } from './rules.ts';
import { formatSeatId, type SeatPosition } from './seat-id.ts';

/** One seat as everyone sees the map now: free, or taken (held, held back for the queue, booked). */
export interface SeatState extends SeatPosition {
  free: boolean;
}

export type GapCheck =
  | { ok: true }
  | {
      ok: false;
      /** The seats the selection would leave newly isolated, as seat ids. */
      isolated: string[];
      /**
       * For each row where the selection leaves a new isolated seat, in section and row order: up
       * to MAX_GAP_ALTERNATIVES blocks in that same row, of as many seats as the selection takes
       * there, that pass the rule; closest first. Each block replaces the selection's seats in
       * its row.
       */
      alternatives: string[][];
    };

/**
 * ASSUMPTIONS 1.1: a selection of free seats may not leave a new isolated seat (a free seat whose
 * neighbours in the row are both taken or the row's end) in any row it touches. A free run of
 * exactly 2 is the exception; a seat that was isolated before never blocks.
 *
 * `seats` is the state of every seat in the rows the selection touches.
 */
export function checkGaps(
  seats: readonly SeatState[],
  selection: readonly SeatPosition[],
): GapCheck {
  const taking = new Set(selection.map(formatSeatId));
  const broken = [...groupRows(seats).values()]
    .map((row) => ({ row, isolated: newlyIsolated(row, taking) }))
    .filter((r) => r.isolated.length > 0)
    .sort((a, b) => compareSeats(a.row[0], b.row[0]));
  if (broken.length === 0) return { ok: true };

  return {
    ok: false,
    isolated: broken.flatMap((r) => r.isolated.map(formatSeatId)),
    alternatives: broken.flatMap((r) => alternativesInRow(r.row, taking)),
  };
}

/** Rows keyed `B-4`, each sorted by seat number. */
function groupRows(seats: readonly SeatState[]): Map<string, SeatState[]> {
  const rows = new Map<string, SeatState[]>();
  for (const seat of seats) {
    const key = `${seat.section}-${seat.row}`;
    const row = rows.get(key);
    if (row === undefined) rows.set(key, [seat]);
    else row.push(seat);
  }
  for (const row of rows.values()) row.sort((a, b) => a.number - b.number);
  return rows;
}

/**
 * The seats of one row that taking `taking` leaves isolated and were not before. Only a free run
 * of 3 or more that the selection touches can produce one: a run of 1 is already isolated, and a
 * run of 2 is the exception.
 */
function newlyIsolated(row: readonly SeatState[], taking: ReadonlySet<string>): SeatState[] {
  const result: SeatState[] = [];
  for (const run of freeRuns(row)) {
    if (run.length < 3 || !run.some((seat) => taking.has(formatSeatId(seat)))) continue;
    let left: SeatState[] = [];
    for (const seat of [...run, undefined]) {
      if (seat !== undefined && !taking.has(formatSeatId(seat))) {
        left.push(seat);
        continue;
      }
      if (left.length === 1 && left[0] !== undefined) result.push(left[0]);
      left = [];
    }
  }
  return result;
}

/** The maximal runs of free seats next to each other (consecutive numbers) in a sorted row. */
function freeRuns(row: readonly SeatState[]): SeatState[][] {
  const runs: SeatState[][] = [];
  let run: SeatState[] = [];
  for (const seat of row) {
    const previous = run.at(-1);
    if (seat.free && previous !== undefined && seat.number === previous.number + 1) {
      run.push(seat);
      continue;
    }
    if (run.length > 0) runs.push(run);
    run = seat.free ? [seat] : [];
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/**
 * Blocks in one row, of as many seats as the selection takes in that row, next to each other, all
 * free, that leave no new isolated seat. Closest to the selection's lowest seat in the row first,
 * then the lower number. The selection's own seats are not an alternative.
 */
function alternativesInRow(row: readonly SeatState[], taking: ReadonlySet<string>): string[][] {
  const selected = row.filter((seat) => taking.has(formatSeatId(seat)));
  const anchor = selected[0];
  if (anchor === undefined) return [];
  const size = selected.length;

  const candidates: { block: SeatState[]; distance: number; start: number }[] = [];
  for (const run of freeRuns(row)) {
    for (let start = 0; start + size <= run.length; start++) {
      const block = run.slice(start, start + size);
      if (block.every((seat) => taking.has(formatSeatId(seat)))) continue;
      if (newlyIsolated(row, new Set(block.map(formatSeatId))).length > 0) continue;
      const first = block[0] as SeatState;
      candidates.push({
        block,
        distance: Math.abs(first.number - anchor.number),
        start: first.number,
      });
    }
  }
  return candidates
    .sort((a, b) => a.distance - b.distance || a.start - b.start)
    .slice(0, MAX_GAP_ALTERNATIVES)
    .map((c) => c.block.map(formatSeatId));
}

function compareSeats(a: SeatPosition | undefined, b: SeatPosition | undefined): number {
  if (a === undefined || b === undefined) return 0;
  return a.section.localeCompare(b.section) || a.row - b.row || a.number - b.number;
}
