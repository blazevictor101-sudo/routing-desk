import type { CreateTaskBody, Expertise, Priority } from '../../../shared/types';

/** The server's limits on a title, mirrored so the form can answer before a round trip. */
export const TITLE_MIN_LENGTH = 3;
export const TITLE_MAX_LENGTH = 120;

/** The New task form as typed. Expertise starts empty so it is always a deliberate choice. */
export interface NewTaskDraft {
  title: string;
  description: string;
  expertise: Expertise | '';
  priority: Priority;
}

export const EMPTY_DRAFT: NewTaskDraft = {
  title: '',
  description: '',
  expertise: '',
  priority: 'normal',
};

export interface NewTaskErrors {
  title: string | null;
  expertise: string | null;
}

export type NewTaskCheck =
  /** `task` is ready to send; the simulation scenario is attached by the caller. */
  | { valid: true; task: Omit<CreateTaskBody, 'scenario'> }
  | { valid: false; errors: NewTaskErrors };

export function checkNewTask(draft: NewTaskDraft): NewTaskCheck {
  const title = draft.title.trim();
  const description = draft.description.trim();
  const errors: NewTaskErrors = {
    title: titleProblem(title),
    expertise: draft.expertise === '' ? 'Choose the expertise this task needs.' : null,
  };

  if (draft.expertise === '' || errors.title !== null) return { valid: false, errors };

  return {
    valid: true,
    task: {
      title,
      expertise: draft.expertise,
      priority: draft.priority,
      // An empty description is left out rather than sent as "".
      ...(description === '' ? {} : { description }),
    },
  };
}

function titleProblem(trimmedTitle: string): string | null {
  if (trimmedTitle.length < TITLE_MIN_LENGTH) {
    return `Give the task a title of at least ${TITLE_MIN_LENGTH} characters.`;
  }
  if (trimmedTitle.length > TITLE_MAX_LENGTH) {
    return `Keep the title to ${TITLE_MAX_LENGTH} characters or fewer (it is ${trimmedTitle.length}).`;
  }
  return null;
}
