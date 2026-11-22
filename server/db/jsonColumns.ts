/** The shapes stored in JSON columns, as schemas the row mappers parse against. */
import { z } from 'zod';
import { EXPERTISE_AREAS } from '../../shared/types';
import { EXCLUSION_REASONS } from './vocabulary';

/** contributors.expertise */
export const expertiseListSchema = z.array(z.enum(EXPERTISE_AREAS));

/** routing_requests.candidates — CandidateSnapshot[] */
export const candidateSnapshotsSchema = z.array(
  z.object({
    contributorId: z.number(),
    name: z.string(),
    activeLoad: z.number(),
  }),
);

/** routing_requests.excluded — ExclusionSnapshot[] */
export const exclusionSnapshotsSchema = z.array(
  z.object({
    contributorId: z.number(),
    name: z.string(),
    reason: z.enum(EXCLUSION_REASONS),
  }),
);

/** task_events.data — free-form structured facts about one event. */
export const eventDataSchema = z.record(z.string(), z.unknown());
