import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useRosterApplyMutation, useRosterPreviewMutation } from '../api/queries';
import { rosterDialogView } from '../lib/rosterPreview';
import type { RosterDialogView } from '../lib/rosterPreview';

/** The file the operator chose. `bytes` is null when the browser could not read it. */
interface ChosenFile {
  name: string;
  bytes: ArrayBuffer | null;
}

/**
 * "Upload CSV…" and the dialog it leads to. An upload is two calls with the same bytes:
 * a preview that writes nothing, then — only if the operator says so — an apply that is
 * conditional on the roster still being the one that was previewed.
 */
export function RosterUpload() {
  const inputRef = useRef<HTMLInputElement>(null);
  const preview = useRosterPreviewMutation();
  const apply = useRosterApplyMutation();
  const [chosen, setChosen] = useState<ChosenFile | null>(null);

  async function handleChosen(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    // Cleared so that choosing the same file again — after fixing it in the
    // spreadsheet — still counts as a change.
    input.value = '';
    if (!file) return;

    apply.reset();
    // Read once and kept: the preview and the apply must send the very same bytes,
    // even if the file on disk is saved again while the dialog is open.
    let bytes: ArrayBuffer | null = null;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      bytes = null;
    }
    setChosen({ name: file.name, bytes });
    if (bytes) preview.mutate(bytes);
  }

  function closeDialog() {
    setChosen(null);
    preview.reset();
    apply.reset();
  }

  const view: RosterDialogView | null =
    chosen === null
      ? null
      : chosen.bytes === null
        ? { kind: 'rejected', message: 'The file could not be read from this computer.', errors: [] }
        : rosterDialogView(preview, apply);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(event) => void handleChosen(event)}
      />
      <button
        type="button"
        className="button button--small"
        onClick={() => inputRef.current?.click()}
      >
        Upload CSV…
      </button>

      {chosen && view && (
        <RosterDialog
          fileName={chosen.name}
          view={view}
          onApply={() => {
            if (chosen.bytes && preview.data) {
              apply.mutate({ file: chosen.bytes, expectedRosterVersion: preview.data.rosterVersion });
            }
          }}
          onPreviewAgain={() => {
            apply.reset();
            if (chosen.bytes) preview.mutate(chosen.bytes);
          }}
          onClose={closeDialog}
        />
      )}
    </>
  );
}

interface RosterDialogProps {
  fileName: string;
  view: RosterDialogView;
  onApply: () => void;
  onPreviewAgain: () => void;
  onClose: () => void;
}

/** A native modal dialog, like New task: the browser supplies the focus trap and Escape. */
function RosterDialog({ fileName, view, onApply, onPreviewAgain, onClose }: RosterDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  // The guard is for React's development double-run of effects, where a second
  // showModal() would throw.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const closeButton = (label: string) => (
    <button type="button" className="button" onClick={() => dialogRef.current?.close()}>
      {label}
    </button>
  );

  return (
    // onClose fires however the dialog was closed: Escape, or one of its buttons.
    <dialog
      ref={dialogRef}
      className="modal modal--roster"
      aria-labelledby="roster-upload-heading"
      onClose={onClose}
    >
      <div className="modal__form">
        <h2 id="roster-upload-heading" className="modal__title">
          Upload roster
        </h2>
        <p className="roster__file">{fileName}</p>

        {view.kind === 'checking' && <p role="status">Checking the file…</p>}

        {view.kind === 'rejected' && (
          <>
            <p className="inline-error" role="alert">
              {view.message}
            </p>
            {view.errors.length > 0 && (
              <ul className="roster__list" aria-label="Problems in the file">
                {view.errors.map((error, index) => (
                  // A file can have the same problem in the same place only once, but
                  // whole-file problems share a "where"; the position makes the key unique.
                  <li key={`${index}-${error.where}`} className="roster__item">
                    <span className="roster__name">{error.where}</span>
                    <span className="roster__line">{error.message}</span>
                  </li>
                ))}
              </ul>
            )}
            {view.errors.length > 0 && (
              <p className="roster__hint">Fix these in the spreadsheet, then upload the file again.</p>
            )}
          </>
        )}

        {view.kind === 'no_changes' && <p>{view.message}</p>}

        {view.kind === 'changes' && (
          <>
            <p>{view.summary}</p>
            <ul className="roster__list" aria-label="Changes, per contributor">
              {view.people.map((person) => (
                <li key={person.key} className="roster__item">
                  <span className="roster__name">{person.name}</span>
                  {person.lines.map((line) => (
                    <span key={line} className="roster__line">
                      {line}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
            <p className="roster__hint">
              Existing assignments are not affected. Nothing changes until you apply.
            </p>
          </>
        )}

        {view.kind === 'roster_changed' && (
          <p className="inline-error" role="alert">
            {view.message}
          </p>
        )}

        {view.kind === 'applied' && <p role="status">{view.message}</p>}

        <div className="modal__buttons">
          {view.kind === 'changes' && (
            <button
              type="button"
              className="button button--primary"
              disabled={view.isApplying}
              onClick={onApply}
            >
              Apply
            </button>
          )}
          {view.kind === 'roster_changed' && (
            <button type="button" className="button button--primary" onClick={onPreviewAgain}>
              Preview the same file again
            </button>
          )}
          {closeButton(
            view.kind === 'changes' || view.kind === 'roster_changed' || view.kind === 'checking'
              ? 'Cancel'
              : 'Close',
          )}
        </div>
      </div>
    </dialog>
  );
}
