import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { ErrorCode } from '@app/contracts';
import { LOCALES, messages, type Locale } from '@app/i18n';
import { createSettlementQueue, enqueueExpiry } from '@app/settlement';
import { chromium, type Browser, type Page } from 'playwright';

import { api, seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { env } from '../support/env.ts';
import { seedHold, seedWaitingEntry } from '../support/holds.ts';
import { announce } from '../support/live.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';

// The page's main states in each language, driven headless against the running stack. Every
// scene empties the booking state first: run it against a stack nobody else is using.

const OUT = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url));
// What the page showed when a scene failed: kept out of the repository.
const FAILED = fileURLToPath(new URL('./failed/', import.meta.url));
const USER: Record<Locale, string> = { en: 'Alice', ar: 'محمد' };
const VIEWPORT = { width: 1400, height: 900 };

const db = openDatabase();
const redis = openRedis();
const queue = createSettlementQueue(redis);
const eventId = await seededEventId();

interface Scene {
  name: string;
  /** `file`: this scene's screenshot path without `.png`, for a scene that saves a second one. */
  run(page: Page, locale: Locale, user: string, file: string): Promise<void>;
}

const t = (locale: Locale) => messages[locale];
const seat = (page: Page, seatId: string) => page.locator(`[aria-label^="${seatId}:"]`);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const sectionIndex = (section: string) => section.charCodeAt(0) - 'A'.charCodeAt(0);

/** Waits for the alert of `code`: its message's opening words, so another error never passes. */
async function expectError(page: Page, locale: Locale, code: ErrorCode): Promise<void> {
  const message = messages[locale].errors[code];
  const forms = typeof message === 'string' ? [message] : Object.values(message);
  // The words every plural form starts with, up to the first value.
  const first = (forms[0] ?? '').split('{')[0] ?? '';
  let length = 0;
  while (length < first.length && forms.every((f) => f[length] === first[length])) length++;
  const opening = first.slice(0, length).trim();
  await page.getByRole('alert').filter({ hasText: opening }).first().waitFor({ timeout: 10_000 });
}

async function select(page: Page, ...seatIds: string[]): Promise<void> {
  for (const id of seatIds) await seat(page, id).click();
}

/** Takes every seat of a section, in confirmed holds of other users, so its waitlist opens. */
async function fillSection(section: string, except: readonly string[] = []): Promise<void> {
  for (let row = 1; row <= 10; row++)
    for (const numbers of [
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
    ]) {
      const seatIds = numbers
        .map((n) => `${section}-${row}-${n}`)
        .filter((id) => !except.includes(id));
      if (seatIds.length > 0)
        await seedHold(db, {
          eventId,
          userId: `filler-${section}${row}-${numbers[0]}`,
          seatIds,
          status: 'CONFIRMED',
        });
    }
}

/** The whole page, as tall as it is: the action bar sticks to the bottom of the screen, and a
 * screen as tall as the page shows it under the map, not over it. */
async function shoot(page: Page, path: string): Promise<void> {
  await page.mouse.move(0, 0);
  const height = Number(await page.evaluate('document.documentElement.scrollHeight'));
  await page.setViewportSize({ width: VIEWPORT.width, height: Math.max(height, VIEWPORT.height) });
  // Finishes the buttons' transitions, so a button enabled a moment ago is not caught half faded.
  await page.screenshot({ path, fullPage: true, animations: 'disabled' });
}

/** A page of its own, as another person in another browser: its own name and storage. */
async function openPage(browser: Browser, locale: Locale, name: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    timezoneId: 'Asia/Dubai',
  });
  await context.addInitScript(
    ([n, lang]) => {
      localStorage.setItem('esb.locale', lang);
      localStorage.setItem('esb.name', n);
    },
    [name, locale] as const,
  );
  const page = await context.newPage();
  await page.goto(env.webUrl);
  await seat(page, 'A-1-1').waitFor();
  return page;
}

async function holdViaApi(userId: string, seatIds: string[]): Promise<string> {
  const response = await api('POST', `/events/${eventId}/holds`, { userId, body: { seatIds } });
  if (response.status !== 201) throw new Error(`hold for ${userId}: ${response.status}`);
  return (response.body as { holdId: string }).holdId;
}

