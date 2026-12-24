// Today's number, its notes, and the form to add one.
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { AppLink, Bar, Failed, Loading, useTitle } from '../components/common.tsx';
import { VersionTap } from '../components/developer.tsx';
import { StreakLine } from '../components/days.tsx';
import { Icon } from '../components/icon.tsx';
import { NoteForm } from '../components/noteform.tsx';
import { NoteList } from '../components/notelist.tsx';
import { OnThisDay } from '../components/onthisday.tsx';
import { DayWhere } from '../components/where.tsx';
import { count, dayName } from '../lib/format.ts';
import { livedText } from '../../../packages/domain/version.ts';
import { useHashParams, useMe } from '../lib/nav.ts';
import { badgesQuery, todayQuery } from '../lib/queries.ts';
import type { Me, Today as TodayData } from '../lib/types.ts';

export function Today() {
  useTitle('Today');
  const today = useQuery(todayQuery);
  // The address, for the line that stands in for an empty day.
  const me = useMe();
  const t = today.data;

  return (
    <>
      <Bar />
      {today.isPending && <Loading />}
      {today.isError && <Failed />}
      {t && (me.data || me.isError) && <Day t={t} me={me.data} />}
    </>
  );
}

function Day({ t, me }: { t: TodayData; me?: Me }) {
  const initialTags = useHashParams('tag');
  // Past midnight the page turns to the new day, but a note being written
  // stays, with its files, on the day it was started until it is saved.
  const [writing, setWriting] = useState({ day: t.date, unsaved: false });
  const day = writing.unsaved ? writing.day : t.date;
  const onUnsaved = useCallback((unsaved: boolean) => setWriting({ day, unsaved }), [day]);
  const [, nm, nd] = t.next.date.split('-').map(Number);
  const on = new Date(2000, nm - 1, nd).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  return (
    <div id="day">
      <p className="dateline" id="date">
        {dayName(t.date)}
      </p>
      <VersionTap version={t.version} today={t.date} birthday={me?.birthday} tz={me?.tz ?? t.tz} />
      <p className="dots" id="dots" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <span key={i} className={i < t.dots ? 'on' : ''} />
        ))}
      </p>
      {/* What comes next and how the run is going, as one line under the dots. */}
      <div className="day-facts">
        <p className="hint" id="next">
          <span className="mono">{t.next.version}</span> ships {on}.
        </p>
        <StreakLine s={t.streak}>{me?.badges !== false && <BadgesLink />}</StreakLine>
      </div>
      {/* Weeks and days lived, a nod to Four Thousand Weeks; the email has it too. */}
      <p className="hint" id="lived">
        {livedText(t.lived)}
      </p>
      <p className="hint" id="paused" hidden={!t.paused_through}>
        {t.paused_through && `Emails paused through ${dayName(t.paused_through)}. Notes still count.`}
      </p>
      <DayWhere key={t.date} day={t.date} where={t.where} />

      <section className="writing" aria-labelledby="write-head">
        <h2 className="big notes-head" id="write-head">
          What changed today?
        </h2>
        <NoteForm
          key={day + ':' + initialTags.join('\n')}
          initialTags={initialTags}
          day={day}
          label={day === t.date ? 'Add to today' : `Add to ${dayName(day)}, the day you started this note`}
          onUnsaved={onUnsaved}
          placeholder="A few words, a photo, a voice memo…"
          submit="Save note"
          here={!!me && me.here !== false}
        />
      </section>
      <section className="saved-notes" aria-labelledby="notes-head">
        <h2 className="big notes-head" id="notes-head">
          Today’s notes
        </h2>
        <NoteList day={t.date} notes={t.notes} tz={t.tz} version={t.version} />
        <EmptyLine t={t} me={me} />
      </section>
      <OnThisDay />

      <AppLink className="quiet another-day" href="/day/">
        <Icon name="calendar" />
        Add notes for another day
      </AppLink>
    </div>
  );
}

// The way to the badges, with how many once they are counted. They are
// read after the page shows, so they never hold it up.
function BadgesLink() {
  const n = useQuery(badgesQuery).data?.count;
  return (
    <AppLink href="/badges/" id="badges-link">
      {n ? count(n, 'badge', 'badges') : 'Badges'}
    </AppLink>
  );
}

// No notes yet today: one quiet line where they will be. True whether or
// not today's email has gone, which this page can't tell. Someone with no
// notes at all yet also hears where the email comes from.
function EmptyLine({ t, me }: { t: TodayData; me?: Me }) {
  // Paused or stopped, no email comes today; the paused line says so.
  const hidden = t.notes.length > 0 || !!t.paused_through || me?.status === 'stopped' || !me?.email;
  return (
    <p className="hint empty-day" id="empty" hidden={hidden}>
      {!hidden && (
        <>
          Today’s email, for <span className="mono">{t.version}</span>, comes to <strong>{me!.email}</strong>. Reply to
          it, with photos or a voice memo if you like, or write here.
          {!t.streak.longest && !t.streak.current && (
            <>
              {' '}
              Add <strong>notes@yourversionnumber.com</strong> to your contacts so the emails don’t land in junk.
            </>
          )}
        </>
      )}
    </p>
  );
}
