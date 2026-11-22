/**
 * The shape of every request body, as zod schemas.
 *
 * Each schema is tied to its type in shared/types.ts with `satisfies`: if the contract
 * changes and a schema no longer produces that type, this file stops compiling.
 *
 * Messages are fragments ("must be at least 3 characters") because the error response
 * prefixes each one with the field it is about.
 */
import { z } from 'zod';
import {
  DEFAULT_ENGINE_SCENARIO,
  ENGINE_SCENARIOS,
  EXPERTISE_AREAS,
  PRIORITIES,
} from '../../shared/types';
import type {
  AssignTaskBody,
  CancelTaskBody,
  CompleteTaskBody,
  CreateTaskBody,
  RerouteTaskBody,
  RespondToAssignmentBody,
  UpdateContributorBody,
} from '../../shared/types';

// A simulation control the client attaches to create and re-route calls. Left out, it is
// the realistic default — never inherited from an earlier attempt.
const scenario = z.enum(ENGINE_SCENARIOS).default(DEFAULT_ENGINE_SCENARIO);

// The version of the task the operator was looking at when they opened the action (R5).
const expectedVersion = z.number().int().nonnegative();

export const createTaskBody = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'must be at least 3 characters')
    .max(120, 'must be at most 120 characters'),
  description: z.string().trim().max(2000, 'must be at most 2000 characters').default(''),
  expertise: z.enum(EXPERTISE_AREAS),
  priority: z.enum(PRIORITIES),
  scenario,
}) satisfies z.ZodType<CreateTaskBody>;

export const rerouteTaskBody = z.object({
  expectedVersion,
  scenario,
}) satisfies z.ZodType<RerouteTaskBody>;

export const assignTaskBody = z.object({
  expectedVersion,
  contributorId: z.number().int().positive(),
}) satisfies z.ZodType<AssignTaskBody>;

/** Cancel and complete take nothing but the version. */
export const versionOnlyBody = z.object({
  expectedVersion,
}) satisfies z.ZodType<CancelTaskBody & CompleteTaskBody>;

export const respondToAssignmentBody = z.object({
  response: z.enum(['accept', 'decline', 'fail']),
  reason: z.string().trim().max(500, 'must be at most 500 characters').optional(),
}) satisfies z.ZodType<RespondToAssignmentBody>;

export const updateContributorBody = z
  .object({
    available: z.boolean().optional(),
    // At least one, because a contributor with no area can never be routed to and would
    // only be a row nobody can explain.
    expertise: z
      .array(z.enum(EXPERTISE_AREAS))
      .min(1, 'must name at least one area')
      .max(EXPERTISE_AREAS.length, `must name at most ${EXPERTISE_AREAS.length} areas`)
      .refine((areas) => new Set(areas).size === areas.length, 'must not repeat an area')
      .optional(),
  })
  .refine((body) => body.available !== undefined || body.expertise !== undefined, {
    message: 'must set available, expertise or both',
  }) satisfies z.ZodType<UpdateContributorBody>;
