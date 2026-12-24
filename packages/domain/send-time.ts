/** When a subscriber's morning email is due, for the sender (workers/send.ts)
 * and for what Settings says after a change (packages/backend/accounts.ts). */
import { addDays } from './dates.ts';

export const WINDOW = 3 * 3600,
  /** The sender's schedule: every quarter hour (SenderSchedule, infra/template.yaml). */
  TICK = 900,
  /** How long a run, or its retry, may still be at work after its tick. */
  RUNNING = 300;

/** What decides it, as Subscriber (packages/backend/store-types.ts) has it. */
export interface Mailed {
  tz: string;
  send_time: string;
  status: string;
  last_sent_date: string | null;
  pausedOn(day: string): boolean;
}
export interface LocalTime {
  day: string;
  hour: number;
  minute: number;
  second: number;
  iso: string;
}
export function localNow(now: number, tz: string): LocalTime {
  const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(now * 1000)),
    read = (key: string) => parts.find((p) => p.type === key)!.value,
    day = `${read('year')}-${read('month')}-${read('day')}`,
    hour = Number(read('hour')),
    minute = Number(read('minute')),
    second = Number(read('second')),
    wall = Date.parse(`${day}T${read('hour')}:${read('minute')}:${read('second')}Z`) / 1000,
    offset = wall - Math.floor(now),
    sign = offset < 0 ? '-' : '+';
  return {
    day,
    hour,
    minute,
    second,
    iso: `${day}T${read('hour')}:${read('minute')}:${read('second')}${sign}${String(Math.floor(Math.abs(offset) / 3600)).padStart(2, '0')}:${String(Math.floor((Math.abs(offset) % 3600) / 60)).padStart(2, '0')}`
  };
}
export function isDue(sub: Pick<Mailed, 'send_time' | 'last_sent_date'>, local: LocalTime): boolean {
  if (sub.last_sent_date && sub.last_sent_date >= local.day) return false;
  const [h, m] = sub.send_time.split(':').map(Number),
    start = h! * 3600 + m! * 60,
    now = local.hour * 3600 + local.minute * 60 + local.second;
  return start <= now && now < Math.min(start + WINDOW, 86400);
}

/** Whether a change of send time or city, just saved, leaves today with no
 * email: none has gone, and no run still to come today will find it due. It
 * says no when unsure: a run at work now may have read either setting. A
 * stopped or paused account hears about that instead. */
export function startsTomorrow(before: Mailed, after: Mailed, now: number): boolean {
  const today = localNow(now, after.tz).day,
    last = Math.floor(now / TICK) * TICK,
    next = Math.ceil(now / TICK) * TICK,
    running = (sub: Mailed) => isDue(sub, localNow(last, sub.tz));
  if (after.status !== 'active' || after.pausedOn(today) || after.pausedOn(addDays(today, 1))) return false;
  if (after.last_sent_date && after.last_sent_date >= today) return false;
  if (now - last < RUNNING && (running(before) || running(after))) return false;
  const local = localNow(next, after.tz),
    [h, m] = after.send_time.split(':').map(Number);
  // The next run is tomorrow's, or comes after today's window has closed.
  return (
    local.day !== today ||
    local.hour * 3600 + local.minute * 60 + local.second >= Math.min(h! * 3600 + m! * 60 + WINDOW, 86400)
  );
}
