# Planning and review session (Claude chat)

This is the planning and review conversation that ran alongside the Claude Code sessions. In it I analysed the brief, made every product decision, wrote the task for each coding session, and reviewed every report before the next step.

**About this file:** the conversation was held in Arabic. This is an English rendering in chronological order: my messages are translated, and Claude's replies are summarised to their substance. It is not a verbatim export. Decisions are marked **Decision**. Places where I or Claude changed course are marked **Pushback** or **Correction**.

---

## 1. Reading the brief

I shared the brief and asked what the company actually wants.

Claude summarised:
- Correctness under concurrency is the core. R1, R5, R7, R8 and R10 are checked first.
- They want proof (five integration tests, a load script, DESIGN.md) and honesty about limits.
- The AI session and "Where the AI was wrong" are graded: they want to see how I direct and check the tools.
- It flagged that the required stack (NestJS, plain PostgreSQL, Redis, Next.js) differs from my usual one (SvelteKit, Supabase), and that the interview includes changing a rule live.

## 2. Analysing the requirements

I said my existing architecture (the `core` / `packages` / `apps` layering used in my projects Raweai and Dafa) fits this well: it separates work and supports several agents at once. I asked Claude to analyse what we need.

Claude listed what to build (tables, endpoints, workers, page, Docker), then the traps where solutions usually fail:
1. Expiry must not wait for the worker: every operation judges a hold by the database clock.
2. Double booking must be prevented by the database itself, not by check-then-write code.
3. Confirm against expiry is decided on the hold's row: the first to change it wins.
4. A worker that crashes mid-way: one transaction per piece of work, safe to repeat. The queue alone does not give "exactly once".
5. The rate limit and the live updates must be shared across both API instances, so they live in Redis.
6. Idempotency: same key and same body replays, a different body gets 422, and two simultaneous requests with the same key never both run.
7. T2 and T3 need test hooks (run expiry directly, crash after the first write), planned from the start.

It also mapped the brief onto my layering: the booking rules in one shared package used by the API and the workers, with thin apps.

**Decision:** Docker runs locally on my machine.

## 3. What a waitlist "offer" is

I first misread the offer as something shown to many people at once. Claude explained with an example: an offer goes to one person only, the first in the queue whose count fits. It is a hold the system creates in their name for 10 minutes.

I then proposed my own flow: notify the first person, give them 5 minutes to respond, then 5 more minutes to confirm.

**Pushback (Claude):** the brief defines the waitlist per **section and count**, not per seat, and defines the offer as a normal 10-minute hold. A two-step accept-then-confirm adds a state and breaks "an offer works like any other hold", which the reviewers check.

**Decision:** I accepted the brief's model.
- The user picks a section and a count.
- When seats are released, the system picks the seats and holds them for the first entry that fits.
- The user confirms or cancels. If they do nothing, the offer expires after 10 minutes.

**Decision:** after an offer (confirmed, cancelled or expired), the person leaves the queue. To try again, they join again at the back.

## 4. Adjacent seats

I asked whether a hold of 3 seats must be side by side, or could also be vertical.

Claude explained two different cases:
- **Normal hold:** the user picks any seats. The brief puts no rule on their shape.
- **Waitlist offer:** the system prefers seats "next to each other in one row". That means horizontal only: same row, consecutive numbers.

**Decision:** "Fits" counts all free seats in the section, not only the seats just released. The person who waited comes before anyone new.

## 5. The gap rule (my product decision)

I said letting users pick any shape is wrong: someone can pick scattered seats and leave single seats nobody will buy.

**Pushback (Claude):** the brief lists exactly when a hold is refused. The load script picks random seats, so a new rule will add refusals to its output. A rule outside the brief is also more to defend.

**Decision (mine, kept):** add the rule and document why: it protects the venue from abuse and lost sales.
- Form chosen: a hold may not leave a single isolated free seat in a row. The stricter alternative, "all seats consecutive in one row", was rejected because it blocks normal families.
- The check runs inside the hold's transaction with the row locked, because two holds that are each valid alone can create an isolated seat together.
- New error code `SEAT_GAP`, listing the seats that would be isolated.
- It applies only to seats a user picks. It does not apply to seats released by expiry or cancel, or to offers.

Later refinements, after I asked Claude to draw the cases:
- Taking one seat of a free pair is allowed: the remaining one was already a gap.
- In a free run of 3, taking the middle seat creates two isolated seats, so it is refused, and the response suggests taking an end seat instead.
- An isolated seat that already exists in the row does not block an unrelated hold.
- Alternatives come from the same row and section as the seat that broke the rule.

## 6. Waiting and holding at the same time

Claude raised a conflict: someone on the waitlist who is also holding other seats (like tickets in a cart before paying) would get two active holds if their turn came, which breaks R2.

I said the system should not allow this situation at all.

**Decision:** block it at the root instead of skipping people later:
- one waitlist entry per user for the whole event. Changing section means losing your place;
- no hold while waiting (`ON_WAITLIST`);
- no joining the waitlist while holding (`ACTIVE_HOLD_EXISTS`);
- a confirmed booking blocks nothing.

