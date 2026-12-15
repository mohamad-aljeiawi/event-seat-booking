# Assumptions and Product Decisions

This document sits next to the original task (`TASK.md`). The task says: "If something is unclear, make a reasonable assumption and write it in your README." Every point below is either a gap in the task, an ambiguity in its wording, or a deliberate product decision. Each one states what the task says, what we decided, and why.

Where a decision adds behaviour the task does not mention, it only **adds** to the API. Every endpoint, field and error code in the task stays exactly as written.

---

## 1. Holding seats

### 1.1 A hold may not create a new isolated single seat

**Task says:** A user selects 1 to 6 seats. The task puts no rule on the shape of the selection.

**Decision:** A hold is rejected if it creates a new isolated seat anywhere in a row it touches. An isolated seat is a free seat whose two neighbours in the same row are taken (held or booked) or are the end of the row.

- **New** means isolated after the hold but not before it. An isolated seat that already exists in the row does not block a hold that creates no new one. Taking an isolated seat itself is always allowed: it helps the venue.
- **Exception, a free run of exactly 2 seats:** taking one of them is allowed, even though the other is then left alone.
- **Example:** in a free run of 3 seats (2, 3, 4) between taken seats, taking seat 3 leaves 2 and 4 isolated, so it is rejected. Taking 2 or 4 is allowed, because it leaves 2 adjacent seats for someone else. Taking all three is allowed.
- Free and taken are read as everyone sees the map at that moment: seats held back for the queue (2.5) count as taken, and seats of an expired hold in a section with no queue count as free.
- Rejection: `409 SEAT_GAP`, with `"isolated"`, the seats the hold would leave alone, and `"alternatives"`. Alternatives come from the **same row and section** as the selected seats that create the isolation, never from another row: up to 3 blocks of seats next to each other in that row, as many as the selection takes in that row, that are free and break no part of this rule, closest to the selected seats first. If the hold breaks the rule in more than one row, each of those rows gets its own alternatives (rows in order; each block names its row in its seat ids). For a request of `B-4-3` in the example above: `"alternatives": [["B-4-2"], ["B-4-4"]]`. The page shows them ("take 2 or 4 instead of 3") and lets the user take one in a click, in place of the selected seats of that row (owner, 2026-12-15).
- The rule applies only to seats a user picks by hand. It does not apply to:
  - seats released by an expiry or a cancel: a gap left that way is normal, not abuse;
  - waitlist offers: the system picks those seats itself and prefers adjacent seats (see 2.6).
- The check runs inside the same database transaction as the hold, with the affected rows locked. Two holds can each be valid alone and still create an isolated seat together if they run at the same moment. Locking the row prevents that.

**Why:** Without this rule, one user (or a bot) can pick scattered seats and leave single seats all over the venue that almost nobody will buy. The venue loses real sales. This is a known rule in ticketing systems. We chose "no new isolated seat" over "all seats must be consecutive in one row", because the strict form also blocks normal cases, such as a family that wants 4 seats when no row has 4 free seats in a line. Only new isolated seats count, so a gap someone else left never blocks a buyer who makes it no worse. A pair is the exception because it can only ever become one single seat: refusing a buyer who wants one seat of it would leave both unsold. The alternatives turn a refusal into a choice the user can take at once, in the spirit of 1.2.

**Effect on the load script:** The load script picks 1 to 4 random free seats, as the task requires. Some of those requests will be rejected with `SEAT_GAP`, and they show up under that code in the "failed requests by error code" output. This is expected, not a fault.

### 1.2 What the page offers when a hold fails

**Task says:** Show a clear message for every error code.

**Decision:** When a hold fails because seats are taken (`SEAT_UNAVAILABLE`), the page offers one of two actions, depending on the section:

- **The section still has enough free seats:** "Hold available seats instead", with a suggested set of adjacent free seats. Joining the waitlist is not offered (see 2.3).
- **The section does not have enough free seats:** "Join the waitlist for this section", with the same number of seats the user selected.

**Why:** The user should never hit a dead end. They either get seats now or a place in the queue.

### 1.3 No limit on total bookings per user

**Task says:** A hold has at most 6 seats, and a user has at most one active hold. Nothing limits how many bookings a user can make.

**Decision:** No limit. A user can confirm a hold, then hold and confirm again, as many times as they like.

