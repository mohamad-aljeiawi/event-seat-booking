import type { FormEvent } from 'react';

import { USER_ID_MAX_LENGTH, userIdSchema } from '@app/contracts';
import { messages, type Locale } from '@app/i18n';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import { text } from './text.ts';

interface Props {
  locale: Locale;
  /** The saved name, empty before the first one. */
  name: string;
  draft: string;
  onDraft(value: string): void;
  onSubmit(e: FormEvent): void;
  /** When a title around the form already says what the field is. */
  hideLabel?: boolean;
}

/** The name sent as X-User-Id: entered first, changed later from the header. */
export function NameForm({ locale, name, draft, onDraft, onSubmit, hideLabel }: Props) {
  const t = messages[locale].name;
  const valid = userIdSchema.safeParse(draft.trim()).success;
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <Label htmlFor="name" className={hideLabel === true ? 'sr-only' : undefined}>
        {t.label}
      </Label>
      <div className="flex gap-2">
        <Input
          id="name"
          value={draft}
          autoComplete="name"
          maxLength={USER_ID_MAX_LENGTH * 2}
          onChange={(e) => onDraft(e.target.value)}
          aria-invalid={draft !== '' && !valid}
          className="h-10"
        />
        <Button type="submit" className="h-10 px-5" disabled={!valid || draft.trim() === name}>
          {name === '' ? t.save : t.change}
        </Button>
      </div>
      {draft !== '' && !valid && (
        <p role="alert" className="text-sm text-destructive">
          {text(locale, t.invalid, { max: USER_ID_MAX_LENGTH })}
        </p>
      )}
    </form>
  );
}
