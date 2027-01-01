// The profile, each change saved at once, and the way out: export, sign
// out, delete.
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  AppLink,
  Bar,
  Crumb,
  ErrorLine,
  Failed,
  Loading,
  useBusy,
  useFocusLater,
  useProblem,
  useTitle
} from '../components/common.tsx';
import { Avatar } from '../components/avatar.tsx';
import { CheckInSettings } from '../components/check-in-settings.tsx';
import { Connections } from '../components/connections.tsx';
import { ApiTokens } from '../components/api-tokens.tsx';
import { Icon } from '../components/icon.tsx';
import { SendTimeSelect, ZipExport } from '../components/fields.tsx';
import { PlacePicker } from '../components/placepicker.tsx';
import { SettingsGroup } from '../components/settings-group.tsx';
import { UnlockLine } from '../components/unlock.tsx';
import { api } from '../lib/api.ts';
import { BUILD, buildCommit, buildVersion } from '../lib/build.ts';
import { clock, longDate, pauseLine, zoneName, zoneShortDate, zoneTime } from '../lib/format.ts';
import { useMe, useSignedInAs } from '../lib/nav.ts';
import { PHOTO_ACCEPT, removePhoto, setPhoto } from '../lib/photo.ts';
import { signedIn } from '../lib/storage.ts';
import type { Me, Unlocked } from '../lib/types.ts';

const STOPPED: Record<string, string> = {
  unsubscribed: 'Stopped, because you unsubscribed.',
  bounce: 'Stopped, because an email to this address bounced.',
  complaint: 'Stopped, because an email was marked as spam.'
};

export function Settings() {
  useTitle('Settings');
  const me = useMe();
  const p = me.data;

  return (
    <>
      <Bar />
      <Crumb href="/you/">You</Crumb>
      <div className="settings-page">
        <div className="settings-heading">
          <h1>Settings</h1>
          <p className="lede">
            {p && (
              <>
                <span data-field="email">{p.email}</span>.{' '}
              </>
            )}
            Changes save as you go.
          </p>
        </div>
        {me.isPending && <Loading />}
        {me.isError && <Failed />}
        {p && !p.new && <Account p={p} />}

        {(!p || p.new) && <SignOut />}

        <p className="meta settings-foot">
          Release Notes is a hobby project by <a href="https://www.thingelstad.com/">Jamie Thingelstad</a>, who runs it
          and can read what’s stored. No ads, nothing sold. Page counts by Tinylytics, without cookies.
        </p>
      </div>
    </>
  );
}

function SignOut() {
  const signOut = useSignedInAs();
  return (
    <button
      className="quiet"
      type="button"
      id="signout"
      // Signing out does not depend on loading the profile.
      onClick={async () => {
        await api('POST', '/api/auth/signout');
        signedIn.drop();
        signOut('/#sign-in');
      }}
    >
      Sign out
    </button>
  );
}

// Signs out every other browser signed in to the account; this one stays.
function SignOutOthers() {
  const problem = useProblem();
  const [busy, run] = useBusy();
  const [ended, setEnded] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const go = () =>
    run(async () => {
      problem.clear();
      setEnded(null);
      const r = await api<{ ended: number }>('POST', '/api/auth/signout-others');
      if (!r.ok) return problem.show(r.data, button.current);
      setEnded(r.data.ended);
    });
  return (
    <>
      <div className="row">
        <button ref={button} className="quiet" type="button" id="signout-others" disabled={busy} onClick={go}>
          Sign out other devices
        </button>
      </div>
      <p className="aside saved" id="signout-others-done" role="status" hidden={ended === null}>
        {ended === 0
          ? 'You weren’t signed in anywhere else.'
          : `Signed out of ${ended === 1 ? 'one other device' : `${ended} other devices`}.`}
      </p>
      <ErrorLine line={problem.line} />
    </>
  );
}

