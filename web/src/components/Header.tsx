import type { Queue } from '../../../shared/queue';
import type { EngineScenario } from '../../../shared/types';
import type { ConnectionStatus } from '../api/stream';
import { ScenarioSelector } from './ScenarioSelector';

const CONNECTION_LABELS: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
};

interface HeaderProps {
  connection: ConnectionStatus;
  /** Null until the first snapshot has arrived. */
  queue: Queue | null;
  scenario: EngineScenario;
  onScenarioChange: (scenario: EngineScenario) => void;
  onNewTask: () => void;
}

export function Header({ connection, queue, scenario, onScenarioChange, onNewTask }: HeaderProps) {
  return (
    <header className="header">
      <h1 className="header__name">Routing Desk</h1>

      <span className={`connection connection--${connection}`}>
        <span className="connection__dot" aria-hidden="true" />
        {CONNECTION_LABELS[connection]}
      </span>

      {/* Counted from the same queue the sections are drawn from, so they cannot disagree. */}
      <dl className="counters">
        <Counter label="Needs attention" count={queue?.attention.length} isAttention />
        <Counter label="In flight" count={queue?.in_flight.length} />
        <Counter label="Assigned" count={queue?.assigned.length} />
      </dl>

      <div className="header__tools">
        <ScenarioSelector scenario={scenario} onChange={onScenarioChange} />
        <button type="button" className="button button--primary" onClick={onNewTask}>
          New task
        </button>
      </div>
    </header>
  );
}

interface CounterProps {
  label: string;
  /** Undefined until the first snapshot has arrived. */
  count: number | undefined;
  isAttention?: boolean;
}

function Counter({ label, count, isAttention = false }: CounterProps) {
  // Amber only while something actually needs the operator; a zero is not a warning.
  const raised = isAttention && count !== undefined && count > 0;

  return (
    <div className={`counter${raised ? ' counter--raised' : ''}`}>
      <dt className="counter__label">{label}</dt>
      <dd className="counter__count">{count ?? '–'}</dd>
    </div>
  );
}