**Why:** The task does not ask for it, and a buyer who wants many seats is free to buy them. A per-user total limit is listed under "what we would do next" as protection against resellers.

### 1.4 Cancelling a hold whose time has passed

**Task says:** `DELETE /holds/:holdId` answers `204`, `404 HOLD_NOT_FOUND` or `409 HOLD_NOT_ACTIVE`. It does not say what happens to a hold whose `expiresAt` has passed but that no worker has marked expired yet.

**Decision:** `409 HOLD_NOT_ACTIVE`, the code the task lists for this endpoint. Nothing changes. Confirming the same hold answers `409 HOLD_EXPIRED`, as the task lists for confirm (owner, 2026-12-15).

**Why:** A hold is expired the moment the database clock passes `expiresAt` (2.5), whether or not a worker has marked it yet, so it is no longer active. There is nothing left to cancel: its seats are already free, or held back for the queue.

---

## 2. Waitlist and offers

### 2.1 How a waitlist entry works

**Task says:** A user asks for N seats (1 to 6) in one section. When seats are released, the first waiting entry that fits gets an offer: a new 10-minute hold.

**Our reading:** The user chooses a **section and a count**, never specific seats. When an offer is made, the system chooses the seats and holds them in the user's name. The user sees them as "mine" on the map, gets a notice with a countdown, and then:

- presses **Confirm**: the seats become a booking;
- presses **Cancel**: the seats are released at once and go to the next person in the queue;
- does nothing: the offer expires after 10 minutes and the seats go to the next person.

### 2.2 One waitlist entry per user for the whole event

**Task says:** One waiting entry per user per section (`ALREADY_ON_WAITLIST`).

**Decision:** Stricter: one waiting entry per user for the **whole event**. To move to another section, the user cancels their entry and joins the new section at the back of its queue. A second entry is rejected with the task's own code, `409 ALREADY_ON_WAITLIST`, with a message that says so.

**Why:** If a user could wait in two sections, seats could be released in both at the same moment. The user would then get two offers, which means two active holds, which breaks R2. One entry per event makes that impossible.

### 2.3 No joining the waitlist while the section has enough free seats

**Task says:** Nothing.

**Decision:** Joining the waitlist for a section that has at least `count` free seats is rejected with `409 SEATS_AVAILABLE`. The page tells the user to hold the free seats directly.

**Why:** The waitlist exists for a full section. If the seats are free, the user should just take them.

### 2.4 Waiting and holding never happen at the same time

**Task says:** A user has at most one active hold (R2). Nothing about holding while waiting.

**Decision:**

- A user with a `waiting` entry cannot create a hold: `409 ON_WAITLIST` ("leave the waitlist first").
- A user with an active hold cannot join the waitlist: `409 ACTIVE_HOLD_EXISTS` ("confirm or cancel your hold first"), reusing the task's code.
- A **booking** blocks nothing. A user who already has a booking can hold again or join the waitlist.

**Why:** If a user could hold seats while waiting, their turn could come while they still hold other seats. An offer at that moment would give them two active holds and break R2. The only options would be to skip them, drop them, or keep the released seats waiting for them. Blocking the situation at the start removes the problem: when a user's turn comes, the offer can always be made. Nobody can hold seats in two places.

### 2.5 Released seats in a section with a queue are never put on sale first

**Task says:** Released seats go first to the waitlist, otherwise back on sale (R7). The task does not say what happens in the gap between the release and the worker's decision.

**Decision:**

- A hold is expired the moment the database clock passes its `expiresAt`, even if no worker has processed it yet. Confirm rejects it from that moment (R4, R5).
- If the section has at least one `waiting` entry, the released seats **are not shown or sold as free** until the worker has handled them. They stay unavailable (shown as `held` to everyone) until they either become an offer or go back on sale.
- If the section has no waiting entries, the released seats are free at once: from the moment the database clock passes `expiresAt`, before any worker runs. The seat map shows them `free`, and a new hold may take them; that hold's own transaction releases the expired hold's claim on them first. No worker is needed for a seat to go back on sale.
- **A hold and a waitlist join at the same moment, on a section with no queue:** the first to commit wins. If the hold commits first, the buyer keeps the seats. If the join commits first, the seats are held back for the queue from then on (owner, 2026-12-15).

