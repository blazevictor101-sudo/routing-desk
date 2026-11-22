/**
 * First-boot data (DESIGN.md section 9).
 *
 * Tasks are never inserted directly. Their history is produced by calling the real
 * domain service with a clock that is moved by hand, so every seeded task's timeline,
 * requests and assignments agree with its status by construction — the same code wrote
 * them that writes them in production.
 *
 * Everything happens in one transaction: a seed that fails halfway leaves an empty
 * database, which simply seeds again on the next start.
 *
 * The contributors come from the default roster file, which people may edit. So the
 * stories below do not assume their cast: a story whose people are missing from the
 * roster is skipped with one line saying why.
 */
import { DEFAULT_ENGINE_SCENARIO, EXPERTISE_LABELS } from '../../shared/types';
import type { Expertise, Id, Millis, RosterError } from '../../shared/types';
import { createSettableClock } from '../clock';
import type { ContributorRecord } from '../db/contributors';
import type { Database } from '../db/database';
import { createRoutingService } from '../domain/service';
import type { RoutingService } from '../domain/service';
import { ManualEngine } from '../engine/manual';
import { parseRosterCsv } from '../roster/csv';
import { planRoster } from '../roster/plan';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export interface SeedDependencies {
  db: Database;
  /** The server's own service — real clock, real engine — for the three live tasks. */
  liveService: RoutingService;
  /** The moment the server booted. Seeded history is backdated from here. */
  bootTime: Millis;
  /** The bytes of the default roster file (seed/roster.csv in the repository). */
  rosterCsv: Uint8Array;
  /** Where "story skipped" lines go. The console, unless a test wants to read them. */
  log?: (line: string) => void;
}

/**
 * The default roster file could not be used. The message is the parser's own errors, one
 * per line, written for whoever edited the file — the server prints it and stops.
 */
export class InvalidRosterFile extends Error {
  readonly errors: readonly RosterError[];

  constructor(errors: readonly RosterError[]) {
    const lines = errors.map((error) => {
      const where = [
        error.row === null ? null : `row ${error.row}`,
        error.column === null ? null : `column "${error.column}"`,
      ].filter((part) => part !== null);
      return where.length === 0 ? `  ${error.message}` : `  ${where.join(', ')}: ${error.message}`;
    });
    super(['The default roster file cannot be loaded:', ...lines].join('\n'));
    this.name = 'InvalidRosterFile';
    this.errors = errors;
  }
}

/** Someone a story names, and the area they must have for the story to make sense. */
interface Role {
  name: string;
  area: Expertise;
}

interface StoryScript<Part extends string> {
  title: string;
  /** How long before boot the story starts. Stories run oldest first. */
  startsBeforeBoot: Millis;
  cast: Record<Part, Role>;
  run(idOf: (part: Part) => Id): void;
}

/** A story checked against a roster: ready to play in full, or left out with the reason. */
type Casting = { ok: true; play: () => void } | { ok: false; why: string };

interface Story {
  title: string;
  startsBeforeBoot: Millis;
  castFrom(roster: readonly ContributorRecord[]): Casting;
}

/**
 * The stories name people. If the roster no longer has one of them — or has them without
 * the area, or unavailable, so the engine could not have picked them — the story is left
 * out whole, rather than failing halfway through a history.
 */
function story<Part extends string>(script: StoryScript<Part>): Story {
  return {
    title: script.title,
    startsBeforeBoot: script.startsBeforeBoot,
    castFrom(roster) {
      const ids = new Map<Part, Id>();
      for (const part in script.cast) {
        const role = script.cast[part];
        const person = roster.find(
          (contributor) =>
            contributor.name === role.name && contributor.expertise.includes(role.area),
        );
        if (!person) {
          return { ok: false, why: `roster has no ${role.name} with ${EXPERTISE_LABELS[role.area]}` };
        }
        if (!person.available) {
          return { ok: false, why: `${role.name} is marked unavailable in the roster` };
        }
        ids.set(part, person.id);
      }
      const idOf = (part: Part): Id => {
        const id = ids.get(part);
        if (id === undefined) throw new Error(`Seed: nobody was cast as "${part}".`);
        return id;
      };
      return { ok: true, play: () => script.run(idOf) };
    },
  };
}

