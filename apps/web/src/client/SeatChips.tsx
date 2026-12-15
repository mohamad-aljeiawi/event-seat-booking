import { Badge } from '@/components/ui/badge';

/** Seat ids as small chips, each left to right in either language. */
export function SeatChips({ seatIds }: { seatIds: readonly string[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1 align-middle">
      {seatIds.map((id) => (
        <Badge key={id} variant="outline" className="bg-card font-mono tabular-nums">
          <bdi dir="ltr">{id}</bdi>
        </Badge>
      ))}
    </span>
  );
}
