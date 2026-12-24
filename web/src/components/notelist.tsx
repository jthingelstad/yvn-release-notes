// A day's notes, each its words, its files, a meta line, then Edit, Where,
// Add files and Delete. An edit has the note's tags as chips (tag-field.tsx):
// those its field gave it and its #words, whose chip takes the #word out of
// the text too (Jamie's call 1). An edit shows its
// new words at once and a deleted note goes at once; a write that fails
// puts the note back as it was, saying why. After any of them the pages'
// data is fetched again, so every list shows the change.
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { api } from '../lib/api.ts';
import { FILES, sendFiles } from '../lib/files.ts';
import { NoteFiles } from './notefiles.tsx';
import { isPending } from '../lib/notecache.ts';
import { sayFor, type Line, type Problem } from '../lib/say.ts';
import { fieldOnly, named, noteChips, removingNoteTag, type Tag } from '../lib/tags.ts';
import type { Note } from '../lib/types.ts';
import { ErrorLine, LineText, useFocusLater } from './common.tsx';
import { NoteBody, NoteMedia, NoteMeta } from './notes.tsx';
import { FormatBar, formatKey } from './format-bar.tsx';
import { Icon } from './icon.tsx';
import { SavedNoteWhere } from './where.tsx';
import { TagField } from './tag-field.tsx';
import { useTagNames } from './tag-row.tsx';

export function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries();
}

interface ListProps {
  day: string;
  notes: Note[];
  tz: string;
  version: string;
}

export function NoteList({ day, notes, tz, version }: ListProps) {
  return (
    <div className="notes" id="notes">
      {notes.map((n) => (
        <NoteItem key={n.id} day={day} n={n} tz={tz} version={version} />
      ))}
    </div>
  );
}

type Mode =
  | { is: 'view' }
  // `over` is the note's revision as the edit opened: what it replaces.
  | { is: 'edit'; over?: string; draft?: string; field?: Tag[]; problem?: Problem }
  | { is: 'where' }
  | { is: 'saving'; text: string; field: Tag[] }
  | { is: 'ask'; line?: Line }
  | { is: 'deleting' }
  | { is: 'files'; line: Line; done: boolean };

function NoteItem({ day, n, tz, version }: { day: string; n: Note; tz: string; version: string }) {
  const [mode, setMode] = useState<Mode>({ is: 'view' });
  const refresh = useRefresh();
  const pick = useRef<HTMLInputElement>(null);
  const article = useRef<HTMLElement>(null);
  const focusLater = useFocusLater();
  const path = `/api/days/${day}/notes/${encodeURIComponent(n.id)}`;

  // Written here a moment ago and not yet saved: the words alone.
  if (isPending(n)) {
    return (
      <article className="note pending">
        <p className="meta" role="status">
          Saving…
        </p>
        <NoteBody n={n} />
      </article>
    );
  }

  // Photos, recordings or PDFs from this device, after the note's own.
  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setMode({ is: 'files', line: '', done: false });
    const out = await sendFiles(files, (t) => setMode({ is: 'files', line: t, done: false }));
    const r = out.problem ? null : await api('POST', `${path}/media`, { uploads: out.sent });
    if (r && r.ok) {
      await refresh();
      setMode({ is: 'view' });
      return;
    }
    setMode({ is: 'files', line: sayFor(out.problem || r!.data), done: true });
  };

  // The new words show while they save; a failure opens the edit again,
  // with them in it.
  // The field's tags go up whole, so one taken off there leaves the note;
  // the #words in the text are its tags as well, whatever is sent.
  // Words changed elsewhere meanwhile are never replaced unasked: the API
  // answers with their revision, and saving again replaces those.
  const save = async (text: string, field: Tag[], over?: string) => {
    setMode({ is: 'saving', text, field });
    const r = await api('PUT', path, { text, tags: field.map((t) => t.name), revision: over });
    if (!r.ok) {
      const now = r.data.error === 'note-changed' ? String(r.data.revision) : over;
      setMode({ is: 'edit', over: now, draft: text, field, problem: { ...r.data, draft: 'copy' } });
      if (now !== over) await refresh();
      return;
    }
    await refresh();
    setMode({ is: 'view' });
  };

  // Gone from the list at once, focus on to the next note (or the form).
  // A failure brings it back, asking again.
  const remove = async () => {
    const next =
      article.current?.nextElementSibling?.querySelector<HTMLElement>('.actions button') ||
      document.querySelector<HTMLElement>('#note-form textarea');
    setMode({ is: 'deleting' });
    focusLater(() => next);
    const r = await api('DELETE', path);
    if (r.ok || r.status === 404) return refresh();
    setMode({ is: 'ask', line: sayFor(r.data, 'That didn’t work. Try again.') });
  };

  const saving = mode.is === 'saving' ? noteChips(mode.text, mode.field) : null;
  const shown =
    mode.is === 'saving'
      ? {
          ...n,
          text: mode.text,
          parts: undefined,
          tags: saving!.map((t) => t.key),
          tag_names: saving!.map((t) => t.name)
        }
      : n;
  return (
    <article className="note" ref={article} hidden={mode.is === 'deleting'}>
      {mode.is === 'edit' ? (
        <EditForm
          n={n}
          draft={mode.draft}
          field={mode.field}
          problem={mode.problem}
          onSave={(text, field) => save(text, field, mode.over)}
          onCancel={() => setMode({ is: 'view' })}
        />
      ) : (
        <NoteBody n={shown} />
      )}
      <NoteMedia day={day} n={n} version={version} />
      {mode.is === 'edit' && <NoteFiles n={n} path={path} onRemoved={refresh} />}
      <NoteMeta n={n} day={day} tz={tz} cls="meta" />
      {mode.is === 'where' && (
        <SavedNoteWhere
          path={path}
          has={!!n.place}
          onDone={() => {
            setMode({ is: 'view' });
            focusLater(() => article.current?.querySelector<HTMLElement>('.actions button[aria-label="Where"]'));
          }}
        />
      )}
      <div className="actions" hidden={mode.is === 'edit' || mode.is === 'where'}>
        {mode.is === 'view' && (
          <>
            <button
              className="quiet icon-button"
              type="button"
              aria-label="Edit"
              title="Edit"
              onClick={() => setMode({ is: 'edit', over: n.revision })}
            >
              <Icon name="edit" />
            </button>
            <button
              className="quiet icon-button"
              type="button"
              aria-label="Where"
              title="Where"
              onClick={() => setMode({ is: 'where' })}
            >
              <Icon name="where" />
            </button>
            <button
              className="quiet icon-button"
              type="button"
              aria-label="Add files"
              title="Add files"
              onClick={() => pick.current?.click()}
            >
              <Icon name="files" />
            </button>
            <button
              className="quiet danger icon-button"
              type="button"
              aria-label="Delete"
              title="Delete"
              onClick={() => setMode({ is: 'ask' })}
            >
              <Icon name="delete" />
            </button>
          </>
        )}
        {mode.is === 'saving' && (
          <span className="confirm" role="status">
            Saving…
          </span>
        )}
        {mode.is === 'ask' && (
          <AskDelete n={n} line={mode.line} onDelete={remove} onKeep={() => setMode({ is: 'view' })} />
        )}
        {mode.is === 'files' && (
          <>
            <span className="confirm" role="status">
              <LineText line={mode.line} />
            </span>
            {mode.done && (
              <button className="quiet" type="button" onClick={() => setMode({ is: 'view' })}>
                OK
              </button>
            )}
          </>
        )}
      </div>
      <input
        ref={pick}
        type="file"
        multiple
        accept={FILES}
        hidden
        onChange={(e) => {
          const files = [...(e.currentTarget.files || [])];
          e.currentTarget.value = '';
          addFiles(files);
        }}
      />
    </article>
  );
}