## 7. The remaining gaps in the brief

**Decision:** seats released in a section that has a queue are never shown or sold as free, not even in the moment before the worker handles them. I said that putting them on sale would open a race that makes no sense, since people are already waiting.

**Decision:** if nobody in the queue fits, the seats go back on sale at once, as the brief says.

**Decision:** joining the waitlist is refused while the section has enough free seats (`SEATS_AVAILABLE`). If the seats are free, just hold them.

**Decision:** no limit on how many bookings one user can make.

**Decision:** a retry with the same Idempotency-Key does not count against the rate limit. Claude explained the real case first: the hold succeeded but the response was lost on the way back. My addition: the page keeps the selection and the key on the device, so a retry after a reload uses the same key.

**Decision:** live updates by server push through Redis, not polling. We want the design to scale from day one.

Claude then wrote `docs/ASSUMPTIONS.md` in English: for each point, what the brief says, what we decided, and why. It flagged four details it had added itself for me to approve:
- the rate limit counts every hold request in a sliding 60 seconds;
- a 429 is not stored as an idempotent response;
- an entry that does not fit is skipped and keeps its place;
- the names of the new error codes.

## 8. Task 01: foundation

Claude wrote the task for the first Claude Code session:
- reuse my dafa-store repo's layering, `CLAUDE.md`, skills and fast checks, without anything that belongs to Dafa as a product;
- migrations, seed, all services in Docker;
- health and event endpoints, and no feature logic yet.

Additions I asked for:
- **Decision:** library skills only if official from the library's maintainers. Community skills are listed in the report, not installed.
- **Decision:** every column with a fixed set of values is a native PostgreSQL enum with UPPERCASE values, so the types are centralised in the database, not only in code.

Claude added two notes to that instruction:
- the API must still return the brief's lowercase values, mapped in one place;
- the seat status a user sees is derived when read and never stored, because a stored copy is a second source of truth.

### Review of the Task 01 report

The agent asked six questions. Claude explained each in plain terms before I answered:
1. **Decision:** `/health` requires X-User-Id like every endpoint, because the brief says every request.
2. **Decision:** names in any script, handled by the standard: percent-encoded UTF-8, decoded by the API, and the 50-character limit counted after decoding.
3. The gap rule clarifications above.
4. **Decision:** leaving the waitlist returns 404 for an unknown or foreign entry and 409 for an entry that is not waiting. Rare, but handled.
5. **Decision:** in a section with no queue, the seats of an expired hold are free at once.
6. **Decision:** the `/me` booking shape is approved, and can change later if it causes problems.

**Correction (mine):** the agent's schema keeps the seat as the primary key of `hold_seats`, which is a strong R1 guarantee. Its trade-off was that once a hold ends and its seat rows are deleted, nobody can tell which seats it had. Claude explained the trade-off and proposed a separate history table. I rejected the extra write: thousands of small writes add up. **Decision:** record the seat ids on the hold's own row, in the same INSERT that creates it, immutable afterwards. Zero extra writes. `hold_seats` stays the only truth for who owns a seat now.

## 9. Task 02: shared core, before going parallel

Claude noticed two problems in running four agents at once:
- each would invent its own "is this seat free", its own hand-off to the workers and its own gap rule, and R1 and R7 would break in the gaps between them;
- they would all fight over the same Docker ports and database.

So a short task built the shared definitions once and made isolated stacks possible.

Answers to its questions:
- **Decision:** cancelling a hold whose time has passed returns `HOLD_NOT_ACTIVE`, the only code the brief lists for DELETE.
- **Decision:** build the per-user lock now, as a shared helper, so two parallel agents do not each build or forget it.
- **Decision:** a hold and someone else's waitlist join racing for the same freed seat: the first to commit wins. The queue did not exist when the seat was released.

## 10. Four sessions in parallel (Tasks 03a to 03d)

The four tasks: holds API (with T1, T4, T5), workers (with T2, T3), waitlist and `/me`, and the web page. Each ran in its own git worktree and isolated stack, and each merged to main itself.

