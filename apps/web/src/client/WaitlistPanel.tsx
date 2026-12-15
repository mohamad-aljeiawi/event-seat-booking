import { ClockIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { WaitlistEntry } from '@app/contracts';
import { messages, type Locale } from '@app/i18n';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import { text } from './text.ts';

interface Props {
  locale: Locale;
  /** Undefined while they load. */
  entries: readonly WaitlistEntry[] | undefined;
  busy: boolean;
  notice: ReactNode;
  onLeave(entryId: string): void;
}

/** The user's waitlist entries with their position; each section's header has its Join action. */
export function WaitlistPanel({ locale, entries, busy, notice, onLeave }: Props) {
  const t = messages[locale].waitlist;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <h3>{t.title}</h3>
        </CardTitle>
        <CardDescription>{t.intro}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {notice}
        {entries === undefined ? (
          <Skeleton className="h-14" />
        ) : entries.length === 0 ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <ClockIcon className="size-4 shrink-0" aria-hidden />
            {t.none}
          </p>
        ) : (
          <ul className="space-y-2">
            {entries.map((entry) => (
              <li
                key={entry.entryId}
                className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2.5"
              >
                <span className="font-medium">
                  {text(
                    locale,
                    t.entry,
                    { section: entry.section, count: entry.count },
                    entry.count,
                  )}
                </span>
                {entry.position === null ? (
                  <Badge variant="secondary">{t.status[entry.status]}</Badge>
                ) : (
                  <Badge>{text(locale, t.position, { position: entry.position })}</Badge>
                )}
                {entry.status === 'waiting' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ms-auto"
                    disabled={busy}
                    onClick={() => onLeave(entry.entryId)}
                  >
                    {t.leave}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
