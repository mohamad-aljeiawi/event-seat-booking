import { encodeLiveMessage, LIVE_HEARTBEAT, LiveDecoder, type Seat } from '@app/contracts';
import { describe, expect, it } from 'vitest';

import { applySeatChanges } from './index.ts';

describe('LiveDecoder', () => {
  const frames = [
    encodeLiveMessage({ event: 'sync' }),
    LIVE_HEARTBEAT,
    encodeLiveMessage({ event: 'seats', seats: [{ seatId: 'B-4-7', status: 'mine' }] }),
    encodeLiveMessage({ event: 'queue', section: 'B' }),
    encodeLiveMessage({ event: 'me' }),
  ].join('');
  const expected = [
    { event: 'sync' },
    { event: 'seats', seats: [{ seatId: 'B-4-7', status: 'mine' }] },
    { event: 'queue', section: 'B' },
    { event: 'me' },
  ];

  it('reads what the server encodes, skipping the heartbeat', () => {
    expect(new LiveDecoder().push(frames)).toEqual(expected);
  });

  it('reads the same messages whatever the chunks are cut at', () => {
    for (let size = 1; size <= 7; size++) {
      const decoder = new LiveDecoder();
      const read = [];
      for (let i = 0; i < frames.length; i += size)
        read.push(...decoder.push(frames.slice(i, i + size)));
      expect(read).toEqual(expected);
    }
  });

  it('reads CRLF line ends', () => {
    expect(new LiveDecoder().push(frames.replaceAll('\n', '\r\n'))).toEqual(expected);
  });

  it('skips an unknown event and data that does not parse', () => {
    const decoder = new LiveDecoder();
    expect(
      decoder.push('event: later\ndata: {}\n\nevent: seats\ndata: {"seats":[{"seatId":"x"}]}\n\n'),
    ).toEqual([]);
    expect(decoder.push('event: seats\ndata: not json\n\n')).toEqual([]);
    expect(decoder.push('event: me\ndata: {}\n\n')).toEqual([{ event: 'me' }]);
  });
});

describe('applySeatChanges', () => {
  const seat = (seatId: string, status: Seat['status']): Seat => {
    const [section = 'A', row = '1', number = '1'] = seatId.split('-');
    return { seatId, section, row: Number(row), number: Number(number), status };
  };

  it('changes the named seats and keeps the rest', () => {
    const map = [seat('A-1-1', 'free'), seat('A-1-2', 'free'), seat('A-1-3', 'booked')];
    const next = applySeatChanges(map, [
      { seatId: 'A-1-2', status: 'mine' },
      { seatId: 'Z-9-9', status: 'held' },
    ]);
    expect(next.map((s) => s.status)).toEqual(['free', 'mine', 'booked']);
    expect(next[0]).toBe(map[0]);
    expect(map[1]?.status).toBe('free');
  });
});
