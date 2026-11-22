import { ENGINE_SCENARIOS, ENGINE_SCENARIO_LABELS } from '../../../shared/types';
import type { EngineScenario } from '../../../shared/types';
import { isScripted, scenarioFrom } from '../lib/scenario';

interface ScenarioSelectorProps {
  scenario: EngineScenario;
  onChange: (scenario: EngineScenario) => void;
}

/**
 * Simulation only: scripts how the engine will treat the next routing request. It is
 * the test rig, not the product, so it wears the shared simulation treatment and sits
 * in the header rather than inside any product dialog.
 */
export function ScenarioSelector({ scenario, onChange }: ScenarioSelectorProps) {
  const scripted = isScripted(scenario);

  return (
    <div className={`sim-box scenario${scripted ? ' sim-box--scripted' : ''}`}>
      <label className="scenario__label" htmlFor="scenario-select">
        <span className="sim-box__label">Simulation</span>
        Next routing request
        {scripted && <span className="scenario__scripted">scripted</span>}
      </label>
      <select
        id="scenario-select"
        className="scenario__select"
        value={scenario}
        onChange={(event) => onChange(scenarioFrom(event.target.value))}
      >
        {ENGINE_SCENARIOS.map((option) => (
          <option key={option} value={option}>
            {ENGINE_SCENARIO_LABELS[option]}
          </option>
        ))}
      </select>
    </div>
  );
}