**Why:** Without this, there is a window of a second or two after a release in which a new buyer can take seats that belong to the queue. That buyer would win a race the queue was meant to prevent, and the person who waited would lose their turn. Holding the seats back keeps the order of the queue fair. In the race between a hold and a join, the buyer who commits first takes nobody's turn: the queue did not exist at the moment the seats were released, so they were free for anyone.

### 2.6 Which seats an offer gets

**Task says:** The first waiting entry whose count fits the free seats in that section gets seats next to each other in one row when possible, otherwise any free seats in the section.

**Decision:**

- **"Fits"** means the entry's count is at most the number of free seats **in the whole section**: the seats just released plus any seats that were already free. This is the literal wording of R7. The person who waited comes before anyone who arrives now.
- Entries are checked in the order they joined. Entries whose count does not fit are skipped and keep their place in the queue.
- **"Next to each other"** means horizontally: the same row, consecutive seat numbers (for example row 4, seats 5, 6, 7). Seats above each other in different rows are not adjacent.
- Search order: rows 1 to 10, lowest seat numbers first. The first run of `count` consecutive free seats is used.
- If no row has such a run, the offer takes any free seats in the section, nearest rows and lowest numbers first.
- Each released seat goes to at most one entry, and each entry gets at most one offer (R7).
- **One release can produce several offers, in join order.** After an offer, the next entries are checked against the free seats that are left, and every entry that still fits gets its own offer. Only the seats nobody fits go back on sale. Example: 6 seats are released in B and the queue is Ann (2), then Bob (4): Ann is offered 2 and Bob 4 (owner, 2026-12-15).

**Why:** Released seats never go on sale while someone in the queue still fits them. Stopping after the first offer would put the rest on sale to anyone who arrives now, ahead of the people who waited.

### 2.7 When nobody in the queue fits

**Task says:** If no entry fits, the seats go back on sale.

**Decision:** Exactly as written: the seats go back on sale at once. They are not kept for the queue until enough seats gather.

**Why:** This is the literal rule, and keeping seats back could lock them forever if no other seats are released.

### 2.8 One offer, then the user leaves the queue

**Task says:** Each entry gets at most one offer.

**Decision:** After an offer, the entry is `offered` for good, whatever the user does (confirm, cancel or let it expire). It never goes back to `waiting`. A user who still wants seats holds them directly or joins the queue again, at the back.

**Why:** It matches "at most one offer", and a user who does not answer should not block the people behind them a second time.

### 2.9 Position

`position` is the entry's place among the `waiting` entries of its section, counted by join time, starting at 1. It is calculated when read, so it moves up as people ahead of the user leave the queue.

Once an entry no longer waits (`offered` or `cancelled`), its `position` is `null`: it has no place in the queue any more.

- **The position in a join's `201`** is a snapshot, read right after the join commits. During a burst of simultaneous joins it can be off by a few places, because an entry that joined earlier may still be committing. `GET /me` always returns the true position (owner, 2026-12-15).
- **`GET /me` lists every entry of the user**, `offered` and `cancelled` ones included, in the order they joined, with `position: null` for those (owner, 2026-12-15).

**Why:** Counting the queue again under a lock on every join would slow every join to report a number that changes anyway as soon as anyone leaves. The page reads `GET /me` to show the position. Ended entries stay in the list so the user can see what happened to each one: an offer they received, or an entry they left.

### 2.10 Leaving the waitlist

**Task says:** `DELETE /waitlist/:entryId → 204`. Nothing about other cases.

**Decision:**

- The user's own `waiting` entry: `204`, and the entry becomes `cancelled`.
- An unknown entry, or another user's entry: `404 WAITLIST_ENTRY_NOT_FOUND`.
- An entry that is already `offered` or `cancelled`: `409 WAITLIST_ENTRY_NOT_ACTIVE`. An offer is a hold: the user cancels it with `DELETE /holds/:holdId`.
- These cases are rare (a second tab, a double click, an offer that arrives as the user leaves), but the API answers each clearly and the page handles both: it refreshes the user's waitlist and shows the message.

**Why:** It mirrors `DELETE /holds/:holdId` (`404 HOLD_NOT_FOUND`, `409 HOLD_NOT_ACTIVE`). Another user's entry answers 404, as the task does for holds, so the API never reveals that someone else's entry exists.

## 3. Requests