function EditForm({
  n,
  draft,
  field: kept,
  problem: failed,
  onSave,
  onCancel
}: {
  n: Note;
  draft?: string;
  field?: Tag[];
  problem?: Problem;
  onSave: (text: string, field: Tag[]) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(draft ?? n.text);
  // The tags its words don't carry: the field's, to keep or take off.
  const [field, setField] = useState<Tag[]>(() => kept ?? fieldOnly(n.text || '', named(n.tags, n.tag_names)));
  const offer = useTagNames();
  const area = useRef<HTMLTextAreaElement>(null);
  const chips = noteChips(text, field);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(text, field);
  };
  return (
    <form className="edit" noValidate onSubmit={submit}>
      <textarea
        ref={area}
        name="text"
        dir="auto"
        autoFocus
        rows={Math.min(12, Math.max(3, text.split('\n').length + 1))}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={n.markup === 'rich' ? (e) => formatKey(e, area, text, setText) : undefined}
        aria-label="Edit this note"
      />
      {/* A note keeps the way it was written: plain text stays plain. */}
      {n.markup === 'rich' && <FormatBar area={area} text={text} onText={setText} />}
      <TagField
        tags={chips}
        offer={offer}
        onAdd={(t) => setField([...field, t])}
        onRemove={(t) => {
          const next = removingNoteTag(text, field, t.key);
          setText(next.text);
          setField(next.field);
        }}
      />
      <div className="row">
        <button className="go small" type="submit">
          Save
        </button>
        <button className="quiet" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine line={failed ? sayFor(failed) : null} />
    </form>
  );
}

function AskDelete({ n, line, onDelete, onKeep }: { n: Note; line?: Line; onDelete: () => void; onKeep: () => void }) {
  const files = !!(n.media && n.media.length);
  const question =
    n.source === 'email'
      ? files
        ? 'Delete this note and the email it came in, with its photos and recordings?'
        : 'Delete this note and the email it came in?'
      : files
        ? 'Delete this note, with its photos and recordings?'
        : 'Delete this note?';
  return (
    <>
      <span className="confirm" role={line ? 'alert' : undefined}>
        <LineText line={line || question} />
      </span>
      {/* Asked again after a failure: focus on Delete, to try again. */}
      <button className="quiet danger" type="button" autoFocus={!!line} onClick={onDelete}>
        Delete
      </button>
      <button className="quiet" type="button" onClick={onKeep}>
        Keep it
      </button>
    </>
  );
}
