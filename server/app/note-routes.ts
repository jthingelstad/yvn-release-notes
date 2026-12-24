import { randomUUID } from 'node:crypto';
import { ApiError, SessionService, reject } from '../../packages/backend/sessions.ts';
import { chosenPlace, notePlace } from '../../packages/backend/accounts.ts';
import { attachUploads, startUpload } from '../../packages/backend/uploads.ts';
import { mediaLinks, noteView, dayView, wordsRevision } from '../../packages/backend/views.ts';
import type { Item } from '../../packages/backend/store-types.ts';
import { collect, type Link } from '../../packages/backend/links.ts';
import { unlockedBy } from '../../packages/backend/badges.ts';
import type { Unlocked } from '../../packages/domain/badges.ts';
import { cleanupFor, finishFiles } from '../../packages/backend/cleanup.ts';
import * as media from '../../packages/backend/media.ts';
import { keepDay, placeOf } from '../../packages/backend/weather.ts';
import { localDay, iso, validTimezone } from '../../packages/domain/dates.ts';
import { computeVersion } from '../../packages/domain/version.ts';
import { noteTags, tagFields } from '../../packages/domain/tags.ts';
import { isRich, RICH } from '../../packages/domain/rich.ts';
import { WEB_NOTES_A_DAY, noteWords } from '../../packages/domain/notes.ts';
import { again, badgeEvents, recordActivity } from '../../packages/backend/activity.ts';
import type { ActivityEvent } from '../../packages/domain/activity.ts';
import { json, body, dayFrom, tagsFrom, textFrom } from './requests.ts';
/** What an edit or new files earned, for the activity log only: nothing is
 * marked seen, so the email still tells of it. Nothing with badges off. */
async function earned(service: SessionService, uid: string, p: Item, saved: Item, old: Item): Promise<Unlocked[]> {
  if (p.badges === false) return [];
  try {
    return await unlockedBy(service.context.store, uid, p, localDay(service.context.now, String(p.tz)), saved, old);
  } catch {
    service.log({ event: 'badges-error', user: uid, date: String(saved.sk).split('#')[1]! });
    return [];
  }
}
async function keepWeather(service: SessionService, uid: string, p: Item, day: string, changed = false): Promise<void> {
  try {
    await keepDay(
      service.context.store,
      uid,
      placeOf(p),
      String(p.tz),
      day,
      localDay(service.context.now, String(p.tz)),
      service.weatherFetch,
      iso(service.context.now),
      changed
    );
  } catch {
    service.log({ event: 'weather-error', user: uid, date: day });
  }
}
/** After a write whose answer may have been lost: the note, when it is there
 * with these files. Otherwise the files are removed, unless the note can't be
 * read or lists them, since an orphan file beats a note without its file. */
async function landed(
  service: SessionService,
  uid: string,
  day: string,
  id: string,
  files: Item[]
): Promise<Item | null> {
  const { store, objects } = service.context;
  let note: Item | null;
  try {
    note = await store.note(uid, day, id, true);
  } catch {
    return null;
  }
  const listed = new Set(((note?.media as Item[] | undefined) ?? []).map((m) => m.key)),
    orphans = files.filter((f) => !listed.has(f.key));
  for (const file of orphans) await objects.remove(String(file.key));
  return note && !orphans.length ? note : null;
}
/** Whether a note already saved is the one being sent again. */
const sameNote = (note: Item, text: string, tags: Item, files: number): boolean =>
  wordsRevision(note) === wordsRevision({ text, ...tags }) &&
  ((note.media as Item[] | undefined) ?? []).length === files;