### 3.1 Rate limit

**Task says:** At most 10 hold requests per user per minute, counted across all API instances. Over the limit, answer 429 with a `Retry-After` header.

**Decision:**

- The counter lives in Redis, so both API instances share it.
- Every hold request counts, whether it succeeds or fails (`409`, `400`, and so on). The limit protects the system from load, and a failed request costs the system work too.
- The window is a sliding 60 seconds. `Retry-After` is the number of whole seconds until the oldest counted request leaves the window.

### 3.2 Idempotency replays do not count against the rate limit

**Decision:** A request repeated with the same `Idempotency-Key` returns the stored first response and does **not** count against the rate limit. A `429` response is not stored as the "first response", because the request was never processed.

- The first response is replayed whatever it was, a refusal (`409`, `404`, `400`) included, even if the request would succeed now. A `429`, a `422` and an unexpected `500` are not stored: the request did not run, was another request, or failed and may be retried.
- The same key with another body, another event, another hold or on the other endpoint is another request: `422 IDEMPOTENCY_KEY_REUSED`. A `422` counts against the rate limit like any hold request.

**Why:** A replay is the same request, not a new one. The key exists so a client can retry safely, for example when the hold was created but the response was lost on the way back. Counting the retry would punish exactly the user the key is meant to help.

### 3.3 The page keeps the selection and the key on the device

**Decision:** When the user presses Hold or Confirm, the page saves the selected seats and the `Idempotency-Key` in local storage before sending. After a lost connection or a page reload, a retry uses the same key.

**Why:** If the hold was created but the response never arrived, the retry gets back the original `201` and the hold, instead of `ACTIVE_HOLD_EXISTS` with the user not knowing they already hold seats.

---

### 3.4 X-User-Id on every request, `/health` included

**Task says:** "Every request needs the X-User-Id header", and lists `GET /health` among the endpoints.

**Decision:** `GET /health` requires `X-User-Id` like every other endpoint, and answers `400 INVALID_REQUEST` without it. Everything that calls it sends one: the Docker health checks (`X-User-Id: healthcheck`), the tests and the load script.

**Why:** The task says every request, and we follow the task.

### 3.5 Names in any script

**Task says:** X-User-Id is any non-empty string up to 50 characters, and the page sends the user's name as X-User-Id.

**Decision:**

- The page sends the name as UTF-8, percent-encoded as RFC 3986 asks (what `encodeURIComponent` does): `محمد` is sent as `%D9%85%D8%AD%D9%85%D8%AF`. The API decodes it, and the decoded value is the user id everywhere.
- The limit of 1 to 50 characters applies to the decoded value, counted as Unicode characters: 50 Arabic letters are allowed, 51 are not.
- A value that is not valid percent-encoding answers `400 INVALID_REQUEST`: a broken `%` sequence (`%ZZ`, `100%`), bytes that are not valid UTF-8, a decoded control character, or raw non-ASCII bytes that were not encoded.
- English, Arabic and any other script round-trip exactly, with no normalization: `José` with a precomposed `é` and `José` with a combining accent are two different users. Plain ASCII without `%` is unchanged by decoding, so `alice` still works as it is.

**Why:** A browser refuses to send a header with characters outside ISO-8859-1, so an Arabic name sent as it is would never leave the page. Percent-encoding UTF-8 is the standard way to carry any text in an ASCII field. Counting decoded characters keeps the task's limit about the name, not about its encoding.

### 3.6 Bookings in `GET /me`

**Task says:** `"bookings": [...]`, with no shape.

**Decision:** Each booking is `{ "bookingId", "seatIds", "bookedAt" }`, with `bookedAt` in UTC, ISO 8601.

**Why:** The page lists the user's confirmed seats; the id and the time make each booking identifiable.

### 3.7 The page asks for the name first

**Task says:** The page has a field for the user's name, sent as X-User-Id. Every request needs that header.

**Decision:** The page shows the event (read by its own server) and the name field. The seat map, the hold, the waitlist and the bookings appear once a name is entered. The page never sends a request on its own behalf under a made-up name (owner, 2026-12-15).

**Why:** Every request needs X-User-Id (3.4), and the seat map itself depends on who asks: a seat the viewer holds is `mine`. A map read under a placeholder name would show the viewer's own seats as `held`, and would count requests for a user who does not exist.

