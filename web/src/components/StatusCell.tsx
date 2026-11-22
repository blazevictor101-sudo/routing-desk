import type { StatusCell as StatusCellContent } from '../lib/statusCell';

/** A queue row's status: one line of text and, while routing is on schedule, a meter. */
export function StatusCell({ cell }: { cell: StatusCellContent }) {
  return (
    <span className={`status-cell status-cell--${cell.tone}`}>
      {/* The full text is also the tooltip, because a narrow column truncates it. */}
      <span className="status-cell__text" title={cell.text}>
        {cell.text}
      </span>
      {cell.meterFraction !== null && (
        // Decorative: the elapsed time it draws is already in the text beside it.
        <span className="meter" aria-hidden="true">
          <span className="meter__fill" style={{ width: `${cell.meterFraction * 100}%` }} />
        </span>
      )}
    </span>
  );
}
