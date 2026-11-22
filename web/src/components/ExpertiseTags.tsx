import { EXPERTISE_LABELS } from '../../../shared/types';
import type { Expertise } from '../../../shared/types';

/** A contributor's expertise areas as a row of small tags. */
export function ExpertiseTags({ areas }: { areas: readonly Expertise[] }) {
  return (
    <span className="tag-list">
      {areas.map((area) => (
        <span key={area} className="tag">
          {EXPERTISE_LABELS[area]}
        </span>
      ))}
    </span>
  );
}