// Each change saves at once; a failure shows in that section's error line,
// with focus back on the field.
function useSave() {
  const client = useQueryClient();
  return async (change: Record<string, unknown>, problem: ReturnType<typeof useProblem>, field: HTMLElement | null) => {
    problem.clear();
    const r = await api<Me>('PUT', '/api/me', change);
    if (r.ok) client.setQueryData(['me'], r.data);
    else problem.show(r.data, field);
    return r.ok ? r.data : null;
  };
}

// A setting shown as stored, or as just changed while it saves.
function useSetting<T>(stored: T) {
  const [pending, setPending] = useState<{ v: T } | null>(null);
  const [saved, setSaved] = useState(false);
  const problem = useProblem();
  const save = useSave();
  const change = async (v: T, body: Record<string, unknown>, field: HTMLElement | null) => {
    setPending({ v });
    setSaved(false);
    const now = await save(body, problem, field);
    setSaved(!!now);
    setPending(null); // back to what is stored
    return now;
  };
  return { value: pending ? pending.v : stored, saved, problem, change };
}

// The standing address (AGENTS.md, Who can write): a note or a photo by
// email any day, no reply needed. "New address" replaces it, and the old
// one files nothing from then on.
function Inbox({ p }: { p: Me }) {
  const client = useQueryClient();
  const problem = useProblem();
  const [busy, run] = useBusy();
  const [copied, setCopied] = useState(false);
  const newButton = useRef<HTMLButtonElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);

  const copy = async () => {
    problem.clear();
    try {
      await navigator.clipboard.writeText(p.inbox || '');
      setCopied(true);
    } catch {
      problem.show('Couldn’t copy it. Select the address and copy it from there.', copyButton.current);
    }
  };

  const replace = () =>
    run(async () => {
      problem.clear();
      setCopied(false);
      if (p.inbox && !window.confirm('Your current address will stop taking notes. Make a new one?')) return;
      const r = await api<{ inbox: string }>('POST', '/api/me/inbox');
      if (!r.ok) return problem.show(r.data, newButton.current);
      client.setQueryData(['me'], { ...p, inbox: r.data.inbox });
    });

  return (
    <section className="section" id="inbox">
      <h3>Write by email, any day</h3>
      <p className="value mono" data-field="inbox" hidden={!p.inbox}>
        {p.inbox}
      </p>
      <p className="hint">
        Send a note or a photo here whenever you like, no reply needed. It goes in for the day it arrives, from{' '}
        {p.email} only. Keep it to yourself: anyone could use it to send you mail.
      </p>
      <div className="row">
        <button ref={copyButton} className="quiet" type="button" id="inbox-copy" hidden={!p.inbox} onClick={copy}>
          Copy
        </button>
        <button ref={newButton} className="quiet" type="button" id="inbox-new" disabled={busy} onClick={replace}>
          {p.inbox ? 'New address' : 'Make my address'}
        </button>
      </div>
      <p className="aside saved" id="inbox-copied" role="status" hidden={!copied}>
        Copied.
      </p>
      <ErrorLine line={problem.line} />
    </section>
  );
}

// The profile photo (lib/photo.ts): made square here, with no camera
// details, and shown only to you.
function ProfilePhoto({ p }: { p: Me }) {
  const client = useQueryClient();
  const problem = useProblem();
  const [busy, run] = useBusy();
  const [line, setLine] = useState('');
  // What the first photo earned (Signed commit), under the buttons.
  const [won, setWon] = useState<Unlocked[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);

  const done = (me: Me) => client.setQueryData(['me'], { ...p, ...me, photo: me.photo });

  const pick = (file: File | undefined) =>
    run(async () => {
      problem.clear();
      setWon([]);
      if (!file) return;
      const out = await setPhoto(file, setLine);
      setLine('');
      if ('problem' in out) return problem.show(out.problem, chooseButton.current);
      done(out.me);
      setWon(out.unlocked);
    });

  const remove = () =>
    run(async () => {
      problem.clear();
      if (!window.confirm('Remove your profile photo?')) return;
      const out = await removePhoto();
      if ('problem' in out) return problem.show(out.problem, removeButton.current);
      done(out.me);
    });

  return (
    <section className="section" id="profile-photo">
      <h3>Profile photo</h3>
      <div className="photo-row">
        <Avatar photo={p.photo} className="avatar--settings" />
        <div>
          <p className="hint">
            Shown only to you, beside You. It’s cut to a square from the middle, with no camera details or location.
          </p>
          <div className="row">
            <button
              ref={chooseButton}
              className="quiet"
              type="button"
              id="photo-choose"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              {p.photo ? 'Change' : 'Add a photo'}
            </button>
            <input
              ref={picker}
              type="file"
              id="photo-file"
              accept={PHOTO_ACCEPT}
              hidden
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                pick(file);
              }}
            />
            {p.photo && (
              <button
                ref={removeButton}
                className="quiet"
                type="button"
                id="photo-remove"
                disabled={busy}
                onClick={remove}
              >
                Remove
              </button>
            )}
          </div>
          <p className="hint loading" role="status" hidden={!line}>
            {line}
          </p>
        </div>
      </div>
      <UnlockLine items={won} />
      <ErrorLine line={problem.line} />
    </section>
  );
}

