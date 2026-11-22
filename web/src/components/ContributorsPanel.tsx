import { useState } from 'react';
import { taskRef } from '../../../shared/format';
import type { ContributorView, Expertise, Id } from '../../../shared/types';
import { useSetAvailabilityMutation, useSetExpertiseMutation } from '../api/queries';
import { expertiseChips } from '../lib/expertiseEdit';
import { ExpertiseTags } from './ExpertiseTags';
import { LoadState } from './LoadState';
import { RosterUpload } from './RosterUpload';

interface ContributorsPanelProps {
  /** Null until the first snapshot has arrived. */
  contributors: readonly ContributorView[] | null;
  loadError: Error | null;
  onRetryLoad: () => void;
  onOpenTask: (taskId: Id) => void;
}

export function ContributorsPanel(props: ContributorsPanelProps) {
  const { contributors, loadError, onRetryLoad, onOpenTask } = props;
  const setAvailability = useSetAvailabilityMutation();
  const setExpertise = useSetExpertiseMutation();
  // One editor at a time: the panel is narrow, and five chips per card would bury it.
  const [editingId, setEditingId] = useState<Id | null>(null);
  // Each mutation remembers its last call; its error belongs under that contributor only.
  const availabilityFailedId = setAvailability.isError
    ? setAvailability.variables.contributorId
    : null;
  const expertiseFailedId = setExpertise.isError ? setExpertise.variables.contributorId : null;

  return (
    <section className="panel" aria-labelledby="contributors-heading">
      <div className="panel__header">
        <h2 id="contributors-heading" className="panel__title">
          Contributors
        </h2>
        <div className="panel__tools">
          {/* A plain link: the server answers with an attachment, so the browser saves it. */}
          <a className="button button--small" href="/api/roster.csv">
            Download CSV
          </a>
          <RosterUpload />
        </div>
      </div>

      {contributors === null && (
        <LoadState
          loadingText="Loading contributors…"
          failedText="Contributors could not be loaded."
          error={loadError}
          onRetry={onRetryLoad}
        />
      )}

      {contributors?.length === 0 && <p className="panel__empty">There are no contributors.</p>}

      {contributors !== null && contributors.length > 0 && (
        <ul className="contributors">
          {contributors.map((contributor) => {
            const isEditing = editingId === contributor.id;

            return (
              <li
                key={contributor.id}
                className={`contributor${contributor.available ? '' : ' contributor--unavailable'}`}
              >
                <div className="contributor__head">
                  <span className="contributor__name">{contributor.name}</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch__input"
                      aria-label={`${contributor.name} is available for new offers`}
                      checked={contributor.available}
                      disabled={setAvailability.isPending}
                      onChange={(event) =>
                        setAvailability.mutate({
                          contributorId: contributor.id,
                          available: event.target.checked,
                        })
                      }
                    />
                    <span className="switch__track" aria-hidden="true" />
                    <span className="switch__state" aria-hidden="true">
                      {contributor.available ? 'Available' : 'Unavailable'}
                    </span>
                  </label>
                </div>

                <div className="contributor__meta">
                  {isEditing ? (
                    <ExpertiseEditor
                      contributor={contributor}
                      isSaving={setExpertise.isPending}
                      onChange={(expertise) =>
                        setExpertise.mutate({ contributorId: contributor.id, expertise })
                      }
                    />
                  ) : (
                    <ExpertiseTags areas={contributor.expertise} />
                  )}
                  <span className="contributor__load">{contributor.activeLoad} active</span>
                </div>

                <button
                  type="button"
                  className="link-button contributor__edit"
                  aria-expanded={isEditing}
                  aria-label={`${isEditing ? 'Stop editing' : 'Edit'} ${contributor.name}'s expertise`}
                  onClick={() => setEditingId(isEditing ? null : contributor.id)}
                >
                  {isEditing ? 'Done editing' : 'Edit expertise'}
                </button>

                {contributor.activeTasks.length > 0 && (
                  <ul className="contributor__tasks">
                    {contributor.activeTasks.map((held) => (
                      <li key={held.taskId} className="contributor__task">
                        <button
                          type="button"
                          className="link-button contributor__task-link"
                          onClick={() => onOpenTask(held.taskId)}
                        >
                          <span className="mono">{taskRef(held.taskId)}</span> {held.title}
                        </button>
                        <span className="contributor__task-status">{held.assignmentStatus}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {availabilityFailedId === contributor.id && (
                  <p className="inline-error" role="alert">
                    Availability was not changed. {setAvailability.error?.message}
                  </p>
                )}

                {expertiseFailedId === contributor.id && (
                  <p className="inline-error" role="alert">
                    Expertise was not changed. {setExpertise.error?.message}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface ExpertiseEditorProps {
  contributor: ContributorView;
  /** True while a save is in flight; clicks wait for it so each one starts from saved state. */
  isSaving: boolean;
  onChange: (expertise: Expertise[]) => void;
}

/**
 * All five areas as toggle buttons. There is no Save: one click is one change, sent at
 * once, like the availability switch above it. Like that switch it gates new offers
 * only — what the contributor already holds is not touched.
 */
function ExpertiseEditor({ contributor, isSaving, onChange }: ExpertiseEditorProps) {
  const chips = expertiseChips(contributor.expertise);
  const lockedReason = chips.find((chip) => chip.lockedReason !== null)?.lockedReason ?? null;
  const reasonId = `last-area-${contributor.id}`;

  return (
    <div className="expertise-edit">
      <div
        className="expertise-edit__chips"
        role="group"
        aria-label={`${contributor.name}'s expertise`}
        aria-busy={isSaving}
      >
        {chips.map((chip) => (
          <button
            key={chip.area}
            type="button"
            className={`chip${chip.held ? ' chip--on' : ''}`}
            aria-pressed={chip.held}
            aria-describedby={chip.lockedReason ? reasonId : undefined}
            // Only the last area is disabled. During a save the chips stay enabled and
            // ignore clicks instead: disabling the chip just clicked would drop keyboard focus.
            disabled={chip.next === null}
            onClick={() => {
              if (chip.next && !isSaving) onChange(chip.next);
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>
      {lockedReason && (
        <p id={reasonId} className="expertise-edit__note">
          {lockedReason}
        </p>
      )}
    </div>
  );
}
