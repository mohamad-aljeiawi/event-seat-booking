import type { CSSProperties } from 'react';

import type { SeatStatus } from '@app/contracts';

/** Plain styling: each seat status has its own colour and its own border, so it reads without colour too. */
export const SEAT_LOOK: Record<SeatStatus | 'selected', CSSProperties> = {
  free: { background: '#ffffff', border: '1px solid #2e7d32', color: '#2e7d32' },
  held: { background: '#ffe082', border: '1px dashed #8d6e00', color: '#5d4600' },
  booked: { background: '#9e9e9e', border: '1px solid #616161', color: '#ffffff' },
  mine: { background: '#1565c0', border: '2px solid #0d47a1', color: '#ffffff' },
  selected: { background: '#a5d6a7', border: '2px solid #1b5e20', color: '#1b5e20' },
};

export const box: CSSProperties = {
  border: '1px solid #ccc',
  borderRadius: 6,
  padding: '0.75rem 1rem',
  marginBlock: '1rem',
};

export const noticeLook = {
  error: { ...box, borderColor: '#c62828', background: '#ffebee' },
  info: { ...box, borderColor: '#1565c0', background: '#e3f2fd' },
  offer: { ...box, borderColor: '#ef6c00', background: '#fff3e0', borderWidth: 3 },
} satisfies Record<string, CSSProperties>;

export const row: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.5rem',
  alignItems: 'center',
};
