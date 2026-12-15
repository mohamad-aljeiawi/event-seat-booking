# Assumptions and Product Decisions

This document sits next to the original task (`TASK.md`). The task says: "If something is unclear, make a reasonable assumption and write it in your README." Every point below is either a gap in the task, an ambiguity in its wording, or a deliberate product decision. Each one states what the task says, what we decided, and why.

Where a decision adds behaviour the task does not mention, it only **adds** to the API. Every endpoint, field and error code in the task stays exactly as written.

---

## 1. Holding seats

### 1.1 No isolated single seat may be left in a row

**Task says:** A user selects 1 to 6 seats. The task puts no rule on the shape of the selection.

**Decision:** A hold is rejected if it would leave a single free seat isolated in a row. An isolated seat is a free seat whose two neighbours in the same row are taken (held or booked) or are the end of the row.

- Filling an existing gap is always allowed. Taking the isolated seat itself helps the venue.
- The rule applies only to seats a user picks by hand. It does not apply to:
  - seats released by an expiry or a cancel: a gap left that way is normal, not abuse;
  - waitlist offers: the system picks those seats itself and prefers adjacent seats (see 2.6).
- The check runs inside the same database transaction as the hold, with the affected rows locked. Two holds can each be valid alone and still create an isolated seat together if they run at the same moment. Locking the row prevents that.
- Rejection: `409 SEAT_GAP`, with `"isolated": [seat ids]` listing the seats that would be left alone.

**Why:** Without this rule, one user (or a bot) can pick scattered seats and leave single seats all over the venue that almost nobody will buy. The venue loses real sales. This is a known rule in ticketing systems. We chose the "no isolated seat" form over "all seats must be consecutive in one row", because the strict form also blocks normal cases, such as a family that wants 4 seats when no row has 4 free seats in a line.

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
- If the section has no waiting entries, the released seats are free at once.

**Why:** Without this, there is a window of a second or two after a release in which a new buyer can take seats that belong to the queue. That buyer would win a race the queue was meant to prevent, and the person who waited would lose their turn. Holding the seats back keeps the order of the queue fair.

### 2.6 Which seats an offer gets

**Task says:** The first waiting entry whose count fits the free seats in that section gets seats next to each other in one row when possible, otherwise any free seats in the section.

**Decision:**

- **"Fits"** means the entry's count is at most the number of free seats **in the whole section**: the seats just released plus any seats that were already free. This is the literal wording of R7. The person who waited comes before anyone who arrives now.
- Entries are checked in the order they joined. Entries whose count does not fit are skipped and keep their place in the queue.
- **"Next to each other"** means horizontally: the same row, consecutive seat numbers (for example row 4, seats 5, 6, 7). Seats above each other in different rows are not adjacent.
- Search order: rows 1 to 10, lowest seat numbers first. The first run of `count` consecutive free seats is used.
- If no row has such a run, the offer takes any free seats in the section, nearest rows and lowest numbers first.
- Each released seat goes to at most one entry, and each entry gets at most one offer (R7).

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

---

## 3. Requests

### 3.1 Rate limit

**Task says:** At most 10 hold requests per user per minute, counted across all API instances. Over the limit, answer 429 with a `Retry-After` header.

**Decision:**

- The counter lives in Redis, so both API instances share it.
- Every hold request counts, whether it succeeds or fails (`409`, `400`, and so on). The limit protects the system from load, and a failed request costs the system work too.
- The window is a sliding 60 seconds. `Retry-After` is the number of whole seconds until the oldest counted request leaves the window.

### 3.2 Idempotency replays do not count against the rate limit

**Decision:** A request repeated with the same `Idempotency-Key` returns the stored first response and does **not** count against the rate limit. A `429` response is not stored as the "first response", because the request was never processed.

**Why:** A replay is the same request, not a new one. The key exists so a client can retry safely, for example when the hold was created but the response was lost on the way back. Counting the retry would punish exactly the user the key is meant to help.

### 3.3 The page keeps the selection and the key on the device

**Decision:** When the user presses Hold or Confirm, the page saves the selected seats and the `Idempotency-Key` in local storage before sending. After a lost connection or a page reload, a retry uses the same key.

**Why:** If the hold was created but the response never arrived, the retry gets back the original `201` and the hold, instead of `ACTIVE_HOLD_EXISTS` with the user not knowing they already hold seats.

---

## 4. Live updates

**Task says:** Seat statuses update within 2 seconds. Polling, server-sent events or websockets: your choice.

**Decision:** The server pushes changes to the page. Every seat change is published through Redis, so a page connected to either API instance receives changes made through the other.

**Why:** We want the design to scale from day one. Polling every second from every open page multiplies load with the number of viewers, which is exactly the problem at 200,000 people. With push, the cost grows with the number of changes instead.

---

## 5. New error codes

All are additions. The task's codes are unchanged.

| Code | Status | Endpoint | When |
|---|---|---|---|
| `SEAT_GAP` | 409 | `POST /events/:eventId/holds` | The hold would leave an isolated single seat in a row. Lists `"isolated"`. |
| `ON_WAITLIST` | 409 | `POST /events/:eventId/holds` | The user has a waiting waitlist entry. |
| `SEATS_AVAILABLE` | 409 | `POST /events/:eventId/waitlist` | The section has enough free seats to hold directly. |
| `ACTIVE_HOLD_EXISTS` | 409 | `POST /events/:eventId/waitlist` | The user has an active hold (task code, reused). |
| `ALREADY_ON_WAITLIST` | 409 | `POST /events/:eventId/waitlist` | The user already has a waiting entry anywhere in the event (task code, wider scope). |
