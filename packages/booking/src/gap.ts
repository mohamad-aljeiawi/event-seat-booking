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
      /** Up to 3 selections of the same size in the same section that pass, closest first. */
      alternatives: string[][];
    };

/**
 * ASSUMPTIONS 1.1: a selection of free seats may not leave a new isolated seat (a free seat whose
 * neighbours in the row are both taken or the row's end) in any row it touches. A free run of
 * exactly 2 is the exception; a seat that was isolated before never blocks.
 *
 * `seats` is the state of every seat in the rows the selection touches; for alternatives, every
 * seat of the section. Alternatives come from the section of the first selected seat.
 */
export function checkGaps(
  seats: readonly SeatState[],
  selection: readonly SeatPosition[],
): GapCheck {
  const rows = groupRows(seats);
  const taking = new Set(selection.map(formatSeatId));
  const isolated = [...rows.values()].flatMap((row) => newlyIsolated(row, taking));
  if (isolated.length === 0) return { ok: true };

  const section = selection[0]?.section;
  return {
    ok: false,
    isolated: isolated.map(formatSeatId),
    alternatives:
      section === undefined
        ? []
        : alternatives(
            [...rows.values()].filter((row) => row[0]?.section === section),
            selection,
            taking,
          ),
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
 * Blocks of the selection's size, next to each other in one row, all free, that leave no new
 * isolated seat. Closest first, measured from the selection's lowest seat in the section: row
 * distance, then seat distance, then the lower row and number.
 */
function alternatives(
  rows: readonly SeatState[][],
  selection: readonly SeatPosition[],
  taking: ReadonlySet<string>,
): string[][] {
  const section = selection[0]?.section;
  const [anchor] = selection
    .filter((seat) => seat.section === section)
    .sort((a, b) => a.row - b.row || a.number - b.number);
  const size = selection.length;
  if (anchor === undefined) return [];

  const candidates: { block: SeatState[]; rowDistance: number; seatDistance: number }[] = [];
  for (const row of rows) {
    for (const run of freeRuns(row)) {
      for (let start = 0; start + size <= run.length; start++) {
        const block = run.slice(start, start + size);
        const ids = new Set(block.map(formatSeatId));
        if (block.every((seat) => taking.has(formatSeatId(seat)))) continue;
        if (newlyIsolated(row, ids).length > 0) continue;
        const first = block[0] as SeatState;
        candidates.push({
          block,
          rowDistance: Math.abs(first.row - anchor.row),
          seatDistance: Math.abs(first.number - anchor.number),
        });
      }
    }
  }
  return candidates
    .sort(
      (a, b) =>
        a.rowDistance - b.rowDistance ||
        a.seatDistance - b.seatDistance ||
        (a.block[0] as SeatState).row - (b.block[0] as SeatState).row ||
        (a.block[0] as SeatState).number - (b.block[0] as SeatState).number,
    )
    .slice(0, MAX_GAP_ALTERNATIVES)
    .map((c) => c.block.map(formatSeatId));
}