const scenes: Scene[] = [
  { name: 'name', run: async () => {} },
  {
    name: 'seat-map',
    run: async (page, locale, user) => {
      await seedHold(db, { eventId, userId: 'bob', seatIds: ['A-1-1', 'A-1-2'] });
      await seedHold(db, {
        eventId,
        userId: 'carol',
        seatIds: ['A-2-3', 'A-2-4'],
        status: 'CONFIRMED',
      });
      await seedHold(db, {
        eventId,
        userId: user,
        seatIds: ['B-1-1', 'B-1-2'],
        status: 'CONFIRMED',
      });
      await seedHold(db, { eventId, userId: user, seatIds: ['A-3-5', 'A-3-6'] });
      // Seeded rows are announced as the API announces its own commits.
      await announce(redis, {
        eventId,
        seatIds: ['A-1-1', 'A-1-2', 'A-2-3', 'A-2-4', 'B-1-1', 'B-1-2', 'A-3-5', 'A-3-6'],
        userIds: [user],
      });
      await page.getByText(t(locale).hold.title).first().waitFor();
    },
  },
  {
    name: 'selection',
    run: async (page) => select(page, 'A-5-4', 'A-5-5', 'A-5-6'),
  },
  {
    name: 'expired',
    run: async (page, locale, user) => {
      const holdId = await seedHold(db, {
        eventId,
        userId: user,
        seatIds: ['A-4-1', 'A-4-2'],
        expiresInSeconds: 4,
      });
      await announce(redis, { eventId, seatIds: ['A-4-1', 'A-4-2'], userIds: [user] });
      // Its expiry job, as the API would add it: the workers end it and tell the page.
      await enqueueExpiry(queue, db, holdId);
      await page.getByText(t(locale).hold.title).first().waitFor();
      await page.getByRole('status').filter({ hasText: 'A-4-1' }).waitFor({ timeout: 15_000 });
    },
  },
  {
    name: 'waitlist-position',
    run: async (page, locale) => {
      await fillSection('E');
      await seedWaitingEntry(db, { eventId, userId: 'dave', section: 'E', count: 2 });
      await page
        .getByLabel(t(locale).waitlist.count, { exact: true })
        .nth(sectionIndex('E'))
        .selectOption('2');
      await button(page, t(locale).waitlist.join).nth(sectionIndex('E')).click();
      await page
        .getByText(new Intl.NumberFormat(locale).format(2), { exact: false })
        .first()
        .waitFor();
      await page.waitForTimeout(1500);
    },
  },
  {
    name: 'error-seats-available',
    run: async (page, locale) => {
      await button(page, t(locale).waitlist.join).nth(sectionIndex('A')).click();
      await expectError(page, locale, 'SEATS_AVAILABLE');
      // Shown in the action bar, so it names the section it is about.
      await page
        .getByRole('alert')
        .filter({ hasText: t(locale).seats.section.replace('{section}', 'A') })
        .waitFor();
    },
  },
  {
    name: 'error-on-waitlist',
    run: async (page, locale, user) => {
      await seedWaitingEntry(db, { eventId, userId: user, section: 'E', count: 1 });
      await select(page, 'A-6-1', 'A-6-2');
      await button(page, t(locale).seats.hold).click();
      await expectError(page, locale, 'ON_WAITLIST');
    },
  },
  {
    name: 'hold',
    run: async (page, locale) => {
      await select(page, 'A-5-4', 'A-5-5');
      await button(page, t(locale).seats.hold).click();
      await page.getByText(t(locale).hold.title).first().waitFor();
    },
  },
  {
    name: 'confirmed',
    run: async (page, locale) => {
      await select(page, 'A-5-4', 'A-5-5');
      await button(page, t(locale).seats.hold).click();
      await button(page, t(locale).hold.confirm).click();
      // The booking's notice names its seats.
      await page.getByRole('status').filter({ hasText: 'A-5-5' }).waitFor();
      await page.waitForTimeout(1500);
    },
  },
  {
    name: 'cancelled',
    run: async (page, locale) => {
      await select(page, 'A-5-4', 'A-5-5');
      await button(page, t(locale).seats.hold).click();
      await button(page, t(locale).hold.cancel).click();
      await page
        .getByRole('status')
        .filter({ hasText: t(locale).hold.cancelled })
        .waitFor();
    },
  },
  {
    name: 'error-seat-gap',
    run: async (page, locale) => {
      await select(page, 'A-1-2');
      await button(page, t(locale).seats.hold).click();
      await expectError(page, locale, 'SEAT_GAP');
    },
  },
  {
    name: 'error-seat-unavailable',
    run: async (page, locale) => {
      await select(page, 'A-3-3', 'A-3-4');
      await holdViaApi('bob', ['A-3-3', 'A-3-4']);
      await button(page, t(locale).seats.hold).click();
      await expectError(page, locale, 'SEAT_UNAVAILABLE');
    },
  },
  {
    name: 'error-seat-unavailable-waitlist',
    run: async (page, locale) => {
      // Section C is full but for the two seats the user picks, which bob then takes.
      await fillSection('C', ['C-1-1', 'C-1-2']);
      await select(page, 'C-1-1', 'C-1-2');
      await seedHold(db, { eventId, userId: 'bob', seatIds: ['C-1-1', 'C-1-2'] });
      await page.waitForTimeout(100);
      // The map is not refreshed yet: the page still shows the seats free.
      await button(page, t(locale).seats.hold).click();
      await expectError(page, locale, 'SEAT_UNAVAILABLE');
      const offer = t(locale).suggestion.unavailableWaitlist.split('{')[0] ?? '';
      await page.getByRole('button', { name: offer }).waitFor();
    },
  },
  {
    name: 'error-rate-limited',
    run: async (page, locale, user) => {
      // Ten refused requests use up the minute's ten (ASSUMPTIONS 3.1: every request counts).
      for (let i = 0; i < 10; i++)
        await api('POST', `/events/${eventId}/holds`, { userId: user, body: { seatIds: [] } });
      await select(page, 'A-7-1', 'A-7-2');
      await button(page, t(locale).seats.hold).click();
      await expectError(page, locale, 'RATE_LIMITED');
      await page.waitForTimeout(2200);
    },
  },
  {
    name: 'offer',
    run: async (page, locale) => {
      // Section D is full but for erin's real hold, whose cancel the workers settle into an offer.
      const holdId = await holdViaApi('erin', ['D-1-1', 'D-1-2']);
      await fillSection('D', ['D-1-1', 'D-1-2']);
      await page
        .getByLabel(t(locale).waitlist.count, { exact: true })
        .nth(sectionIndex('D'))
        .selectOption('2');
      await button(page, t(locale).waitlist.join).nth(sectionIndex('D')).click();
      await page.waitForTimeout(500);
      await api('DELETE', `/holds/${holdId}`, { userId: 'erin' });
      await page.getByText(t(locale).hold.offerTitle).waitFor({ timeout: 15_000 });
      // "You joined the waitlist" is no longer true once the offer arrives.
      await page
        .getByRole('status')
        .filter({ hasText: t(locale).waitlist.joined.replace('{section}', 'D') })
        .waitFor({ state: 'detached' });
      // The entry asked for 2 seats: the offer holds both.
      await page.getByText('D-1-2').first().waitFor();
    },
  },
  {
    name: 'live-update',
    run: async (page, locale, _user, file) => {
      // Another person holds two seats on a page of their own: this page shows them held within
      // 2 seconds, by server push, without a reload.
      const second = await openPage(browser, locale, locale === 'ar' ? 'سارة' : 'Sara');
      try {
        await select(second, 'A-6-4', 'A-6-5');
        await button(second, t(locale).seats.hold).click();
        await second.getByText(t(locale).hold.title).first().waitFor();
        for (const id of ['A-6-4', 'A-6-5'])
          await page
            .locator(`[aria-label="${id}: ${t(locale).seats.held}"]`)
            .waitFor({ timeout: 2000 });
        await shoot(second, `${file}-second-page.png`);
      } finally {
        await second.context().close();
      }
    },
  },
];

