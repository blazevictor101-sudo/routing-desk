import { useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import {
  EXPERTISE_AREAS,
  EXPERTISE_LABELS,
  PRIORITIES,
  PRIORITY_LABELS,
} from '../../../shared/types';
import type { EngineScenario, TaskDetail } from '../../../shared/types';
import { useCreateTaskMutation } from '../api/queries';
import { EMPTY_DRAFT, checkNewTask } from '../lib/newTask';
import type { NewTaskDraft, NewTaskErrors } from '../lib/newTask';

interface NewTaskModalProps {
  /** Simulation only: attached to the routing request that creating the task starts. */
  scenario: EngineScenario;
  onClose: () => void;
  onCreated: (task: TaskDetail) => void;
}

const NO_ERRORS: NewTaskErrors = { title: null, expertise: null };

/**
 * There is no draft status: creating a task submits it for routing, which is why the
 * one primary button says both.
 */
export function NewTaskModal({ scenario, onClose, onCreated }: NewTaskModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const createTask = useCreateTaskMutation();
  const [draft, setDraft] = useState<NewTaskDraft>(EMPTY_DRAFT);
  // Problems are shown only after a first attempt to submit — not while the operator is
  // still typing the first letters of a title — and from then on they follow the draft.
  const [attempted, setAttempted] = useState(false);
  const check = checkNewTask(draft);
  const errors = attempted && !check.valid ? check.errors : NO_ERRORS;

  // showModal(), unlike the `open` attribute, makes the dialog modal: focus moves to
  // the first field and is trapped, the page behind is inert, and Escape closes it.
  // The guard is for React's development double-run of effects, where a second
  // showModal() would throw.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function edit(change: Partial<NewTaskDraft>) {
    setDraft({ ...draft, ...change });
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (!check.valid) return;
    createTask.mutate({ ...check.task, scenario }, { onSuccess: onCreated });
  }

  return (
    // onClose fires however the dialog was closed: Escape, or the Discard button.
    <dialog ref={dialogRef} className="modal" aria-labelledby="new-task-heading" onClose={onClose}>
      <form className="modal__form" noValidate onSubmit={handleSubmit}>
        <h2 id="new-task-heading" className="modal__title">
          New task
        </h2>

        <div className="field">
          <label className="field__label" htmlFor="new-task-title">
            Title
          </label>
          <input
            id="new-task-title"
            className="field__input"
            type="text"
            value={draft.title}
            aria-invalid={errors.title !== null}
            aria-describedby={errors.title ? 'new-task-title-error' : undefined}
            onChange={(event) => edit({ title: event.target.value })}
          />
          {errors.title && (
            <p id="new-task-title-error" className="field__error">
              {errors.title}
            </p>
          )}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="new-task-description">
            Description <span className="field__optional">optional</span>
          </label>
          <textarea
            id="new-task-description"
            className="field__input"
            rows={4}
            value={draft.description}
            onChange={(event) => edit({ description: event.target.value })}
          />
        </div>

        <div className="field-row">
          <div className="field">
            <label className="field__label" htmlFor="new-task-expertise">
              Expertise
            </label>
            <select
              id="new-task-expertise"
              className="field__input"
              value={draft.expertise}
              aria-invalid={errors.expertise !== null}
              aria-describedby={errors.expertise ? 'new-task-expertise-error' : undefined}
              onChange={(event) =>
                // A <select> hands back a plain string; find() turns it back into the type.
                edit({ expertise: EXPERTISE_AREAS.find((area) => area === event.target.value) ?? '' })
              }
            >
              <option value="">Choose…</option>
              {EXPERTISE_AREAS.map((area) => (
                <option key={area} value={area}>
                  {EXPERTISE_LABELS[area]}
                </option>
              ))}
            </select>
            {errors.expertise && (
              <p id="new-task-expertise-error" className="field__error">
                {errors.expertise}
              </p>
            )}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="new-task-priority">
              Priority
            </label>
            <select
              id="new-task-priority"
              className="field__input"
              value={draft.priority}
              onChange={(event) =>
                edit({
                  priority:
                    PRIORITIES.find((priority) => priority === event.target.value) ??
                    EMPTY_DRAFT.priority,
                })
              }
            >
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {PRIORITY_LABELS[priority]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {createTask.error && (
          <p className="inline-error" role="alert">
            The task was not created. {createTask.error.message}
          </p>
        )}

        <div className="modal__buttons">
          <button type="submit" className="button button--primary" disabled={createTask.isPending}>
            Create and route
          </button>
          <button
            type="button"
            className="button button--quiet"
            onClick={() => dialogRef.current?.close()}
          >
            Discard
          </button>
        </div>
      </form>
    </dialog>
  );
}
