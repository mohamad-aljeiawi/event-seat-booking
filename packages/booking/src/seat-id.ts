import { seatIdSchema } from '@app/contracts';

export interface SeatPosition {
  section: string;
  row: number;
  number: number;
}

export function formatSeatId({ section, row, number }: SeatPosition): string {
  return `${section}-${row}-${number}`;
}

export function parseSeatId(seatId: string): SeatPosition | undefined {
  if (!seatIdSchema.safeParse(seatId).success) return undefined;
  const [section = '', row = '', number = ''] = seatId.split('-');
  return { section, row: Number(row), number: Number(number) };
}
