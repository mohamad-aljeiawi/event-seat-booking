# The page's look: Tailwind CSS and shadcn/ui (task 06)

- **Tailwind CSS v4** and **shadcn/ui** (Radix base, RTL on), each installed by its own CLI. Only the components the page uses are added; they live in `apps/web/src/components/ui/` and are ours to change (Dialog and Sheet take a `closeLabel`, so even a screen-reader label comes from `@app/i18n`).
- **The seat-picker pattern of cinema and ticketing apps**: a stage, a legend, sections in a grid, and a bar at the bottom of the screen for the selection or the hold's countdown. Nobody has to learn the page.
- **Each seat status differs by mark, not by colour alone**: free outlined with its number, selected filled, mine filled with a check, held striped, booked dark with an x.
- **A notice shows next to the action that caused it** (the bar, the offer banner, the waitlist list), so an error and its way out (gap alternatives, nearby seats, the waitlist, the rate-limit countdown) sit where the user is looking. A section's Join waitlist answers in the bar, naming the section: a notice inside a section would push its rows down and out of line with the sections beside it.
- **A notice lasts only while it is true.** One about a state that ended goes when the page learns it ended (an offer replaces "You joined the waitlist"; "You already hold seats" goes with the hold). An info notice fades after 5 seconds; an error stays until the next action.
- **The connection indicator is a dot**, with "Live updates were interrupted. Reconnecting…" (`live.reconnecting`) beside it only while the stream is down: the one moment the user needs words.
- **The venue is left to right in both languages**: the rest of the layout mirrors in Arabic, the seat map does not, so seat 1 of a row is on the same side for everyone, as on the venue's own plan.
- **The viewer's own fonts**, no web font: nothing is fetched, and Arabic has glyphs on every system.
- **One tab stop per section**, the arrow keys move between its seats. Held and booked seats can be reached (`aria-disabled`) so their state is heard, but not chosen.

**Why:** the brief does not grade visual design, but the page is the first thing a reviewer sees and the brief asks for a different look for each status. Tailwind and shadcn/ui give accessible, familiar parts without a design system of our own; owning the component code keeps every label translatable.