/** Fills an empty database. Returns the number of tasks created. */
export function seedDatabase(dependencies: SeedDependencies): number {
  const { db, liveService, bootTime } = dependencies;
  const log = dependencies.log ?? ((line: string) => console.log(line));

  const clock = createSettableClock(bootTime);
  // The backdated history needs an engine that does nothing on its own: no timers, no
  // answers. Because the seed is one transaction, requests reach it only after the final
  // commit, so scripted answers are given straight to applyEngineResult — the function
  // an engine's callback ends up calling.
  const history = createRoutingService({
    db,
    clock: clock.now,
    engine: new ManualEngine(),
    publish: () => {},
  });

  function pendingRequestOf(taskId: Id): Id {
    const request = db.requests.getPending(taskId);
    if (!request) throw new Error(`Seed: task ${taskId} has no pending request.`);
    return request.id;
  }

  function openAssignmentOf(taskId: Id): Id {
    const assignment = db.assignments.getActive(taskId);
    if (!assignment) throw new Error(`Seed: task ${taskId} has no active assignment.`);
    return assignment.id;
  }

  function versionOf(taskId: Id): number {
    const task = db.tasks.get(taskId);
    if (!task) throw new Error(`Seed: task ${taskId} does not exist.`);
    return task.version;
  }

  function engineSelects(requestId: Id, contributorId: Id): void {
    history.applyEngineResult(requestId, { kind: 'match', contributorId });
  }

  const stories: Story[] = [
    // Closed: the routine flow from start to finish.
    story({
      title: 'Reconcile Q3 vendor invoices',
      startsBeforeBoot: 26 * HOUR,
      cast: { accepts: { name: 'Priya Raman', area: 'corporate_finance' } },
      run(idOf) {
        const task = history.createTask({
          title: 'Reconcile Q3 vendor invoices',
          description:
            'Match the Q3 vendor invoices against purchase orders and flag anything over the approved amount.',
          expertise: 'corporate_finance',
          priority: 'normal',
          scenario: DEFAULT_ENGINE_SCENARIO,
        });
        clock.advance(11 * SECOND);
        engineSelects(pendingRequestOf(task), idOf('accepts'));
        clock.advance(4 * MINUTE + 10 * SECOND);
        history.respondToAssignment(openAssignmentOf(task), 'accept', null);
        clock.set(bootTime - 20 * HOUR);
        history.completeTask(task, versionOf(task));
      },
    }),

    // Assigned: the operator took over a pending request, and its answer arrived late.
    story({
      title: 'Review the rebalancing proposal for the pension mandate',
      startsBeforeBoot: 3 * HOUR,
      cast: {
        offeredByHand: { name: 'Amara Nwosu', area: 'investment_management' },
        pickedTooLate: { name: 'Marcus Oyelaran', area: 'investment_management' },
      },
      run(idOf) {
        const task = history.createTask({
          title: 'Review the rebalancing proposal for the pension mandate',
          description:
            'Check the proposed rebalancing trades against the mandate’s allocation limits before they go to the investment committee.',
          expertise: 'investment_management',
          priority: 'high',
          scenario: DEFAULT_ENGINE_SCENARIO,
        });
        const firstAttempt = pendingRequestOf(task);
        clock.advance(34 * SECOND);
        history.offerTask(task, versionOf(task), idOf('offeredByHand'));
        const offer = openAssignmentOf(task);
        clock.advance(9 * SECOND);
        engineSelects(firstAttempt, idOf('pickedTooLate'));
        // Two minutes after the offer, of which nine seconds have already passed.
        clock.advance(2 * MINUTE - 9 * SECOND);
        history.respondToAssignment(offer, 'accept', null);
      },
    }),

    // Assigned: nothing unusual.
    story({
      title: 'Build a retirement cash-flow plan for the Okafor household',
      startsBeforeBoot: 95 * MINUTE,
      cast: { accepts: { name: 'Daniel Cho', area: 'financial_planning' } },
      run(idOf) {
        const task = history.createTask({
          title: 'Build a retirement cash-flow plan for the Okafor household',
          description:
            'Project the household’s income and spending year by year to age 95, and note the first year the plan runs short.',
          expertise: 'financial_planning',
          priority: 'normal',
          scenario: DEFAULT_ENGINE_SCENARIO,
        });
        clock.advance(8 * SECOND);
        engineSelects(pendingRequestOf(task), idOf('accepts'));
        clock.advance(1 * MINUTE + 30 * SECOND);
        history.respondToAssignment(openAssignmentOf(task), 'accept', null);
      },
    }),

    // Offered twelve minutes ago and still unanswered.
    story({
      title: 'Check covenant compliance on the Q3 credit facility',
      startsBeforeBoot: 12 * MINUTE,
      cast: { silent: { name: 'Kenji Watanabe', area: 'banking' } },
      run(idOf) {
        const task = history.createTask({
          title: 'Check covenant compliance on the Q3 credit facility',
          description:
            'Recalculate the leverage and interest-cover covenants from the Q3 management accounts and flag any breach.',
          expertise: 'banking',
          priority: 'normal',
          scenario: DEFAULT_ENGINE_SCENARIO,
        });
        clock.advance(14 * SECOND);
        engineSelects(pendingRequestOf(task), idOf('silent'));
      },
    }),

    // Declined.
    story({
      title: 'Audit the KYC refresh backlog',
      startsBeforeBoot: 100 * MINUTE,
      cast: { declines: { name: 'Sofia Lindqvist', area: 'banking' } },
      run(idOf) {
        const task = history.createTask({
          title: 'Audit the KYC refresh backlog',
          description:
            'Go through the overdue KYC refreshes and list the client files that are missing identity or source-of-funds documents.',
          expertise: 'banking',
          priority: 'normal',
          scenario: DEFAULT_ENGINE_SCENARIO,
        });
        clock.advance(17 * SECOND);
        engineSelects(pendingRequestOf(task), idOf('declines'));
        clock.advance(6 * MINUTE);
        history.respondToAssignment(openAssignmentOf(task), 'decline', 'At capacity until Thursday');
      },
    }),

    // Declined in the thin financial-engineering pool, then re-routed with nobody left.
    story({
      title: 'Validate the Monte Carlo pricing model for the structured note',
      startsBeforeBoot: 35 * MINUTE,
      cast: { declines: { name: 'Tomás Herrera', area: 'financial_engineering' } },
      run(idOf) {
        const task = history.createTask({
          title: 'Validate the Monte Carlo pricing model for the structured note',
          description:
            'Re-run the pricing of the structured note with independent parameters and say whether the desk’s price is within tolerance.',
          expertise: 'financial_engineering',
          priority: 'high',
          scenario: DEFAULT_ENGINE_SCENARIO,
        });
        clock.advance(9 * SECOND);
        engineSelects(pendingRequestOf(task), idOf('declines'));
        clock.advance(3 * MINUTE);
        history.respondToAssignment(
          openAssignmentOf(task),
          'decline',
          'Conflict of interest with the issuer',
        );
        clock.advance(1 * MINUTE);
        history.rerouteTask(task, versionOf(task), DEFAULT_ENGINE_SCENARIO);
      },
    }),
  ];

  return db.tx(() => {
    // Oldest first, whatever order the stories are written in: a request's candidate
    // snapshot records the load each contributor had at that moment, so a story must not
    // run before one that started earlier.
    const oldestFirst = [...stories].sort((a, b) => b.startsBeforeBoot - a.startsBeforeBoot);

    // The roster comes in the way every roster does — parsed, planned against what is
    // stored (nothing) and applied by the domain service — so the default roster is a file
    // an operator can read and edit, and the import path is exercised on every first boot.
    // The file as committed: three people per area, except financial engineering, which
    // has two, one of them unavailable, so an exhausted pool is one decline away.
    const parsed = parseRosterCsv(dependencies.rosterCsv);
    if (!parsed.ok) throw new InvalidRosterFile(parsed.errors);
    // An empty database has no ids to match, so every row is a new contributor, added in
    // file order. Ignoring the id column is what lets a downloaded roster be dropped in as
    // the seed file.
    const plan = planRoster(
      parsed.rows.map((row) => ({ ...row, id: null })),
      [],
    );
    if (plan.errors.length > 0) throw new InvalidRosterFile(plan.errors);
    // Before the oldest story, so the activity feed reads in the order things happened.
    clock.set(bootTime - (oldestFirst[0]?.startsBeforeBoot ?? 0) - HOUR);
    history.importRoster(plan, null);

    const roster = db.contributors.list();
    for (const entry of oldestFirst) {
      const casting = entry.castFrom(roster);
      if (!casting.ok) {
        log(`Seed story '${entry.title}' skipped: ${casting.why}.`);
        continue;
      }
      clock.set(bootTime - entry.startsBeforeBoot);
      casting.play();
    }

    // Three live tasks, submitted now through the real engine. Their requests are handed
    // over when this transaction commits.
    liveService.createTask({
      title: 'Forecast the Q1 cash runway',
      description:
        'Project the cash position week by week through Q1 using the latest receivables ageing report.',
      expertise: 'corporate_finance',
      priority: 'high',
      // Never answers, so it goes overdue on screen twenty seconds after first boot.
      scenario: 'never',
    });
    liveService.createTask({
      title: 'Clean and dedupe the client account export',
      description:
        'Merge duplicate client accounts in the export and normalise the country and account-type columns.',
      expertise: 'banking',
      priority: 'low',
      scenario: 'realistic',
    });
    liveService.createTask({
      title: 'Draft the onboarding checklist for new wealth clients',
      description:
        'Write a first-week checklist for new wealth clients: identity documents, risk questionnaire, first review meeting.',
      expertise: 'financial_planning',
      priority: 'normal',
      scenario: 'quick_match',
    });

    return db.tasks.list().length;
  });
}
