# Routing Desk — design

A small operator console for assigning tasks to contributors. An automatic routing
engine proposes assignments in the background; a human operator watches the queue and
steps in when the automation is slow, silent, or wrong.

This is the design the code is built from. §12 lists what changed after the first draft
was reviewed, and why.

---

## 1. The problem in one paragraph

Three independent actors change a task, on their own clocks:

- the **engine** — usually answers a routing request after 5–20 s, or (20% of the time) never,
  with no signal distinguishing "slow" from "never";
- the **operator** — may intervene at any moment, including while a request is pending;
- the **contributor** — accepts, declines, or drops an offered assignment.

Everything hard about this problem is an ordering problem between those three, plus
process restarts. The design is a handful of rules that make every ordering produce a
state the operator can read and act on.

## 2. Rules

**R1 — Fencing: one live request per task.**
A task has at most one `pending` routing request. Only that request's answer can change
the task. Any action that moves the task on (retry, manual offer, cancel) *supersedes*
it. The engine cannot be cancelled, so a superseded request may still answer later; that
answer is recorded ("attempt 1 answered 0:07 after being superseded: suggested Lee —
ignored") and changes nothing. It is, however, shown to the operator as a suggestion the
next time they have to decide.

**R2 — Silence is surfaced, never interpreted.**
No timeout converts "pending" into "failed". A pending request stays pending — and will
be applied if it answers — until an explicit actor supersedes it. The UI shows elapsed
time against the engine's usual 5–20 s window; past 20 s the request is **overdue**,
which is a statement about elapsed time, not about its fate. The same rule covers
contributors: an unanswered offer never expires, but after two minutes (or if the
contributor is marked unavailable) it is pulled into the attention queue. "Overdue" and
"unanswered" are *derived from timestamps*, not stored states, because the underlying
fact has not changed.

**R3 — The system acts on its own only when it knows.**
The only automatic retry is after a restart: a request that was in flight when the
process died is *known* to be unanswerable (the in-process wait is gone), so the boot
reconciler marks it `lost` and re-issues it. If nobody is eligible any more, the task goes
to the operator instead. Every situation that would need a guess
(overdue request, declined offer, no match) goes to the operator with context and a
one-click option.

**R4 — One transaction per transition, single writer.**
Every state change (task + request + assignment + event rows) is one synchronous SQLite
transaction in one process. Nothing interleaves inside a transition, so races reduce to
the *order* of whole transitions, which R1 and R5 resolve. Side effects (handing a
request to the engine, notifying browsers) run only after commit. The listening port is
the single-writer lock: the server binds it before it seeds or reconciles, so a second server started by mistake
exits without changing a task. (Opening the file and ensuring the schema exists happen
before the bind; both are idempotent.)

**R5 — Operator commands are conditional on what the operator saw.**
Each task carries a `version`. The UI captures it when the operator *opens* an action
(a picker or a confirmation), not when they submit it. If the task changed in between —
say the engine answered while they were choosing — the server rejects with
`409 version_conflict`, the UI says what changed, and the operator re-confirms. Nothing
is silently overwritten in either direction.

**R6 — Everything that happens is an event.**
An append-only `task_events` table records every transition and every ignored input,
with actor, a complete human-readable sentence, and structured data. Messages carry the
*why* as well as the *what* ("Retried by operator after 0:42 with no answer (usual
0:05–0:20)"). Changes to contributors — availability, expertise, a roster upload — are
events too (with no task). The task timeline and the activity feed are views of this
table.

**R7 — Invariants live in the database.**
Partial unique indexes enforce "at most one active assignment per task" and "at most one
pending request per task". There are no "current" pointers on the task to drift out of
step: the current request *is* the pending row, the active assignment *is* the
offered/accepted row.

## 3. Model

**Assumption — one project, one discipline.** A project is one discipline, and a
contributor's expertise is their sub-specialty within it — the way an
electrical-engineering project splits into circuit design, PCB layout and firmware rather
than spanning unrelated fields. This desk routes finance work, so the areas are corporate
finance, investment management, financial planning, banking and financial engineering.
The list lives in one place (`EXPERTISE_AREAS` in `shared/types.ts`); the database CHECK,
the request validation and the roster file's columns are all derived from it.

### Task
`id, title, description, expertise, priority (low|normal|high), status,
attention_reason, attention_detail, version, created_at, updated_at`

| status | meaning |
|---|---|
| `routing` | a routing request is pending with the engine |
| `offered` | an assignment has been offered to a contributor; awaiting their response |
| `assigned` | the contributor accepted; routing is complete |
| `needs_attention` | automation stopped; an operator decision is needed |
| `completed` | work done (terminal) |
| `cancelled` | cancelled by the operator (terminal) |

There is no draft status: creating a task submits it.

`attention_reason` (only when `needs_attention`):

| reason | meaning |
|---|---|
| `no_candidates` | nobody eligible existed, so the engine was not called |
| `no_match` | the engine answered "no match" |
| `stale_match` | the engine picked someone who could no longer be offered the task when it answered: marked unavailable, no longer holding the expertise, or not among the candidates it was sent |
| `declined` | the contributor declined the offer |
| `assignment_failed` | the offer or accepted assignment failed before work began |

`attention_detail` is the one-line explanation, written when the task stopped. It is shown
as written for every reason but one. "No one to route to" describes the roster, and the
roster moves on without the task — so for `no_candidates` the read model composes the
line from who is eligible *now*: the current exclusions, or, once someone has become
eligible, "No one was eligible when routing was last tried. Eligible now: Hannah Weiss."
The stored column and the events keep the original wording; they are history.

`version` increments on every applied transition — everything in §4 except an ignored
late result. `updated_at` is the time of the last version bump. A change to a contributor
is not a transition of any task and bumps no task's version.

### Routing request
`id, task_id, attempt (1..n), status, trigger (submit|reroute|restart_reissue), scenario,
candidates (json), excluded (json, with reasons), started_at, returned_at,
outcome (match|no_match|null), selected_contributor_id, closed_at, closed_reason`

| status | meaning |
|---|---|
| `pending` | live; waiting on the engine |
| `applied` | answered while live, and acted on (an offer, or `no_match`) |
| `rejected_stale` | answered while live, but the selected contributor was no longer valid |
| `superseded` | no longer live (`closed_reason` = `manual_assignment` \| `rerouted` \| `cancelled`). If the engine answers later, `returned_at` / `outcome` / `selected_contributor_id` are filled in — that is a *late result* |
| `lost` | in flight during a restart (`closed_reason = server_restart`) |

### Assignment
`id, task_id, contributor_id, source (engine|operator), request_id, status, reason,
expertise_override, created_at, responded_at, ended_at`

`offered` → `accepted` → `completed`, or `declined` / `failed` / `withdrawn`.
Active = `offered | accepted`.

`expertise_override` — the contributor did not have the task's expertise *when the offer
was made* — is stored on the row, not derived. A contributor's expertise can be edited
afterwards, and that must not turn an old matching offer into an override or the reverse.
Engine offers are never overrides; apply-time validation has just checked.

### Contributor
`id, name, expertise[] (json, 1–5 areas, in the vocabulary's order), available`. Derived:
`activeLoad` = number of active assignments. There is no capacity limit; a contributor
may hold several tasks.

`available` and `expertise` are both editable, and both follow one rule: they gate *new*
offers only. An edit never touches an assignment already made or a request in flight,
re-routes nothing, and bumps no task version. What it does change is who the next routing
request is sent to, who the offer picker marks as matching, and whether a pending
request's pick is still valid when the answer arrives (§4, apply-time validation).

Contributors are never deleted: assignments and events refer to them. Someone who leaves
is marked unavailable.

### Roster version
One counter in a one-row `meta` table, bumped by *every* contributor change — an
availability toggle, an expertise edit, each change an upload makes. It is to the roster
what `version` is to a task: a roster upload is conditional on the roster the operator
previewed against (R5).

### Event
`id, task_id (nullable), at, actor (operator|engine|contributor|system), type, message,
data (json), request_id, assignment_id`

## 4. Transitions

| trigger | allowed from | effect |
|---|---|---|
| operator **create** | — | insert task, then *start routing* |
| operator **re-route** | `routing`, `offered`, `assigned`, `needs_attention` | supersede pending request, withdraw active assignment, *start routing* |
| operator **offer to (contributor)** | `routing`, `offered`, `assigned`, `needs_attention` | supersede pending request, withdraw active assignment, create `offered` assignment (source = operator) → `offered` |
| operator **cancel** | any non-terminal | supersede, withdraw → `cancelled` |
| operator **complete** | `assigned` | assignment `completed` → `completed` |
| contributor **accept** | assignment `offered` | assignment `accepted` → task `assigned` |
| contributor **decline(reason)** | assignment `offered` | assignment `declined` → `needs_attention(declined)` |
| assignment **fail(reason)** | assignment `offered` or `accepted` | assignment `failed` → `needs_attention(assignment_failed)` |
| engine **answer**, request still `pending` | `routing` | match and still valid → request `applied`, offer created → `offered`; `no_match` → request `applied` → `needs_attention(no_match)`; match but invalid → request `rejected_stale` → `needs_attention(stale_match)` |
| engine **answer**, request not `pending` | any | record the late result on the request and an event; no state change, no version bump |
| **boot reconcile** | `routing` | pending request → `lost`; *start routing* (trigger `restart_reissue`, same scenario) |
| operator **edit contributor** (availability, expertise) | — | the contributor row changes, one event per thing changed, roster version bumps; no task, request or assignment is touched. An edit that changes nothing records nothing |
| operator **import roster** | — | every change in the plan (§7, roster round trip) applied in one transaction, with the same per-contributor events plus one `roster.imported`; all or nothing |

**Start routing**
1. Candidates = contributors with matching expertise, who are `available`, and who have
   never held an assignment for this task. Automation does not re-propose someone
   already tried — including someone whose offer the operator withdrew, otherwise a
   re-route would usually pick the same person again. Everyone with matching expertise
   who was left out is recorded with a reason.
2. No candidates → do not call the engine (it could only say "no match", or hang) →
   `needs_attention(no_candidates)`, with the exclusion list in the event and in
   `attention_detail`.
3. Otherwise insert a `pending` request (attempt n+1, with both snapshots), task →
   `routing`, commit, *then* hand the request to the engine.

**Re-route guard.** Candidates are computed before anything is written. If the task has
an active assignment and nobody *else* is eligible, the command is rejected
(`409 invalid_state`) and nothing changes — a re-route must never destroy a working
assignment to arrive at "no candidates".

**Apply-time validation.** A match is applied only if the selected contributor is in the
request's candidate snapshot, is still `available`, and still has the task's expertise.
Two things can make a snapshot stale mid-flight: an availability toggle and an expertise
edit — whether made in the panel or by a roster upload, which is the same edit many times
over. Either way the answer is rejected (`rejected_stale` → `needs_attention(stale_match)`)
with a message that says which: "…picked Ada Finch, whose Banking expertise was removed
while routing was pending". Nothing is re-routed automatically (R3); the operator decides.

**Several tasks routed at once.** Each answer is its own transaction on its own task, so
answers in any order are applied independently. There is no capacity limit to violate.
Offers still spread out because the simulated engine reads contributor load when it
*decides*, not when the request was sent.

**Manual offer is the operator's override.** Any available contributor other than the
current assignee may be chosen. Expertise mismatch and "previously declined this task"
are allowed, flagged in the picker, and recorded on the event. A manually chosen
contributor still has to accept — one acceptance path for both sources, and routing
is complete when a contributor accepts, whoever made the offer.

**Statement order.** SQLite checks unique indexes per statement. Every transition closes
the old pending request and the old active assignment *before* inserting new ones (one
shared helper).

## 5. Engine simulation

```ts
interface RoutingEngine {
  /** Calls onResult once, later — or never. Never throws, never reports failure. */
  route(request: EngineRequest, onResult: (result: EngineResult) => void): void;
}
type EngineResult = { kind: 'match'; contributorId: number } | { kind: 'no_match' };
```

A callback rather than a promise: "may call back later, or never" is the honest
contract, it is what a remote engine with webhooks would look like, and it lets the test
engine deliver an answer *synchronously* — when `engine.answer(...)` returns, the
transition is committed. No domain test waits, flushes microtasks, or uses fake timers.

- `SimulatedEngine` (production) = a pure `plan(scenario, rng)` → `{ delayMs | null,
  kind }` plus a thin `setTimeout` wrapper. Timing, hang rate and RNG are constructor
  options. The pick is made at answer time: the candidate with the lowest current load,
  ties broken at random.
- `ManualEngine` (tests and seeding) records requests; `answer(requestId, result)`
  delivers a result by hand.

Whatever calls `onResult` wraps it so a bug in applying a result is logged and leaves
the request pending (it then reads as overdue, R2) instead of killing the process.

| scenario | behaviour |
|---|---|
| `realistic` (default) | 20% never answer. Of the rest: 90% answer in 5–20 s, 10% in 20–45 s. 10% of answers are `no_match` |
| `quick_match` | match after 2 s |
| `slow_match` | match after 30 s — past the overdue line |
| `never` | never answers |
| `no_match` | `no_match` after 6 s |

**Assumption — the slow tail.** The engine is specified as *normally* taking 5–20 s,
and the operator cannot know whether a pending request is slow or dead. If the
simulator capped answers at exactly 20 s, a request at 21 s would be *known* dead and
that sentence would be false. So `realistic` takes "normally" literally: about 3 in 10
overdue requests are merely slow and do eventually answer. This is what makes "keep
waiting" a real option and the no-auto-retry position (R3) true rather than asserted.

The scenario is a simulation control: one dashed "Simulation · next routing request"
selector in the header, attached by the client to create and re-route calls. It is
stored on the request for the boot re-issue to inherit. Product code never branches on
it.

Contributor responses are simulated by explicit buttons in a "Simulation" box on the
task (Accept / Decline / Fail). There is no contributor-facing app and no hidden
auto-responder: nothing moves without either the engine or a visible click.

## 6. Restart and refresh

- **Refresh.** All state is server-side. The page rehydrates from one snapshot call;
  timers are computed from server timestamps plus a clock offset, so "0:14" survives a
  reload. The open task lives in the URL hash.
- **Restart.** Boot order: check Node version → open DB and apply schema → **bind the
  port** → then, inside the listening callback, *either* seed (no contributors yet) *or*
  reconcile (an existing roster), never both. Reconcile is synchronous, so no request is
  served before it finishes. A second server started by mistake fails on the port and
  exits before it seeds or reconciles, so it changes no task, request or assignment. If the default roster file (§9) is one the parser
  refuses, the seed rolls back and the server prints the parser's errors — row, column,
  sentence — and stops; the database is still empty, so the next start seeds again.
  `offered`, `assigned`, `needs_attention` and all history are plain rows — untouched.
  Each `routing` task has its pending request marked `lost` and a new one issued (or, if nobody is eligible any more,
  is handed to the operator).
- **Honesty about that.** "Known lost" is a property of the in-process simulator. With a
  remote engine that calls back, the same step would re-attach by request id instead.
- **Browser.** The client owns the reconnect loop for the event stream (a bare
  `EventSource` gives up for good on a non-200, which is what the dev proxy returns
  while the API is down). On every (re)connect and every `change` event it refetches
  everything; a slow polling interval is the safety net. The header shows Live or
  Reconnecting, and while disconnected says the data may be stale.
- **Liveness.** The stream carries a named `ping` event every 5 s. It is an event, not an
  SSE comment line, because a browser never sees comments: behind a proxy that holds a
  dead connection half-open, a client that only waits for `onerror` shows "Live" for ever.
  With a real event the client can treat 12 s of silence as a lost connection
  (`STREAM_PING_INTERVAL_MS` and `STREAM_SILENCE_LIMIT_MS` in the contract).

## 7. API

JSON over HTTP; camelCase; timestamps are epoch milliseconds from the server clock.
The types in `shared/types.ts` are the contract.

| | |
|---|---|
| `GET /api/state` | `StateSnapshot`: `serverNow, config, tasks[], contributors[], recentEvents[]` |
| `GET /api/tasks/:id` | `TaskDetail`: summary + `requests[]`, `assignments[]`, `events[]`, `assignCandidates[]`, `routeCandidates`, `lateSuggestion` |
| `POST /api/tasks` | `{ title, description?, expertise, priority, scenario? }` → `201` `TaskDetail` |
| `POST /api/tasks/:id/reroute` | `{ expectedVersion, scenario? }` → `TaskDetail` |
| `POST /api/tasks/:id/assign` | `{ expectedVersion, contributorId }` → `TaskDetail` |
| `POST /api/tasks/:id/cancel` | `{ expectedVersion }` → `TaskDetail` |
| `POST /api/tasks/:id/complete` | `{ expectedVersion }` → `TaskDetail` |
| `POST /api/assignments/:id/respond` | `{ response: accept\|decline\|fail, reason? }` → `TaskDetail` (simulation) |
| `PATCH /api/contributors/:id` | `{ available?, expertise? }`, at least one; `expertise` is 1–5 distinct areas → `ContributorView` |
| `GET /api/roster.csv` | the roster as a CSV attachment |
| `POST /api/roster/preview` | body: the raw file bytes → `RosterPreview`: `rosterVersion, summary, changes[], errors[]`. Writes nothing |
| `POST /api/roster/apply?expectedRosterVersion=N` | body: the same bytes → `RosterApplyResult`: `rosterVersion, summary` |
| `GET /api/stream` | SSE: `hello` once, then a bare `change` after every commit that wrote an event, and a bare `ping` every 5 s. GET only: anything else is a 404 and opens no stream |

Errors: `{ error: { code, message }, task?, rosterErrors? }` — `400 validation`,
`404 not_found`, `409 version_conflict`, `409 invalid_state`. Refusals of task commands
(both 409s) carry the current task. An unexpected failure is a bare `500`: a bug, not a
refusal.

Every task command returns the updated task and the client writes it straight into its cache,
so a quick second action does not 409 against the operator's own previous click.

### Roster round trip: download, edit in Excel, upload with a preview

The database stays the only source of truth. A spreadsheet is a convenient editor, not a
second store: the file goes out as a snapshot and comes back in only as an explicit,
previewed, all-or-nothing operator command. So the roster still has one writer.

One code path in `server/roster/`: **parse**(bytes) → rows or errors; **plan**(rows,
current contributors) → a list of changes; **apply**(plan) → one transaction in the
domain service. The preview shows the plan; the apply runs the same plan; the seed loads
its default roster through the same three steps.

- **The file.** Columns `id, name, available`, then one column per area headed by its
  label. `available` is yes/no; an area cell is `x` or empty. Written as UTF-8 with a BOM
  and CRLF, quoted per RFC 4180 — what Excel opens without garbling "Tomás" and writes
  back in the same shape.
- **The file has been through Excel**, so the parser forgives the container and nothing
  about the values. It accepts a BOM, CRLF or bare CR/LF, quoted fields with doubled
  quotes and embedded commas or line breaks, a semicolon delimiter (when the header has
  semicolons and no commas), windows-1252 when the bytes are not valid UTF-8, empty
  trailing rows and columns, headers in any order and case by label or key, and
  `x/yes/y/1/true` for an area. It refuses a blank or unrecognised `available` (taking
  someone out of routing should be deliberate), a blank name, a row with no area, unknown
  or missing columns, a name starting with `= + - @` (a spreadsheet would run it as a
  formula on the next download), a file over 1 MB or 5,000 rows. Errors name the
  row (1-based, as a spreadsheet shows it) and the column wherever there is one;
  whole-file problems have neither.
- **Matching is by id** when the id cell is filled, so a rename in the spreadsheet is a
  rename, not a new person. A blank id is a new contributor. An id that does not exist, a
  duplicate id, or a duplicate name (trimmed, case-insensitive — including the name of
  someone who is not in the file) is an error naming the row.
- **Missing from the file means unavailable, never deleted.** The preview says so per
  person.
- **All or nothing.** Any error rejects the whole file; `apply` answers `400 validation`
  with the same `rosterErrors` the preview showed, and nothing changes.
- **Conditional on the preview (R5).** `apply` carries the `rosterVersion` the preview
  reported. If any contributor changed in between it answers `409 version_conflict` —
  the roster changed since the preview; preview again.
- **Work in flight** follows the single-edit rule, once per contributor: new offers only.
  No assignment is touched, no task is re-routed, no task version bumps. A pending
  request whose pick is no longer valid when it answers is rejected as stale (§4).
- **History.** One `roster.imported` event with the counts, plus one event per change —
  `contributor.added`, `contributor.renamed`, and the same availability and expertise
  events a single edit writes — all in the apply transaction, so the activity feed shows
  exactly what an upload did. A file that matches the roster records nothing.

## 8. UI

Single screen, desktop-first.

**Header.** Name · Live / Reconnecting · counters (needs attention · in flight ·
assigned) · the dashed Simulation selector · **New task**.

**Queue.** Sections in the order an operator should read them:

1. **Needs attention** — `needs_attention`, overdue routing, unanswered offers, offers to
   someone now unavailable. Sorted by priority, then oldest task first (the age shown on
   the row, so the order is explainable from what is on screen).
2. **In flight** — routing within the window, fresh offers.
3. **Assigned**
4. **Closed** — completed and cancelled, collapsed.

One function in `shared/queue.ts` classifies a task; the sections and the header
counters both use it.

Each row: priority · id · title · expertise · status cell · age. Only Needs-attention
rows carry an action button; every other row just opens the task. Rows reflow as timers
tick and answers arrive, so nothing destructive sits on a row that might move.

| situation | status cell | row action |
|---|---|---|
| routing, within window | `Routing · attempt 1 · 0:14` + meter to 0:20 | — |
| routing, overdue | `No answer for 0:42 · usual 0:05–0:20 · still listening` | Retry routing |
| offered, fresh | `Offered to Priya Raman · waiting 0:31` | — |
| offered, unanswered | `No response from Priya Raman for 12:10` | Review |
| offered, offeree unavailable | `Offered to Priya Raman · now unavailable` | Review |
| assigned | `Assigned to Priya Raman · accepted 2h 4m ago` | — |
| needs attention | the server's `attentionDetail`, e.g. `Declined by Sofia Lindqvist — "At capacity until Thursday"` | Retry routing, or Offer to… when nobody is eligible |

**Task drawer.** Four blocks:

1. **Now** — what is happening and what each option will do, in plain language, with the
   actions. Labels name the consequence, and they change with the state:
   - overdue or needs attention: **Retry routing · 2 eligible**, **Offer to…**, Cancel task
   - routing within window: **Offer to…** (take over), Cancel task
   - offered: **Withdraw offer and re-route**, **Offer to someone else…**, Cancel task
   - assigned: **Mark completed**; then **Take back and re-route**, **Reassign…**, Cancel
     task — Take back and Cancel ask for confirmation, naming who loses the task; Reassign opens the picker, which says so itself
   - Retry is disabled with "no one else is eligible" when the server would refuse it.
   - When a superseded request answered late and its pick is still assignable:
     "Attempt 1 answered late and suggested Lee Okafor" with **Offer to Lee Okafor**.
2. **Simulation** (dashed) — contributor Accept / Decline / Fail when there is an active
   assignment; the scripted scenario of the live attempt only. A finished attempt's
   script explains nothing the timeline does not already say.
3. **Timeline** — the single rendering of history. "Routing started" entries expand to
   show candidates and who was excluded and why.
4. **Details** — description, expertise, priority, created.

**Offer picker.** Contributors with matching expertise first, then everyone else under
"Outside this task's expertise". Each shows expertise, active load, and flags: current
assignee, unavailable (not selectable), previously declined / failed / withdrawn on this
task, engine's late suggestion.

**Side column.** Contributors (expertise, availability toggle, active load, links to the
tasks they hold) and a live activity feed.

**Editing expertise.** Each contributor card has an "Edit expertise" toggle. While
editing, all five areas show as chips — real buttons with `aria-pressed`, filled when the
contributor has the area. One click adds or removes an area and saves at once. The last
remaining area cannot be removed: its chip is disabled, with a one-line reason. This is a
product control, so it is solid, never the dashed Simulation treatment. A refusal shows
the server's message inline.

**Roster CSV.** In the Contributors panel header: **Download CSV** (a plain link to
`/api/roster.csv`) and **Upload CSV…**. Choosing a file calls preview and opens a dialog:
with errors, the list by row and column and no Apply; with no changes, "The file matches
the current roster."; otherwise a summary sentence, the change per person (renames, areas
added and removed, availability before → after, "not in the file — will be marked
unavailable"), Apply and Cancel. On a 409 the dialog says the roster changed and offers
to preview the same file again. After an apply every query is refreshed.

**Conflict.** On `409 version_conflict`: "This task changed while you were deciding: …
Your action was not applied." with **Apply anyway** and **Dismiss**.
Apply anyway is not offered when the server would certainly refuse the action against the
task as it is now.

## 9. Seed

Generated by driving the real domain service with `ManualEngine` and a settable clock —
never by raw inserts — so every seeded task's timeline is consistent with its status by
construction. Wrapped in one transaction, so it cannot half-seed.

Contributors (8) come from a committed file, `seed/roster.csv` (repository root, not
under the gitignored `data/`), loaded through the same parse → plan → apply path as an
upload. So the default roster is something an operator can read and edit, and the import
path runs on every first boot. The file is byte for byte what `GET /api/roster.csv`
returns after a fresh seed; its id column is ignored on load, because an empty database
has no ids to match. Three people per area for corporate finance, investment management,
financial planning and banking; two for financial engineering, one of whom is
unavailable, so an exhausted pool is one decline away.

Tasks, backdated and run in the order they started — a request's candidate snapshot
records the load each contributor had at that moment, so a story must not run before one
that began earlier: one closed (routine flow, start to finish); one assigned whose
history shows an operator taking over a pending request and the late result being
ignored; one declined; one plain assigned; one `no_candidates` after a decline in the
thin financial-engineering pool; one offered and long unanswered. The seed then submits
three tasks through the real engine: a high-priority `never` (goes overdue, live, 20 s
after first boot), a `realistic`, and a `quick_match`.

The backdated stories name people. If the roster file has been edited so that a story's
person is missing, lacks the area, or is unavailable, that story is skipped whole and one
line says why ("Seed story 'Audit the KYC refresh backlog' skipped: roster has no Sofia
Lindqvist with Banking") — never a stack trace. An invalid roster file stops the server
(§6).

## 10. Stack and layout

TypeScript throughout. Node ≥ 22.13 (`node:sqlite` — no native build step), Hono, zod;
React + Vite + TanStack Query; Vitest. One `package.json`. Server runs through `tsx` in
both dev and start; only the web bundle is built.

```
shared/   contract types, queue classification, duration formatting
server/   db + tx helper, domain service (every transition), engines, http, roster, seed, boot
seed/     roster.csv — the default roster an empty database starts with
web/      React app
```

`npm run dev` (API on 127.0.0.1:3001, Vite on 5173) · `npm test` · `npm run build &&
npm start` (one port) · `npm run reset` (delete the local DB; reseeds on next start).

The schema is `CREATE TABLE IF NOT EXISTS` with no migrations, and the expertise CHECK is
built from the area list. A database created before the areas changed (or before
`assignments.expertise_override` and `meta` existed) must be reset: `npm run reset`.

## 11. Tests

Domain tests: in-memory SQLite, `ManualEngine`, injected clock — no sleeps, no fake
timers. One test opens a real database file to check the on-disk path, and the
simulator's timer wrapper is tested with fake timers.

- routine: create → match → offer → accept → complete
- a request that never answers stays `pending` indefinitely; nothing times it out
- operator offers while pending; the late answer is recorded and changes nothing
- re-route supersedes; prior holders are excluded; the old request's answer is ignored
- decline / fail → needs attention → recover by re-route and by manual offer
- stale match (availability toggled, or expertise removed, mid-flight) is rejected at
  apply time
- contributor edit: applied and recorded; a no-op records nothing; empty, duplicate and
  unknown areas are 400s; existing assignments and task versions are untouched
- history is not rewritten: a matching offer stays a match after the area is removed, and
  an override stays an override after the area is added
- a `no_candidates` explanation follows the roster instead of going stale
- roster round trip: download then upload unchanged → no changes; rename by id; add a
  row; remove a row → marked unavailable, not deleted; one invalid row rejects the whole
  file; windows-1252, semicolons, quoted commas; a stale preview → 409; an upload that
  removes an area from the person a pending request then picks → rejected as stale;
  parser bounds
- seed: the stories run oldest first; a fresh seed reproduces `seed/roster.csv` byte for
  byte; a story whose cast is missing is skipped; an invalid roster file seeds nothing
- stream: one `change` per commit, a `ping` every 5 s, and no stream for a HEAD request
- several tasks routed together, answered in reverse order: each lands on its own task
- re-route guard: refused when it would strand an active assignment
- boot reconcile: pending → lost + re-issued; a late answer for a lost request is ignored
- version conflict; terminal states reject every command
- DB invariants hold after every scenario (one pending, one active)
- simulator `plan()` over 10,000 seeded draws: hang rate, delay bounds, slow tail

## 12. What changed under review

The first draft was attacked by four independent reviewers (orderings, operator,
evaluator, implementer) before any code was written. What they changed:

- **Slow tail in the default scenario.** The draft capped answers at 20 s, which made
  "overdue" mean "dead" and the argument against auto-retry false in our own simulator.
- **Re-route guard.** The draft withdrew first and computed candidates second; one click
  could destroy an accepted assignment and land in "no candidates".
- **No "current" pointers.** The draft stored the current request and assignment on the
  task as well as in row status — two definitions of the same fact.
- **Bind before reconcile.** The draft reconciled before listening, so a second process
  started by mistake would have stolen every in-flight request from the first.
- **Callback engine interface** instead of a promise, removing microtask flushes from
  every race test.
- **Version captured when the action opens.** Captured at submit, the conflict check
  would only ever fire inside the refetch latency and never in the case it exists for.
- **Contributor silence gets the same treatment as engine silence.**
- **Late results reach the decision point** instead of only scrolling past in a feed.
- **Cut:** draft status, an `engine_error` reason nothing could produce, a stored
  `disposition` column, env-var tuning knobs, scenario pickers inside product dialogs,
  separate attempts/assignments tables in the drawer.

## 13. Intentionally out of scope

Automatic retry of overdue requests (see below); offer expiry; contributor capacity
limits; auth and operator identities; a contributor-facing app; editing tasks; free-text
operator notes; multi-process deployment; pagination and search; a real matching
algorithm; deleting contributors; adding or renaming a single contributor from the panel
(both arrive through the roster file); schema migrations.

A spreadsheet is never the live database: it comes in through a previewed, all-or-nothing
import.

**On automatic retry.** One request in five hangs, so roughly one task in five needs at least one retry click.
That is acceptable for making the operator's dilemma visible, and it is a rubber stamp at
volume. A bounded, priority-aware auto-retry is the first thing to add; fencing (R1)
means it is a policy on top of this model, not a change to it.