## 4. Live updates

**Task says:** Seat statuses update within 2 seconds. Polling, server-sent events or websockets: your choice.

**Decision:** The server pushes changes to the page. Every seat change is published through Redis, so a page connected to either API instance receives changes made through the other.

- **Transport: server-sent events read with `fetch`, not `EventSource`.** The page opens `GET /events/:eventId/live` with `fetch` and reads the `text/event-stream` body as it arrives. The browser's `EventSource` (and its `WebSocket`) cannot send a custom header, and the brief requires `X-User-Id` on every request: with `fetch` it is a real header, percent-encoded as on every other request (3.5). The user id is never put in the URL.
- **What the page receives:** the seats that changed, each with the status as this viewer sees it (`mine` included); a notice that the viewer's own hold, offer or waitlist entry changed, on which it re-reads `GET /me` (a waitlist offer appears with its countdown this way); and a notice that a section's queue moved, on which a viewer waiting in that section re-reads its position.
- **Reconnecting:** when the connection drops, the page shows "Reconnecting…" and connects again by itself, waiting a little longer after each failure. On every connection, the first one included, it re-reads the whole seat map and its own state once, so no change made while it was away is missed.
- **No polling.** The page sends no request on a timer.

**Why:** We want the design to scale from day one. Polling every second from every open page multiplies load with the number of viewers, which is exactly the problem at 200,000 people. With push, the cost grows with the number of changes instead. Among the push transports a browser offers, only a `fetch` stream can carry `X-User-Id` the way the brief requires (`docs/decisions/live-updates.md`).

---

## 5. New error codes

All are additions. The task's codes are unchanged. This table is the one place that lists every code the task does not.

| Code | Status | Endpoint | When |
|---|---|---|---|
| `SEAT_GAP` | 409 | `POST /events/:eventId/holds` | The hold would create a new isolated single seat in a row (1.1). Lists `"isolated"` and `"alternatives"`. |
| `ON_WAITLIST` | 409 | `POST /events/:eventId/holds` | The user has a waiting waitlist entry. |
| `SEATS_AVAILABLE` | 409 | `POST /events/:eventId/waitlist` | The section has enough free seats to hold directly. |
| `ACTIVE_HOLD_EXISTS` | 409 | `POST /events/:eventId/waitlist` | The user has an active hold (task code, reused). |
| `ALREADY_ON_WAITLIST` | 409 | `POST /events/:eventId/waitlist` | The user already has a waiting entry anywhere in the event (task code, wider scope). |
| `WAITLIST_ENTRY_NOT_FOUND` | 404 | `DELETE /waitlist/:entryId` | The entry does not exist, or belongs to another user (2.10). |
| `WAITLIST_ENTRY_NOT_ACTIVE` | 409 | `DELETE /waitlist/:entryId` | The entry is already offered or cancelled (2.10). |
| `EVENT_NOT_FOUND` | 404 | every `/events/:eventId/...` endpoint | No event has this id. An id that is not a UUID is not found either, not `INVALID_REQUEST`. |
| `NOT_FOUND` | 404 | any | No endpoint has this method and path. |
| `INTERNAL_ERROR` | 500 | any | An unexpected failure on the server. The message says nothing about the cause; the server logs it. |

---

## 6. The load script

### 6.1 All 1,000 users start within the first 5 seconds

**Task says:** 1,000 simulated users start within the same minute.

**Decision:** By default every user starts at a random moment within the first 5 seconds of the run: a sales-opening burst, still within the same minute. `pnpm load --window <seconds>` spreads them over a longer window (up to 60), and the output prints the window used (owner, 2026-12-15).

**Why:** The brief's situation is many people trying to get the same seats at the same moment. Spread over 60 seconds, the 500 seats sell gradually and few requests ever race; a burst is the case that tests R1 and the response times.

### 6.2 A user who sees fewer free seats than they wanted takes what is left

**Task says:** Each user tries to hold 1 to 4 random free seats.

**Decision:** A user who sees fewer free seats than the count they drew picks randomly from the free seats they saw, up to that count. Only a user who sees no free seat at all sends no hold; the report counts them as "found the event sold out" (owner, 2026-12-15).

**Why:** A real buyer facing an almost sold-out map takes the seats that are left rather than giving up. Skipping them would hide the last, most contended seats from the test.
