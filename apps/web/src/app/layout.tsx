import './globals.css';

import { DEFAULT_LOCALE, directionOf, messages } from '@app/i18n';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: messages[DEFAULT_LOCALE].app.title };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={DEFAULT_LOCALE} dir={directionOf(DEFAULT_LOCALE)}>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
