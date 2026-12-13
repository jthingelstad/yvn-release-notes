/** A task contains only the immutable object keys detached by the same
 * transaction. The original email belongs to the whole note. A failed
 * attempt leaves the task available even if the account has gone. */
import { randomUUID } from 'node:crypto';
import { keys } from './media.ts';
import type { NoteRecord } from '../domain/notes.ts';
import type { Objects } from './services.ts';
import type { Item } from './store-types.ts';

export type Cleanup = { pk: 'CLEANUP'; sk: string; owner: string; objects: string[] };
export function cleanupFor(owner: string, note: Item, file?: Item): Cleanup | null {
  const objects = new Set(keys((file ? { media: [file] } : note) as NoteRecord, owner));
  if (!file && typeof note.raw_key === 'string' && note.raw_key.startsWith('raw/')) objects.add(note.raw_key);
  return objects.size ? { pk: 'CLEANUP', sk: randomUUID(), owner, objects: [...objects] } : null;
}
interface Queue {
  finishCleanup(job: Cleanup): Promise<void>;
}
type Log = (fields: { event: string; pending: number }) => void;
export async function finishFiles(store: Queue, objects: Objects | undefined, job: Cleanup | null, log: Log) {
  if (!job || !objects) return;
  try {
    const results = await Promise.allSettled(
      job.objects.map(async (key) => {
        if (!key.startsWith('media/' + job.owner + '/') && !key.startsWith('raw/'))
          throw new Error('Unexpected cleanup key');
        await objects.remove(key);
      })
    );
    const pending = results.filter((r) => r.status === 'rejected').length;
    if (pending) {
      log({ event: 'cleanup-pending', pending });
      return;
    }
    await store.finishCleanup(job);
  } catch {
    log({ event: 'cleanup-pending', pending: job.objects.length });
  }
}
export async function retryFiles(
  store: Queue & { pendingCleanup(from?: string): Promise<Cleanup[]> },
  objects: Objects,
  log: Log
) {
  // Rotate through UUID order so a batch of persistent failures cannot
  // permanently block later work. Wrap around if the tail is empty.
  const tail = await store.pendingCleanup(randomUUID());
  const jobs = tail.length ? tail : await store.pendingCleanup();
  for (const job of jobs) await finishFiles(store, objects, job, log);
  return { attempted: jobs.length };
}
