# Routing Desk

An operator console for assigning tasks to contributors. An automatic routing engine
proposes assignments in the background; a human operator watches the queue and steps in
when the automation is slow, silent, or wrong.

The engine is simulated: it usually answers in 5–20 seconds, and one request in five
never answers at all — with nothing to tell the two apart. The product is built around
that fact.

## Run it

Requires **Node 22.13 or newer** (it uses the built-in `node:sqlite`, so there is nothing
native to compile). Developed and tested on Node 24.

```
npm install
npm run dev
```

Open http://localhost:5173. The first start creates a local database and seeds it.

| command | what it does |
|---|---|
| `npm run dev` | API on 127.0.0.1:3001 and the web app on 5173 (Vite prints the address if that port is taken), both reloading on change |
| `npm test` | all tests; under a second, nothing to wait for |
| `npm run typecheck` | server and web |
| `npm run build` then `npm start` | one process serving the built app and the API on 127.0.0.1:3001 |
| `npm run reset` | deletes the local database; the next start reseeds it. Stop the server first |

`API_PORT` changes the API port (the dev proxy reads the same variable) and `DB_PATH` the
database file. Neither is needed.

## A five-minute tour

The seed leaves the desk mid-shift, so every part of the queue has something in it. The
dashed **Simulation** selector in the header scripts how the engine behaves for the *next*
routing request; it is the test rig, never the product.

1. **Unresolved routing.** "Forecast the Q1 cash runway" is high priority and scripted to
   never answer. About twenty seconds after first start it moves itself into *Needs attention*:
   "No answer for 0:25 · usual 0:05–0:20 · still listening". Open it: the card says what
   is known, what is not, and what each option would do.
2. **Routine.** Set Simulation to *Quick match*, click **New task**, create one. It
   routes, is offered, and waits. In the task's dashed Simulation box click **Accept** —
   that stands in for the contributor — then **Mark completed**.
3. **Intervening, and the answer that arrives late.** Set *Slow match* (answers after
   30 s) and create a task. Once it is overdue, **Offer to…** someone yourself. At 0:30 the
   engine's answer arrives anyway: it is recorded, changes nothing, and is shown as a
   suggestion — "Attempt 1 answered late and suggested …". The seeded task "Review the
   rebalancing proposal for the pension mandate" has this whole story in its timeline.
4. **Recovery.** "Audit the KYC refresh backlog" was declined. **Retry routing** is one
   click; the timeline shows the person who declined being left out. "Validate the Monte
   Carlo pricing model…" has nobody left to route to — mark Hannah Weiss available, or
   offer it to someone outside the specialty as an explicit override.
5. **Changing the roster.** On a contributor card, **Edit expertise** adds or removes a
   specialty with one click. **Download CSV** gives the roster as a spreadsheet; edit it in
   Excel and **Upload CSV…** to see exactly what would change before applying it.
6. **Restart.** Stop the server while something is routing and start it again. The
   in-flight request is marked lost and re-issued (or, if nobody is eligible any more, the
   task is handed to the operator), and the open page recovers by itself.

## How it works

Three actors change a task on their own clocks — the engine, the operator, the
contributor — plus restarts. A handful of rules make every ordering of them produce a
state the operator can read. They are set out in full, with the reasoning, in
[docs/DESIGN.md](docs/DESIGN.md); in brief:

- **One live request per task.** Only that request's answer can change the task. A retry,
  a manual offer or a cancel supersedes it. The engine cannot be cancelled, so a
  superseded request may still answer; the answer is recorded and ignored.
- **Silence is surfaced, never interpreted.** No timeout turns "pending" into "failed".
  "Overdue" is derived from the clock, not stored: the request is still live and will be
  applied if it answers. An unanswered offer is treated the same way.
- **The system acts on its own only when it knows.** The one automatic retry is after a
  restart, when an in-flight request is known to be unanswerable.
- **One transaction per transition, one writer.** The listening port is the lock: the
  server binds it before it seeds or reconciles, so a second server started by mistake
  exits without changing a task.