function Account({ p }: { p: Me }) {
  const client = useQueryClient();
  const save = useSave();
  const time = useSetting(p.send_time);
  const transcribe = useSetting(!!p.transcribe);
  const describe = useSetting(!!p.describe);
  const badges = useSetting(p.badges !== false);
  const here = useSetting(p.here !== false);
  const cityProblem = useProblem();
  const emailsProblem = useProblem();
  const focusLater = useFocusLater();
  const [picking, setPicking] = useState(false);
  // The change that left today with no email, and the day it was made.
  const [late, setLate] = useState<{ field: 'time' | 'city'; day: string } | null>(null);
  const changed = (field: 'time' | 'city', now: Me | null) => {
    if (now) setLate(now.starts_tomorrow ? { field, day: now.today } : null);
  };
  const [pickerKey, setPickerKey] = useState(0);
  const cityInput = useRef<HTMLInputElement>(null);
  const changeCity = useRef<HTMLButtonElement>(null);
  const restart = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLButtonElement>(null);

  const stopped = p.status === 'stopped';
  const status = stopped
    ? STOPPED[p.stopped_reason || ''] || 'Stopped.'
    : p.pause
      ? pauseLine(p)
      : `Arriving every day at ${clock(p.send_time)}.`;

  const startsTomorrow = (field: 'time' | 'city') =>
    late?.field === field && late.day === p.today && !stopped && !p.pause;

  const closePicker = () => {
    setPickerKey((k) => k + 1);
    cityProblem.clear();
    setPicking(false);
    focusLater(() => changeCity.current);
  };

  return (
    <div id="account" className="settings-groups">
      <SettingsGroup id="daily-email" title="Daily email" description={status} defaultOpen>
        <div className="settings-daily-fields">
          <section className="section">
            <label>
              Send my email at
              <SendTimeSelect
                id="send-time"
                value={time.value}
                onChange={async (v) =>
                  changed('time', await time.change(v, { send_time: v }, document.getElementById('send-time')))
                }
              />
            </label>
            <p className="aside saved" id="send-time-saved" role="status" hidden={!time.saved}>
              {startsTomorrow('time') ? 'Saved. Starts tomorrow.' : 'Saved.'}
            </p>
            <ErrorLine line={time.problem.line} />
          </section>
          <section className="section">
            <h3>Your city</h3>
            <p className="value">
              <span data-field="city">{p.city}</span>{' '}
              <span className="settings-timezone hint" data-field="tz">
                {p.tz}
              </span>
            </p>
            <p className="aside saved" id="city-saved" role="status" hidden={!startsTomorrow('city')}>
              Saved. Starts tomorrow.
            </p>
            <button
              ref={changeCity}
              className="quiet"
              type="button"
              id="change-city"
              hidden={picking}
              onClick={() => {
                setPicking(true);
                focusLater(() => cityInput.current);
              }}
            >
              Change city
            </button>
            <div className="stack tight place-picker" id="city-picker" hidden={!picking}>
              <PlacePicker
                key={pickerKey}
                label="New city"
                placeholder="Start typing a city"
                inputRef={cityInput}
                onPick={async (place) => {
                  const now = await save({ place }, cityProblem, cityInput.current);
                  changed('city', now);
                  if (now) closePicker();
                }}
              />
              <ErrorLine line={cityProblem.line} />
              <button className="quiet" type="button" id="cancel-city" onClick={closePicker}>
                Cancel
              </button>
              <p className="hint">
                Places from <a href="https://open-meteo.com/">Open-Meteo</a>.
              </p>
            </div>
          </section>
        </div>
        <p className="hint settings-weather">
          Your city sets the time zone and daily weather. Weather from <a href="https://open-meteo.com/">Open-Meteo</a>,
          which receives the city, never your notes.
        </p>
        <section className="section">
          <button
            ref={restart}
            className="quiet"
            type="button"
            id="restart"
            hidden={!stopped}
            onClick={() => save({ status: 'active' }, emailsProblem, restart.current)}
          >
            Start them again
          </button>
          <AppLink className="quiet" href="/pause/" id="pause-link" hidden={stopped}>
            {p.pause ? 'Change the pause' : 'Pause the emails'}
          </AppLink>{' '}
          <button
            ref={resume}
            className="quiet"
            type="button"
            id="resume"
            hidden={stopped || !p.pause}
            onClick={async () => {
              emailsProblem.clear();
              const r = await api<Me>('DELETE', '/api/pause');
              if (r.ok) client.setQueryData(['me'], r.data);
              else emailsProblem.show(r.data, resume.current);
            }}
          >
            Start them again now
          </button>
          <ErrorLine line={emailsProblem.line} />
        </section>
      </SettingsGroup>
      <SettingsGroup
        id="writing-settings"
        title="Writing and search"
        description="Your email address, where you are, recordings, photos and badges"
      >
        <Inbox p={p} />
        <section className="section">
          <h3>Where you are</h3>
          <label className="check">
            <input
              type="checkbox"
              id="here"
              checked={here.value}
              onChange={(e) => here.change(e.target.checked, { here: e.target.checked }, e.target)}
            />{' '}
            Add where I am
          </label>
          <p className="hint">
            A note you save on Today adds where you are, as your browser tells it. Your browser asks only as you save,
            never as the page opens. The spot is kept exactly, with the city’s name, so its map shows where you were;
            the city alone names your day. To name the city, the spot is sent to Amazon Location and nothing else. Any
            note can change its place after it’s saved.
          </p>
          <p className="aside saved" id="here-saved" role="status" hidden={!here.saved}>
            Saved.
          </p>
          <ErrorLine line={here.problem.line} />
        </section>
        <section className="section">
          <h3>Recordings</h3>
          <label className="check">
            <input
              type="checkbox"
              id="transcribe"
              checked={transcribe.value}
              onChange={(e) => transcribe.change(e.target.checked, { transcribe: e.target.checked }, e.target)}
            />{' '}
            Write out what I say
          </label>
          <p className="hint">
            Your recordings get turned into text that shows up underneath them, so you can skim them and search them.
            They’re sent off to be transcribed to do it. Turning this on writes out the ones you already have, too.
          </p>
          <p className="aside saved" id="transcribe-saved" role="status" hidden={!transcribe.saved}>
            Saved.
          </p>
          <ErrorLine line={transcribe.problem.line} />
        </section>
        <section className="section">
          <h3>Photos</h3>
          <label className="check">
            <input
              type="checkbox"
              id="describe"
              checked={describe.value}
              onChange={(e) => describe.change(e.target.checked, { describe: e.target.checked }, e.target)}
            />{' '}
            Describe my photos
          </label>
          <p className="hint">
            Each photo gets a sentence or two about what’s in it, so searching for “canoe” finds the canoe. You only see
            it in search results. They’re sent off to an AI to be described. Turning this on does the ones you already
            have, too.
          </p>
          <p className="aside saved" id="describe-saved" role="status" hidden={!describe.saved}>
            Saved.
          </p>
          <ErrorLine line={describe.problem.line} />
        </section>
        <section className="section">
          <h3>Badges</h3>
          <label className="check">
            <input
              type="checkbox"
              id="show-badges"
              checked={badges.value}
              onChange={async (e) => {
                await badges.change(e.target.checked, { badges: e.target.checked }, e.target);
                // Pages already read keep their badge lines until read again.
                await client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
              }}
            />{' '}
            Show badges
          </label>
          <p className="hint">
            You earn badges for firsts, for days in a row and for special version numbers. If you turn them off, they
            won’t show in your emails or on your pages. You’ll still earn them, and you’ll see them all if you turn this
            back on.
          </p>
          <p className="aside saved" id="badges-saved" role="status" hidden={!badges.saved}>
            Saved.
          </p>
          <ErrorLine line={badges.problem.line} />
        </section>
        <p className="meta settings-link-privacy">
          When a note has a link, we visit the page once, as the note is saved, to keep its title. Nothing else is
          fetched.
        </p>
      </SettingsGroup>
      <CheckInSettings />
      <Connections />
      <ApiTokens />
      <SettingsGroup
        id="account-settings"
        title="Your account"
        description="Photo, birthday, export, sign out or delete"
      >
        <ProfilePhoto p={p} />
        <section className="section">
          <h3>Birthday</h3>
          <p className="value" data-field="birthday">
            {longDate(p.birthday)}
          </p>
          <p className="hint">This can’t be changed, because it would renumber every day you’ve kept.</p>
        </section>
        <section className="section wide" id="your-data">
          <h3>Keep a copy</h3>
          <p className="hint">
            Every note you’ve kept, with its day and version, every photo and recording, and your settings, in one zip.
            Yours to keep.
          </p>
          <ZipExport />
          <p className="hint">
            Or the words alone:{' '}
            <a href="/api/export?format=md" download>
              Markdown
            </a>{' '}
            or{' '}
            <a href="/api/export?format=json" download>
              JSON
            </a>
            .
          </p>
          <p className="hint" id="book-link">
            Or any days you pick as a book, with their photos: <AppLink href="/book/">Make a book</AppLink>.
          </p>
        </section>
        <section className="section" id="other-devices">
          <h3>Other devices</h3>
          <p className="hint">
            Signed in on a phone or computer you’ve lost or shared? Sign it out from here. Apps you’ve connected keep
            their access until you remove them under Connected agents or API tokens.
          </p>
          <SignOutOthers />
        </section>
        <section className="section settings-account-actions">
          <SignOut />
          <AppLink className="quiet danger" href="/delete/" id="delete-link">
            Delete my account
          </AppLink>
          <p className="hint" id="delete-hint">
            We’ll offer the export first, then email a code to confirm. Deleting removes every note, its photos and
            recordings, and the original emails behind them.
          </p>
        </section>
      </SettingsGroup>
      {p.admin && (
        <AppLink className="settings-group-link" href="/admin/" id="admin-link">
          <span className="settings-group-label">
            <span className="settings-group-title">Administration</span>
            <span className="hint">Product updates and subscribers. Only you see this.</span>
          </span>
          <Icon name="next" />
        </AppLink>
      )}
      <BuildLine tz={p.tz} />
    </div>
  );
}

// Which build of the app this is, for telling an installed app that hasn't
// reloaded from the live one: its version (lib/build.ts), linked to the
// changelog that numbers releases the same way, and its commit.
function BuildLine({ tz }: { tz: string }) {
  const commit = buildCommit();
  return (
    <p className="meta settings-build" id="build">
      Release Notes{' '}
      <a
        href="/changelog/"
        className="mono"
        title="Release Notes’ own version number, counted from its launch on October 7, 2026. What each release added."
      >
        {buildVersion()}
      </a>
      , build{' '}
      {commit ? (
        <a href={commit.url} className="mono">
          {commit.short}
        </a>
      ) : (
        'dev'
      )}
      , made {zoneShortDate(BUILD.at, tz)} at {zoneTime(BUILD.at, tz)} {zoneName(BUILD.at, tz)}.
    </p>
  );
}
