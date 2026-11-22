import { useState } from 'react';
import { buildQueue } from '../../shared/queue';
import type { TaskDetail, TaskSummary } from '../../shared/types';
import { useStateQuery } from './api/queries';
import { useEventStream } from './api/stream';
import { ActivityFeed } from './components/ActivityFeed';
import { ContributorsPanel } from './components/ContributorsPanel';
import { Header } from './components/Header';
import { LoadState } from './components/LoadState';
import { NewTaskModal } from './components/NewTaskModal';
import { Queue } from './components/Queue';
import { TaskDrawer } from './components/TaskDrawer';
import { useHashTask } from './hooks/useHashTask';
import { useNow } from './hooks/useNow';
import { useScenario } from './hooks/useScenario';
import { useShownLoadError } from './hooks/useShownLoadError';
import { useTaskCommands } from './hooks/useTaskCommands';
import type { RowAction } from './lib/rowAction';

export function App() {
  const stateQuery = useStateQuery();
  const connection = useEventStream();
  const [scenario, chooseScenario] = useScenario();
  const { openTaskId, openTask, closeTask } = useHashTask();
  const commands = useTaskCommands({ openTaskId, openTask, scenario });
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  // The one clock on the page. Until a snapshot has measured the offset, the browser's
  // own clock stands in; nothing that shows a timer is drawn before then anyway.
  const now = useNow(stateQuery.data?.clockOffsetMs ?? 0);

  // A failed refetch keeps the last good snapshot on screen (the connection banner says
  // it may be stale); only a desk that has never loaded shows the error instead — and
  // keeps showing it while the next attempt is in flight, rather than flashing "Loading…".
  const snapshot = stateQuery.data?.snapshot ?? null;
  const loadError = useShownLoadError('desk', stateQuery.error, snapshot !== null);
  const retryLoad = () => void stateQuery.refetch();

  // Built once per tick and shared, so the sections and the header counters cannot disagree.
  const queue = snapshot ? buildQueue(snapshot.tasks, now, snapshot.config) : null;

  function handleRowAction(task: TaskSummary, action: RowAction) {
    switch (action.kind) {
      case 'retry':
        // Exactly one click: sent with the version this row was showing.
        commands.start(task, { kind: 'run', command: { kind: 'reroute' } });
        break;
      case 'offer':
        commands.start(task, { kind: 'pick' });
        break;
      case 'review':
        openTask(task.id);
        break;
    }
  }

  function handleTaskCreated(task: TaskDetail) {
    setIsCreatingTask(false);
    // Show the operator where the new task went, and that routing has started.
    openTask(task.id);
  }

  return (
    <div className="app">
      <Header
        connection={connection}
        queue={queue}
        scenario={scenario}
        onScenarioChange={chooseScenario}
        onNewTask={() => setIsCreatingTask(true)}
      />

      {/* Always in the page, so a screen reader announces the text when it appears. */}
      <p className="connection-banner" role="status" aria-live="polite">
        {connection === 'reconnecting' && 'Connection lost — what you see may be out of date.'}
      </p>

      <div className="app__workspace">
        <div className="app__scroll">
          <div className="app__columns">
            <main className="app__main">
              {snapshot && queue ? (
                <Queue
                  queue={queue}
                  now={now}
                  config={snapshot.config}
                  openTaskId={openTaskId}
                  actionsDisabled={commands.isRunning}
                  onOpenTask={openTask}
                  onRowAction={handleRowAction}
                />
              ) : (
                <LoadState
                  loadingText="Loading the queue…"
                  failedText="The queue could not be loaded."
                  error={loadError}
                  onRetry={retryLoad}
                />
              )}
            </main>

            <aside className="app__side" aria-label="Contributors and activity">
              <ContributorsPanel
                contributors={snapshot?.contributors ?? null}
                loadError={loadError}
                onRetryLoad={retryLoad}
                onOpenTask={openTask}
              />
              <ActivityFeed
                events={snapshot?.recentEvents ?? null}
                now={now}
                loadError={loadError}
                onRetryLoad={retryLoad}
                onOpenTask={openTask}
              />
            </aside>
          </div>
        </div>

        {openTaskId !== null && (
          <TaskDrawer
            taskId={openTaskId}
            now={now}
            config={snapshot?.config ?? null}
            commands={commands}
            onClose={closeTask}
          />
        )}
      </div>

      {isCreatingTask && (
        <NewTaskModal
          scenario={scenario}
          onClose={() => setIsCreatingTask(false)}
          onCreated={handleTaskCreated}
        />
      )}
    </div>
  );
}