export async function noteRoutes(service: SessionService, pattern: string, args: string[]): Promise<Response | null> {
  if (pattern !== '/api/uploads' && !pattern.startsWith('/api/days/{date}/')) return null;
  if (pattern === '/api/uploads') return json(await startUpload(service, await body(service.request)));
  const { uid, profile: p } = await service.account(),
    ctx = service.context,
    store = ctx.store,
    method = service.request.method,
    day = dayFrom(p, args[0], ctx.now),
    id = args[1],
    links = mediaLinks(ctx.objects, uid),
    // The activity log (packages/domain/activity.ts), once a change is saved.
    record = (events: ActivityEvent[]) => recordActivity(store, uid, ctx.now, events, (f) => service.log(f));
  if (pattern === '/api/days/{date}/place') {
    if (method === 'PUT') {
      const place = chosenPlace((await body(service.request)).place);
      delete place.from;
      await store.setDayPlace(uid, day, place);
    } else await store.clearDayPlace(uid, day);
    // The day alone: where shows on the day itself.
    await record([
      { kind: method === 'PUT' ? 'place.set' : 'place.removed', id: again(day), fields: { via: 'web', day } }
    ]);
    await keepWeather(service, uid, p, day, true);
    const own = await store.dayPlace(uid, day, true),
      sky = (await store.weatherBetween(uid, day, day, true))[day],
      view = await dayView(p, day, [], sky, undefined, own);
    return json(
      Object.fromEntries(['date', 'where', 'weather'].filter((k) => Object.hasOwn(view, k)).map((k) => [k, view[k]]))
    );
  }
  if (pattern === '/api/days/{date}/notes') {
    const b = await body(service.request),
      text = textFrom(b, Boolean(b.uploads)),
      // Checked before any file is claimed.
      given = tagsFrom(b),
      place = b.place != null ? notePlace(b.place) : null,
      // The text's hashtags follow the tags field (docs/TAGS.md).
      tags = tagFields(noteTags(text, given)) as Item,
      // The page names its draft, so Save pressed again after an answer was
      // lost finds the note already kept instead of writing it twice.
      draft = typeof b.draft === 'string' && /^[0-9a-f]{20}$/.test(b.draft) ? 'w-' + b.draft : null,
      kept = draft ? await store.note(uid, day, draft, true) : null;
    if (kept && sameNote(kept, text, tags, Array.isArray(b.uploads) ? b.uploads.length : 0))
      return json(await noteView(kept, String(p.tz), Boolean(p.transcribe), links), 201);
    // A count, on the plain table: the note's own write proves the session.
    // Only a note that can be saved counts.
    if ((await service.rawStore.count(`webnotes:${uid}`, Math.floor(ctx.now / 86400), 86400)) > WEB_NOTES_A_DAY)
      reject(429, 'note-limit');
    const files = b.uploads ? await attachUploads(service, uid, b.uploads) : [],
      noteId = draft && !kept ? draft : 'w-' + randomUUID().replace(/-/g, '').slice(0, 20),
      item: Item = {
        version: computeVersion(String(p.birthday), day).toString(),
        text,
        source: 'web',
        written_at: iso(ctx.now),
        tz: validTimezone(b.tz) ? b.tz : p.tz,
        // Rich text (docs/RICH-TEXT.md) is the note's own, from its writing:
        // the form asks for it, and anything else is plain.
        ...(b.markup === RICH ? { markup: RICH } : {})
      },
      named = await collect(text, { fetch: ctx.fetchTitle, rich: b.markup === RICH });
    if (named.length) item.links = named;
    Object.assign(item, tags);
    if (files.length) item.media = files.map((f, i) => ({ n: i + 1, ...f }));
    if (place) item.place = place;
    try {
      if (!(await store.putNote(uid, day, noteId, item))) {
        // The same draft, sent twice at once: the other one is the note.
        for (const file of files) await ctx.objects.remove(String(file.key));
        const first = await store.note(uid, day, noteId, true);
        if (!first || !sameNote(first, text, tags, files.length)) reject(409, 'busy');
        return json(await noteView(first, String(p.tz), Boolean(p.transcribe), links), 201);
      }
    } catch (error) {
      if (error instanceof ApiError || !(await landed(service, uid, day, noteId, files))) throw error;
    }
    await keepWeather(service, uid, p, day);
    const saved = { sk: `NOTE#${day}#${noteId}`, ...item },
      view = await noteView(saved, String(p.tz), Boolean(p.transcribe), links);
    // What it earned, for the line under the form, and then seen, so the
    // email does not say it again. Never a reason to fail a saved note:
    // without it the answer just has no `unlocked`. Nothing with badges off.
    let unlocked: Unlocked[] | null = null;
    if (p.badges !== false)
      try {
        unlocked = await unlockedBy(store, uid, p, localDay(ctx.now, String(p.tz)), saved);
        const earned = unlocked.filter((u) => !u.album).map((u) => u.key);
        if (earned.length) await store.addSeenBadges(uid, earned, iso(ctx.now));
      } catch {
        service.log({ event: 'badges-error', user: uid, date: day });
      }
    await record([
      {
        kind: 'note.added',
        id: noteId,
        fields: { via: 'web', day, note: noteId, version: item.version, files: files.length }
      },
      ...badgeEvents(unlocked ?? [], 'web', day, noteId)
    ]);
    return json(unlocked ? { ...view, unlocked } : view, 201);
  }
  const old = id ? await store.note(uid, day, id, true) : null;
  if (!old) reject(404, 'note');
  if (pattern.endsWith('/media/{n}') && method === 'DELETE') {
    // One file off a note: the others keep their numbers. An emailed file
    // stays in the note's email, until the note goes.
    const n = Number(args[2]);
    let note: Item | null = old;
    for (let attempt = 0; attempt < 3 && note; attempt++) {
      const had = (note.media as Item[] | undefined) ?? [],
        entry = had.find((m) => Number(m.n) === n);
      if (!entry) reject(404, 'media');
      if (had.length === 1 && !noteWords(String(note.text ?? ''))) reject(400, 'last-file');
      const job = cleanupFor(uid, note, entry);
      if (await store.removeMedia(note, n, iso(ctx.now), job)) {
        await finishFiles(store, ctx.objects, job, (f) => service.log(f));
        await record([{ kind: 'note.files', id: again(id!), fields: { via: 'web', day, note: id!, removed: 1 } }]);
        return json(
          await noteView(media.withoutFile(note, n, iso(ctx.now)), String(p.tz), Boolean(p.transcribe), links)
        );
      }
      note = await store.note(uid, day, id!, true);
    }
    if (!note) reject(404, 'note');
    reject(409, 'busy');
  }
  if (pattern.endsWith('/media/{n}')) {
    const entry = ((old.media as Item[]) ?? []).find((m) => Number(m.n) === Number(args[2])),
      url = entry ? await links(entry.key, String(entry.type)) : null;
    if (!url) reject(404, 'media');
    return json({}, 302, { location: url, 'cache-control': 'private, max-age=300' });
  }
  if (pattern.endsWith('/{id}/place')) {
    // Where a saved note was: set, changed or cleared by its owner, from
    // any channel's note. The day's weather follows, as for a new note.
    const place = method === 'PUT' ? notePlace((await body(service.request)).place) : null,
      item = await store.changeNotePlace(uid, day, id!, place);
    if (!item) reject(404, 'note');
    await record([
      { kind: 'note.edited', id: again(id!), fields: { via: 'web', day, note: id!, place: place ? 'set' : 'removed' } },
      ...badgeEvents(await earned(service, uid, p, item, old), 'web', day, id!)
    ]);
    await keepWeather(service, uid, p, day, true);
    return json(await noteView(item, String(p.tz), Boolean(p.transcribe), links));
  }
  if (pattern.endsWith('/media')) {
    const uploads = (await body(service.request)).uploads;
    let seen: Item = old,
      had = (old.media as Item[]) ?? [];
    if (Array.isArray(uploads) && had.length + uploads.length > media.MAX_FILES) reject(400, 'too-many-files');
    const files = await attachUploads(service, uid, uploads);
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (had.length + files.length > media.MAX_FILES) reject(400, 'too-many-files');
        const first = media.nextFile(seen),
          item = await store.addMedia(
            uid,
            day,
            id!,
            files.map((f, i) => ({ n: first + i, ...f })),
            had.length,
            iso(ctx.now),
            ((seen.media_gone as unknown[] | undefined) ?? []).length
          );
        if (item) {
          await record([
            { kind: 'note.files', id: again(id!), fields: { via: 'web', day, note: id!, added: files.length } },
            ...badgeEvents(await earned(service, uid, p, item, old), 'web', day, id!)
          ]);
          return json(await noteView(item, String(p.tz), Boolean(p.transcribe), links));
        }
        const current = await store.note(uid, day, id!, true);
        if (!current) reject(404, 'note');
        seen = current;
        had = (current.media as Item[]) ?? [];
      }
      reject(409, 'busy');
    } catch (error) {
      const note = await landed(service, uid, day, id!, files);
      if (!note) throw error;
      return json(await noteView(note, String(p.tz), Boolean(p.transcribe), links));
    }
  }
  if (method === 'PUT') {
    const b = await body(service.request),
      // An edit opened on words that have changed since says so, with the
      // mark of what is there now, so saving again is the owner's choice.
      stale = (now: Item): never => reject(409, 'note-changed', { revision: wordsRevision(now) }),
      sent = typeof b.revision === 'string';
    if (sent && b.revision !== wordsRevision(old)) stale(old);
    const text = textFrom(b, Boolean((old.media as Item[] | undefined)?.length)),
      // An edit keeps the note's markup, plain or rich, as it was written.
      named = await collect(text, { keep: old.links as Link[] | undefined, fetch: ctx.fetchTitle, rich: isRich(old) }),
      item = await store.updateNote(
        uid,
        day,
        id!,
        text,
        iso(ctx.now),
        named.map((l) => ({ ...l })),
        // Without a tags field the note keeps the tags its words didn't give it.
        noteTags(text, tagsFrom(b), old),
        sent ? old : null
      );
    if (!item) {
      const now = sent ? await store.note(uid, day, id!, true) : null;
      if (now) stale(now);
      reject(404, 'note');
    }
    await record([
      { kind: 'note.edited', id: again(id!), fields: { via: 'web', day, note: id! } },
      ...badgeEvents(await earned(service, uid, p, item, old), 'web', day, id!)
    ]);
    return json(await noteView(item, String(p.tz), Boolean(p.transcribe), links));
  }
  const job = cleanupFor(uid, old);
  if (!(await store.deleteWebNote(old, job))) reject(409, 'busy');
  await finishFiles(store, ctx.objects, job, (f) => service.log(f));
  await record([
    {
      kind: 'note.deleted',
      id: id!,
      fields: { via: 'web', day, note: id!, files: ((old.media as Item[] | undefined) ?? []).length }
    }
  ]);
  if (old.place) await keepWeather(service, uid, p, day, true);
  return json({ ok: true });
}
