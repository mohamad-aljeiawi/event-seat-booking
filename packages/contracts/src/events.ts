import { z } from 'zod';

/** `B-4-7`: section, row, seat number. */
export const seatIdSchema = z.string().regex(/^[A-Z]-[1-9]\d*-[1-9]\d*$/);

export const sectionSchema = z.string().regex(/^[A-Z]$/);

export const eventSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** UTC, ISO 8601. */
  startsAt: z.iso.datetime(),
  /** IANA, for example `Asia/Amman`. */
  timezone: z.string(),
  sections: z.array(sectionSchema),
});

export type Event = z.infer<typeof eventSchema>;

/** `GET /events`: every event. An addition: it lets a client find the seeded event's id. */
export const eventListSchema = z.array(eventSchema);

export const seatStatusSchema = z.enum(['free', 'held', 'booked', 'mine']);

export type SeatStatus = z.infer<typeof seatStatusSchema>;

export const seatSchema = z.object({
  seatId: seatIdSchema,
  section: sectionSchema,
  row: z.number().int().positive(),
  number: z.number().int().positive(),
  status: seatStatusSchema,
});

export type Seat = z.infer<typeof seatSchema>;

/** `GET /events/:eventId/seats`. */
export const seatListSchema = z.array(seatSchema);
