import { errorBodySchema, eventSchema, healthResponseSchema, seatListSchema } from '@app/contracts';
import { describe, expect, it } from 'vitest';

import { api, seededEventId } from '../support/api.ts';

describe('foundation: the services docker compose started', () => {
  it('answers GET /health from both API instances, with the database and Redis up', async () => {
    const instances = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const { status, body } = await api('GET', '/health', { userId: 'tests' });
      expect(status).toBe(200);
      const health = healthResponseSchema.parse(body);
      expect(health).toMatchObject({ status: 'ok', database: 'up', redis: 'up' });
      instances.add(health.instance);
    }
    expect(instances.size).toBe(2);
  });

  it('returns the seeded event in the brief shape', async () => {
    const id = await seededEventId();
    const { status, body } = await api('GET', `/events/${id}`, { userId: 'tests' });
    expect(status).toBe(200);
    expect(eventSchema.strict().parse(body)).toEqual({
      id,
      name: 'Summer Concert',
      startsAt: '2027-06-20T17:00:00.000Z',
      timezone: 'Asia/Amman',
      sections: ['A', 'B', 'C', 'D', 'E'],
    });
  });

  it('returns 500 seats, A-1-1 to E-10-10', async () => {
    const id = await seededEventId();
    const { status, body } = await api('GET', `/events/${id}/seats`, { userId: 'tests' });
    expect(status).toBe(200);
    const seats = seatListSchema.parse(body);
    expect(seats).toHaveLength(500);
    expect(new Set(seats.map((s) => s.seatId)).size).toBe(500);
    expect(seats[0]).toMatchObject({ seatId: 'A-1-1', section: 'A', row: 1, number: 1 });
    expect(seats.find((s) => s.seatId === 'B-4-7')).toMatchObject({
      section: 'B',
      row: 4,
      number: 7,
    });
  });

  it('refuses a request without X-User-Id, or with one over 50 characters, in the error shape', async () => {
    for (const userId of [null, 'x'.repeat(51)]) {
      const { status, body } = await api('GET', '/events', { userId });
      expect(status).toBe(400);
      expect(errorBodySchema.parse(body).error.code).toBe('INVALID_REQUEST');
    }
    const { status } = await api('GET', '/events', { userId: 'x'.repeat(50) });
    expect(status).toBe(200);
  });

  it('decodes a percent-encoded X-User-Id and counts the decoded characters', async () => {
    for (const name of ['محمد الجعيوي', '山田太郎', 'José', '🎟️', 'ع'.repeat(50), 'Alice Smith']) {
      const { status } = await api('GET', '/events', { userId: name });
      expect(status, name).toBe(200);
    }
    const { status } = await api('GET', '/events', { userId: 'ع'.repeat(51) });
    expect(status).toBe(400);
  });

  it('refuses an X-User-Id that is not valid percent-encoding', async () => {
    for (const raw of ['%E0%A4%A', '%ZZ', '100%', '%ED%A0%80', '%00']) {
      const { status, body } = await api('GET', '/events', {
        userId: null,
        headers: { 'x-user-id': raw },
      });
      expect(status, raw).toBe(400);
      expect(errorBodySchema.parse(body).error.code).toBe('INVALID_REQUEST');
    }
  });

  it('answers an unknown event with EVENT_NOT_FOUND', async () => {
    for (const id of ['not-a-uuid', '00000000-0000-4000-8000-000000000000']) {
      const { status, body } = await api('GET', `/events/${id}`, { userId: 'tests' });
      expect(status).toBe(404);
      expect(errorBodySchema.parse(body).error.code).toBe('EVENT_NOT_FOUND');
    }
  });
});
