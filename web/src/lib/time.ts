import type { Millis } from '../../../shared/types';

// Formatters are built once: constructing an Intl.DateTimeFormat is far more expensive
// than using one, and these run for every timeline and activity entry on every tick.
const timeOfDay = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const dayAndTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const fullDateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

/**
 * When something happened, as compactly as stays unambiguous: the time alone for
 * today ("14:02:31"), the day as well for anything older ("Nov 20, 14:02").
 */
export function formatEventTime(at: Millis, now: Millis): string {
  const isToday = new Date(at).toDateString() === new Date(now).toDateString();
  return isToday ? timeOfDay.format(at) : dayAndTime.format(at);
}

/** The full date and time, for tooltips and the Details block. */
export function formatFullDateTime(at: Millis): string {
  return fullDateTime.format(at);
}
