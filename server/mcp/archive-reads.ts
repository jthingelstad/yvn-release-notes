/** Streaming reads for the two archive views used on launch and on the map. */
import type { Store } from '../../packages/backend/store.ts';
import { pins, type Pin } from '../../packages/backend/maps.ts';
import { writtenAt, type NoteRecord } from '../../packages/domain/notes.ts';
import { addDays, validDay } from '../../packages/domain/dates.ts';

export type ArchiveStore = Pick<Store, 'noteBatches'>;

/** Today is optional. A paused date with a note counts, an empty one
 * bridges the gap. Stop at the first missing, unpaused day. */
export async function currentRun(store: ArchiveStore, uid: string, today: string, paused: Set<string>) {
  let expected = today,
    current = 0,
    wrote = false;
  for await (const batch of store.noteBatches(uid, true)) {
    for (const row of batch) {
      const date = String(row.sk).split('#')[1]!;
      if (date > expected) continue;
      while (date < expected) {
        if (expected !== today && !paused.has(expected)) return { current, wrote };
        expected = addDays(expected, -1);
      }
      if (date === today) wrote = true;
      current++;
      if (date === '0001-01-01') return { current, wrote };
      expected = addDays(date, -1);
    }
  }
  return { current, wrote };
}

/** The note key already orders pins by date and id. Never construct
 * previews past the first pin that won't fit. Only the legacy count
 * needs the rest of the archive. */
export async function pinPage(
  store: ArchiveStore,
  uid: string,
  birthday: string,
  after: string[] | null,
  totals: boolean,
  matches: (note: NoteRecord) => boolean,
  room: number
) {
  const shown: (Pin & { written_at: string | null })[] = [];
  let count = 0,
    bytes = 0,
    more = false;
  const start =
    !totals && after && validDay(after[0]!) && /^[a-zA-Z0-9_-]{1,200}$/.test(after[1]!)
      ? 'NOTE#' + after.join('#')
      : undefined;
  for await (const batch of store.noteBatches(uid, false, start)) {
    count += batch.length;
    if (more) continue;
    for (const note of batch as NoteRecord[]) {
      if (after && String(note.sk) <= 'NOTE#' + after.join('#')) continue;
      if (!matches(note)) continue;
      const pin = pins([note], birthday)[0];
      if (!pin) continue;
      const view = { ...pin, written_at: writtenAt(note) || null };
      const cost = Buffer.byteLength(JSON.stringify(view));
      if (shown.length && bytes + cost > room) {
        more = true;
        if (!totals) return { count, shown, more };
        break;
      }
      shown.push(view);
      bytes += cost;
    }
  }
  return { count, shown, more };
}