- **Operator commands are conditional on what the operator saw.** The task's version is
  captured when an action is *opened*. If the task changed meanwhile, nothing is applied
  and the operator is told what it is now.
- **Everything that happens is an event,** written as a sentence that carries the why.
- **Invariants live in the database:** partial unique indexes allow one pending request
  and one active assignment per task.

```
shared/   the API contract, queue classification, duration formatting
server/   database + transactions, the domain service (every transition), the
          simulated engine, roster import, HTTP and the event stream, the seed, boot
web/      the React app
seed/     roster.csv — the default roster, loaded on first start
docs/     DESIGN.md
```

## Decisions worth knowing about

| decision | why |
|---|---|
| No automatic retry of overdue requests | A timeout is a guess. The simulator gives overdue requests a slow tail (some answer at 20–45 s), so waiting is a real option and retrying discards a possibly good answer. The operator gets a flag and a one-click retry instead |
| Restart re-issues in-flight requests | The one case where the system *knows* the request is dead |
| A manual offer still has to be accepted | One acceptance path for both sources; routing is complete when a contributor accepts, whoever made the offer |
| Automatic routing never re-proposes someone who already held the task | Otherwise a re-route usually picks the same person again |
| Re-route is refused if it would strand a working assignment | It must not withdraw someone only to arrive at "no one to route to" |
| A stale picker is replaced, not redrawn | If the task changes while a picker is open, its choices would shift under the cursor |
| Availability and expertise edits affect new offers only | They never touch assignments already made, and never bump a task's version |
| The roster CSV is an import, not a database | The database is the single source of truth. An upload is previewed, all-or-nothing, and refused if the roster changed since the preview |
| People missing from an uploaded file are marked unavailable, not deleted | History refers to them |

## Assumptions

- **One project is one discipline.** Expertise means the sub-specialty within it — the way
  an electrical-engineering project splits into circuit design, PCB layout and firmware.
  This desk routes finance work across five specialties.
- **"Normally 5–20 seconds" is read literally.** Of the requests that answer, about one in
  ten takes 20–45 s. Without that tail, a request at 21 s would be known dead and "the
  operator cannot know" would be false.
- A contributor may hold several tasks; the engine prefers whoever holds fewest.
- One operator, one browser, one machine.

## Intentionally left out

- **Automatic retry of overdue requests.** One request in five hangs, so about one task in
  five needs at least one retry click — fine for making the dilemma visible, a rubber
  stamp at volume. A
  bounded, priority-aware retry is the first thing to add; the one-live-request rule means
  it is a policy on top of this model, not a change to it.
- Offer expiry, and contributor capacity limits.
- A contributor-facing app. Contributor responses come from the Simulation box.
- Sign-in and operator identities; events say "operator", not who.
- Editing a task after it is created; free-text operator notes.
- Running more than one server against one database.
- Search and paging. The roster and queue are sized for tens to hundreds of rows. For
  thousands, expertise would move from a JSON column to an indexed join table and the
  roster would need paging; the CSV round trip is already the spreadsheet view of it.

## Tests

The domain tests run against in-memory SQLite with a hand-driven engine: a test delivers
an engine answer by calling a function, so every race — an answer arriving after a manual
offer, two answers in reverse order, a restart mid-flight — is reproduced without waiting
or fake timers. (One test opens a real database file to check the on-disk path, and the
simulator's timer wrapper is tested with fake timers.) Database invariants are asserted after every domain
scenario. The simulator's timing is checked over ten thousand seeded draws.

## Notes

- In `npm run dev`, saving a server file restarts the API, and each restart re-issues
  in-flight requests (on Windows the watcher sometimes fires twice per save). That is the
  restart path working, not a fault; it is why attempt numbers climb while developing.
- If you pull a change that alters the list of expertise areas, run `npm run reset`: the
  database's constraints are created with the tables.
- The default roster in `seed/roster.csv` can be edited before first start. If a seeded
  story needs someone the file no longer has, that story is skipped with one log line.
