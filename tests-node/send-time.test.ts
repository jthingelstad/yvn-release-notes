// "Starts tomorrow" in Settings: only when today really has no email.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDue, localNow, startsTomorrow } from '../packages/domain/send-time.ts';
import { Subscriber } from '../packages/backend/store-types.ts';

const base = {
    pk: 'USER#u',
    email: 'ada@example.com',
    birthday: '1981-06-14',
    tz: 'America/Chicago',
    send_time: '13:00',
    status: 'active',
    last_sent_date: '2026-10-12'
  },
  at = (iso: string) => Date.parse(iso) / 1000,
  says = (now: string, to: object, from: object = {}) =>
    startsTomorrow(
      Subscriber.fromItem({ ...base, ...from }),
      Subscriber.fromItem({ ...base, ...from, ...to }),
      at(now)
    );

test('a time already past says so, and one a run can still reach does not', () => {
  const noon = '2026-10-13T17:07:00Z';
  assert.equal(says(noon, { send_time: '07:00' }), true);
  assert.equal(says(noon, { send_time: '09:30' }), false, 'the 12:15 run sends it');
  assert.equal(says(noon, { send_time: '09:15' }), true, 'its window closes at 12:15, as that run starts');
  assert.equal(says(noon, { send_time: '17:00' }), false);
  // Ten to twelve: 9:00 is still in its window, but no run comes before noon.
  assert.equal(says('2026-10-13T16:52:00Z', { send_time: '09:00' }), true);
  assert.equal(says('2026-10-13T16:44:00Z', { send_time: '09:00' }), false);
  // Late in the day: the next run is tomorrow's.
  assert.equal(says('2026-10-14T04:52:00Z', { send_time: '23:45' }), true);
});
test('nothing is said when the email went, or a run at work may be sending it', () => {
  const early = { send_time: '07:00' };
  assert.equal(says('2026-10-13T19:00:00Z', early, { last_sent_date: '2026-10-13' }), false);
  // 1:00 pm, the old time: its run has just begun, and still has the old setting.
  assert.equal(says('2026-10-13T18:00:00Z', early), false);
  assert.equal(says('2026-10-13T18:03:00Z', early), false);
  assert.equal(says('2026-10-13T18:07:00Z', early), true);
  // The last run for the new time has just begun, and may have read it.
  assert.equal(says('2026-10-13T16:46:00Z', { send_time: '09:00' }), false);
});
test('a city counts by its own day', () => {
  const morning = { send_time: '06:00' },
    paris = { tz: 'Europe/Paris' },
    tokyo = { tz: 'Asia/Tokyo' };
  // 5:20 am in Chicago is 12:20 pm in Paris.
  assert.equal(says('2026-10-13T10:20:00Z', paris, morning), true);
  // 10:20 pm in Chicago, today's sent: Tokyo is on tomorrow, past its 6:00.
  assert.equal(says('2026-10-14T03:20:00Z', tokyo, { ...morning, last_sent_date: '2026-10-13' }), true);
  // 1:20 pm in Chicago is 3:20 am in Tokyo: that day's email is still to come.
  assert.equal(says('2026-10-13T18:20:00Z', tokyo, { ...morning, last_sent_date: '2026-10-13' }), false);
  // West, back onto a day whose email came.
  assert.equal(
    says('2026-10-13T22:20:00Z', { tz: 'America/Chicago' }, { ...morning, ...tokyo, last_sent_date: '2026-10-14' }),
    false
  );
});
test('a stopped or paused account hears about that instead', () => {
  const noon = '2026-10-13T17:07:00Z',
    early = { send_time: '07:00' },
    pause = (from: string, through: string) => ({ pause_from: from, pause_through: through });
  assert.equal(says(noon, early, { status: 'stopped' }), false);
  assert.equal(says(noon, early, pause('2026-10-13', '2026-10-13')), false);
  assert.equal(says(noon, early, pause('2026-10-14', '2026-10-15')), false, 'tomorrow has none either');
  assert.equal(says(noon, early, pause('2026-10-01', '2026-10-12')), true);
});
test('through a whole day it agrees with the runs the sender makes', () => {
  // The autumn day of 25 hours, a change every five minutes past a quarter.
  const start = at('2026-11-01T05:00:00Z'),
    end = at('2026-11-02T06:00:00Z');
  for (const send_time of ['00:00', '01:30', '06:00', '21:15', '23:45'])
    for (let now = start + 420; now < end; now += 900) {
      const sub = Subscriber.fromItem({ ...base, send_time, last_sent_date: '2026-10-31' });
      let sent = false;
      for (let run = Math.ceil(now / 900) * 900; run < end; run += 900) sent ||= isDue(sub, localNow(run, sub.tz));
      assert.equal(startsTomorrow(sub, sub, now), !sent, `${send_time} at ${localNow(now, sub.tz).iso}`);
    }
});