mkdirSync(OUT, { recursive: true });
mkdirSync(FAILED, { recursive: true });
const only = process.argv.slice(2);
const browser = await chromium.launch();
const failed: string[] = [];
for (const locale of LOCALES) {
  for (const [index, scene] of scenes.entries()) {
    if (only.length > 0 && !only.includes(scene.name)) continue;
    const file = `${locale}-${String(index + 1).padStart(2, '0')}-${scene.name}.png`;
    // Both stores: a rate-limit window left by an earlier scene or run would refuse this one's hold.
    await resetBookingState(db);
    await clearRateLimits(redis);
    const page = await browser.newPage({
      viewport: VIEWPORT,
      // A viewer outside the event's timezone, as in the brief's example.
      timezoneId: 'Asia/Dubai',
    });
    const user = USER[locale];
    await page.addInitScript(
      ([name, lang]) => {
        localStorage.setItem('esb.locale', lang);
        if (name !== '') localStorage.setItem('esb.name', name);
      },
      [scene.name === 'name' ? '' : user, locale] as const,
    );
    try {
      await page.goto(env.webUrl);
      if (scene.name !== 'name') await seat(page, 'A-1-1').waitFor();
      await scene.run(page, locale, user, `${OUT}${file.replace(/\.png$/, '')}`);
      await shoot(page, `${OUT}${file}`);
      console.log(`✓ ${file}`);
    } catch (error) {
      failed.push(file);
      await page.screenshot({ path: `${FAILED}${file}`, fullPage: true }).catch(() => {});
      console.log(`✗ ${file}: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
    } finally {
      await page.close();
    }
  }
}
await browser.close();
await queue.close();
await resetBookingState(db);
await db.destroy();
redis.disconnect();
process.exitCode = failed.length > 0 ? 1 : 0;