**Decision (Claude's advice, which I took):** reasoning effort per task, not low everywhere:
- high for the workers and the holds API, because concurrency bugs pass ordinary testing;
- medium for the waitlist;
- low for the page.

**Decision:** session logs go in `docs/ai-sessions/`, plus a notes file of AI mistakes kept as they happen.

Reviews:
- **Workers asked:** when one release frees 6 seats and the queue is Ann (2) then Bob (4), does only Ann get an offer? **Decision:** keep offering in join order while entries fit. Putting Bob's 4 seats on sale while he waits contradicts the queue-first rule.
- **Waitlist:** `CLAUDE.md` said "never push, never touch main", copied from Dafa, which contradicted the tasks. **Decision:** fix the rule in `CLAUDE.md` itself, not by reminding each agent. Also recorded that the position returned at join time is a snapshot that can shift during a burst, while `/me` always gives the true position.
- **Holds:** **Decision:** every 400 comes before any 409. A request that is wrong in itself says so first.
- **Page:** it claimed the seats endpoint returned 404 without testing it, and admitted this when asked. **Decision:** screenshots with headless Playwright, kept in the repo as a rerunnable script, not via a browser extension.
- **Workers:** a pause of the workers during tests could outlive a killed test run, so the reviewers' load run would find no workers. **Decision:** the pause becomes a lease that expires by itself, and the load script resumes the workers first.

## 11. Full check, as a reviewer would

I cloned the repo fresh into another folder:
- `docker compose up --build` started everything;
- 138 integration tests passed, from the fresh clone too.

Claude spotted a reviewer risk: the tests and load script need Node 24 and pnpm 12 on the host. The final task will run them inside Docker.

I opened the page in two browsers: the update was instant.

## 12. Live updates, load script, UI polish (Tasks 04 to 06)

- **Correction (Claude's own mistake):** Task 04 said "live.ts is the only page file that changes". The agent showed that obeying this literally would make every push re-read all 500 seats for every viewer, which defeats the reason for push. **Decision:** allow a few lines of wiring in the page.
- **Load script, decision:**
  - all 1,000 users start within the first 5 seconds, like a sales opening. A 60-second spread produced almost no contention;
  - a user who sees fewer free seats than wanted still tries with what they saw. Only a user who sees the event sold out sends no hold.
- **UI polish:** Claude described the seat-picker pattern people already know from cinema and ticket apps: stage on top, a legend, seats that differ by mark and not only by colour, a sticky bottom bar with the countdown, and an offer banner. It used Tailwind and shadcn/ui, installed the official way.
  - **Decision:** notices never shift the seat grid;
  - **Decision:** a notice disappears once it is no longer true.
- **Live updates, lost publish:** if a process dies between its commit and its publish, open pages can show a stale seat until its next change. **Decision:** accept it and document it as a known limit, with a transactional outbox as the fix. The stale view is display-only: the database still refuses the seat.
  - **Correction (the agent corrected Claude):** Claude argued that with Redis down no request can commit. The agent pointed out that this is true only for creating a hold. Confirm, cancel and the waitlist still commit without Redis. The decision stands for a different reason the agent found: when Redis comes back, each API instance tells its viewers to re-read the full map.

## 13. Next: a black-box chaos test (my idea)

I wanted a real stress test that behaves like people, not tidy random users. The agent writing it should not see the system's code, so it cannot test only what it knows the system handles. **Decision:**
- a separate `pnpm load:chaos`, written black-box from the brief, `ASSUMPTIONS.md` and the contracts only;
- people who double-click, lose their network, refresh, walk away, confirm late, spam requests, use two tabs, and guess other people's ids;
- consistency checks during and after the run;
- the agent reports failures and does not fix them.

The brief's exact `pnpm load` stays as it is.

## 14. Repository check

Claude cloned the public repo and checked it:
- all tasks are merged and pushed;
- the latest commit had a misleading auto-generated message ("Refactor code structure…") on a commit that only added session logs. To be amended before anything else lands;
- one merged task branch was left on GitHub. To be deleted.

I fixed both: the commit message was amended before anything else landed, and the branch was deleted.

## 15. Chaos test results (Task 07)

The black-box chaos script ran three quick runs and one long run (12 minutes, so real 10-minute expiries and their offers happened). Every consistency check passed in every run, and no system bug was found.

To show that a pass was not hollow, the agent planted violations directly in the database after a run, and the checks caught them.

Its own mistakes, fixed in the script:
- 16 false alarms in the first run, from its own comparison logic;
- one check (two spellings of the same name) was silently skipped while the run still passed. The summary now says whether that check ran.

## 16. Reviewer experience and final docs (Task 08)

- **Decision:** the tests, the load script and the chaos script can run inside Docker, so a reviewer needs nothing but Docker. The host commands still work.
- The first fresh-clone run through the new Docker runner failed: the runner recreated the API containers as the tests started. The agent fixed the runner and reran everything on a new clone. All 149 tests, the load script and a quick chaos run passed.
- The agent wrote DESIGN.md and rewrote the README, including "Where the AI was wrong" with evidence from the history and the session logs.

---

## AI mistakes caught in this session

- **Claude (planning):** over-strict wording in Task 04, caught by the coding agent before it built anything.
- **Claude (planning):** wrong reasoning about Redis and lost publishes, corrected by the coding agent.
- **Coding agents:**
  - the "never push to main" rule copied from Dafa without adapting it;
  - nginx pinning all traffic to one API instance after a container was recreated;
  - an untested claim that an endpoint returned 404;
  - a deadlock in the first version of the workers, caught by a new test;
  - screenshot scenes that passed on the wrong error, and an error that was swallowed silently;
  - a test client in the dropped-connection test that waited for the wrong read;
  - 16 false alarms in the chaos script, and a check that was skipped silently while the run passed;
  - a Docker test runner that recreated the API containers as the tests started.