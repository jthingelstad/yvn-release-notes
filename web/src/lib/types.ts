// What the API answers (server/app/), as the pages read it.
import type { Badges as Shelf, Unlocked } from '../../../packages/domain/badges.ts';
import type { UpcomingView } from '../../../packages/domain/upcoming.ts';

// A note's text as shown: plain strings, links by name (links.segments) and
// hashtags (tags.split).
export type Part = string | { url: string; label?: string; site?: string } | { tag: string; text: string };

export interface Media {
  n: number;
  kind: 'image' | 'audio' | 'file';
  type: string;
  name?: string;
  // A link signed for this subscriber, good for ten minutes at least.
  url?: string;
  // A photo's small copy (thumbs.py), signed the same way: what the lists
  // show; `url` is the original, opened on a tap.
  thumb?: string;
  transcript?: string;
  description?: string;
  writing?: boolean;
}

export interface Note {
  id: string;
  source: 'email' | 'web' | 'import' | 'agent' | 'api';
  author?: 'user' | 'assistant';
  client?: string | null;
  connection?: string;
  // The API token a note came through, by its name (docs/API.md).
  token?: string;
  on_behalf_of?: string;
  text: string;
  // What an edit of it replaces, sent back with the edit.
  revision?: string;
  parts?: Part[];
  // 'rich' when it was written with rich text (docs/RICH-TEXT.md): `parts`
  // then hold its marks as typed. Absent, the text is plain.
  markup?: 'rich';
  at?: string;
  tz?: string;
  // Its tags' keys, and their names beside them (docs/TAGS.md): those its
  // words don't carry came from its tags field and show under it.
  tags?: string[];
  tag_names?: string[];
  place?: string;
  // Set when the note has no place of its own and shows the day's city or
  // home's instead; never mapped.
  place_from?: 'day' | 'home';
  map?: string;
  from?: string;
  edited_at?: string;
  media?: Media[];
  attachments?: number;
  late?: boolean;
}

export interface Day {
  date: string;
  version: string;
  notes: Note[];
  weather?: string;
  // the day's own place, by name, when set
  where?: string;
  paused?: boolean;
}

export interface Streak {
  current: number;
  longest: number;
  today: boolean;
}

/** The same day of each earlier release: the newest with notes, the rest by date. */
export interface OnThisDay {
  days: (Day & { years: number })[];
  more: string[];
  tz: string;
}
export interface Today extends Day {
  tz: string;
  dots: number;
  next: { version: string; date: string };
  // Weeks and days lived, both from 1.
  lived: { week: number; day: number };
  streak: Streak;
  paused_through?: string;
}

export interface DayPage extends Day {
  tz: string;
  // The special days it collected, when it has notes.
  collected?: string[];
}

export interface DaysPage {
  today: string;
  tz: string;
  days: Day[];
  before?: string | null;
}

export interface Me {
  admin?: boolean;
  new: boolean;
  email: string;
  birthday: string;
  tz: string;
  send_time: string;
  status: 'active' | 'stopped';
  stopped_reason?: 'unsubscribed' | 'bounce' | 'complaint';
  transcribe: boolean;
  describe: boolean;
  // "Show badges" (docs/BADGES.md), on unless turned off
  badges: boolean;
  // "Add where I am": a note saved on Today with no place gets Here's
  here: boolean;
  today: string;
  version: string;
  city?: string;
  region?: string;
  country?: string;
  pause?: { from: string; through: string };
  pause_starts: string;
  // In answer to a new send time or city alone: today has no email any more
  starts_tomorrow?: boolean;
  // the standing address, for a note by email any day (inbound.py)
  inbox?: string;
  // On the Weekly Thing's list (packages/backend/weekly-thing.ts); absent
  // until it has been looked up, or when it couldn't be
  weekly_thing?: WeeklyThing;
  // The profile photo, when there is one: when it was set, never where it
  // is kept. The page shows it from /api/me/photo (lib/photo.ts).
  photo?: { at: string };
}

// member: a Supporting Member. reader: subscribed. unconfirmed: subscribed,
// not yet confirmed. none: not on the list.
export type WeeklyThing = 'member' | 'reader' | 'unconfirmed' | 'none';

export interface Sample {
  version: string;
  age: string;
  next: { version: string; date: string; days: number };
}

// A city from the search, or a device's spot (`from: 'device'`, "Here"),
// named at the city and kept exact for a note.
export interface Place {
  name: string;
  region?: string;
  country?: string;
  tz?: string;
  lat?: number;
  lon?: number;
  accuracy_m?: number;
  from?: 'device';
  // Here's: the neighbourhood, the business picked, and what was near.
  district?: string;
  venue?: string;
  nearby?: Venue[];
}
export interface Venue {
  name: string;
  lat: number;
  lon: number;
  distance_m: number;
}

// A release is a year of life ("4.5"), birthday to birthday.
export interface ReleaseSummary {
  v: string;
  from: string;
  through: string;
  days: number;
  notes: number;
  current?: boolean;
}

export interface Releases {
  today: string;
  releases: ReleaseSummary[];
}

// One release's days with notes, oldest first, a page at a time (`after`),
// under a head that sums up all of it.
export interface ReleasePage {
  v: string;
  current: boolean;
  from: string;
  through: string;
  today: string;
  tz: string;
  days_with_notes: number;
  notes: number;
  longest: number;
  // absent with badges turned off
  badges?: { coverage: string | null; collected: { id: string; name: string; count: number }[] };
  // the nonprofits given to as a Supporting Member while it ran
  giving?: string[];
  tags: { tag: string; name: string; notes: number }[];
  days: Day[];
  after?: string | null;
}

// A tag's page (GET /api/tags/{tag}, any spelling): its notes by day, its
// Upcoming dates and its check-ins, named as it was last written.
export interface TaggedDays {
  today: string;
  tz: string;
  tag: string;
  name: string;
  days: Day[];
  upcoming: UpcomingView[];
  check_ins: Stay[];
}

// GET /api/tags: every tag, with its name as last written, its notes (on how
// many days) and its Upcoming dates and check-ins.
export interface TagTotal {
  tag: string;
  name: string;
  notes: number;
  days: number;
  first: string | null;
  last: string | null;
  upcoming: number;
  check_ins: number;
}

// GET /api/tag-row: the pinned tags, then the most used in the last 30
// days (packages/backend/tag-row.ts), each by key and name.
export interface TagRow {
  pinned: string[];
  pinned_names: string[];
  recent: { tag: string; name: string; count: number; last_used: string }[];
  window_days: number;
}

export interface SearchResult {
  today: string;
  tz: string;
  terms: string[];
  notes: number;
  day_count: number;
  days: Day[];
}

export interface ZipStatus {
  status: 'none' | 'building' | 'ready' | 'failed';
  until?: string;
  size?: number;
  files?: number;
}

// GET /api/book: the book this account is making or made, offered for a
// day. `reason: 'empty'` is a book whose days had no notes by the time it
// was made.
export interface BookStatus {
  today: string;
  status: 'none' | 'building' | 'ready' | 'failed';
  from?: string;
  to?: string;
  page?: '6x9' | 'letter';
  title?: string;
  // The book asked for Claude's commentary.
  annotated?: true;
  reason?: 'empty' | 'commentary';
  // What a Supporting Member may still add; absent for anyone else.
  commentary?: { left: number; max: number; release: string; max_days: number };
  size?: number;
  pages?: number;
  photos?: number;
  missing?: number;
  built_at?: string;
  until?: string;
}

// GET /api/book/plan: what a span of days holds, and the title a book of it
// gets unless one is typed.
export interface BookPlan {
  from: string;
  to: string;
  title: string;
  days: number;
  notes: number;
  photos: number;
  memos: number;
  max_photos: number;
}

// GET /api/activity: the account's activity log, newest first, a page at a
// time; `next` is the `before` of the page after, or null. A mail row keeps
// `text` only when it wasn't filed and its sender was proven.
interface ActivityHead {
  id: string;
  at: string;
}
export interface MailActivity extends ActivityHead {
  kind: 'mail';
  message: string;
  received_at: string;
  via: 'reply' | 'address';
  day: string;
  version: string;
  subject: string;
  outcome: 'filed' | 'not-filed' | 'failed';
  reason: string | null;
  sender: string | null;
  text: string | null;
  attempts: number;
  notified: boolean;
}
// One connected assistant's reads on one local day.
export interface ReadsActivity extends ActivityHead {
  kind: 'reads';
  day: string;
  client: string;
  // An API token's calls to /v1, named by the token.
  via?: 'token';
  token?: string;
  connection: string;
  calls: number;
  tools: Record<string, number>;
  errors?: number;
  last_at: string;
}
// Every other row: its kind (note.added, badge.earned, upcoming.changed …)
// and the fields that kind keeps (packages/domain/activity.ts). An Upcoming
// row's title is read now: null once the date is gone.
export interface EventActivity extends ActivityHead {
  kind: string;
  via?: 'web' | 'email' | 'assistant' | 'import' | 'weekly-thing' | 'admin' | 'token';
  client?: string;
  // An API token's name at the time (docs/API.md, Voice and via).
  token?: string;
  day?: string;
  note?: string;
  version?: string;
  files?: number;
  // note.edited: where the note was, set or cleared (never the place); a
  // check-in row about a remembered place: its id
  place?: 'set' | 'removed' | (string & {});
  added?: number;
  removed?: number;
  name?: string;
  upcoming?: string;
  title?: string | null;
  changes?: { field: string; from: unknown; to: unknown }[];
  from?: string | null;
  through?: string | null;
  to?: string;
  reason?: string | null;
  how?: string;
  format?: string;
  commentary?: boolean;
  scopes?: string;
  when?: string;
  file?: number;
  empty?: boolean;
  // feedback.filed / feedback.answered (never the words)
  feedback?: string;
  feedback_kind?: string;
  follows?: string | null;
  screenshots?: number;
  status?: string;
  mail?: string;
  photos?: number;
  // An import's source (dayone), or the app a token was signed in for, as
  // it named itself (docs/API.md, Phase 5).
  app?: string;
  notes?: number;
  // egg.found: which easter egg (packages/domain/eggs.ts)
  egg?: string;
  // checkin: a check-in's row, joined when read (docs/CHECK-INS.md), and
  // checkin.named, which names it too
  checkin?: string;
  label?: string;
  arrived?: string | null;
  left?: string | null;
  source?: string;
  time_zone?: string;
  merged?: number;
  // checkin.deleted: how many went, and whether that was all of them or
  // those at one place
  count?: number;
  all?: boolean;
  // checkin.place: what became of a remembered place
  change?: 'added' | 'spot' | 'renamed' | 'tagged' | 'forgotten';
}
export type ActivityEntry = MailActivity | ReadsActivity | EventActivity;
export interface Activity {
  /** On a first page: whether there are any check-ins to filter by. */
  check_ins?: boolean;
  email: string;
  tz: string;
  today: string;
  entries: ActivityEntry[];
  next: string | null;
}

// GET /api/badges: everything earned, newest first, the tracks, this
// release's album and what is still to find, as of the subscriber's today.
export type Badges = Shelf & { today: string; tz: string; version: string };

// A saved note's answer: what it just earned (none when that couldn't be read).
export type { Unlocked };

// The Map page (GET /api/map/notes): each note with a place of its own and
// coordinates; `exact` is a spot (Here or a photo), not a chosen city.
export interface Pin {
  date: string;
  id: string;
  lat: number;
  lon: number;
  place: string;
  exact: boolean;
  /** Its tags' keys, and their names beside them. */
  tags: string[];
  tag_names: string[];
  /** The release its day falls in, as "5.4". */
  release: string;
  /** Its day's version, as "5.4.113". */
  version: string;
  /** When its note was written (ISO), or null when nothing says: the order
   * Trails joins a day's notes in. */
  written_at: string | null;
  text: string;
  parts: Part[];
}
export interface MapNotes {
  pins: Pin[];
  notes: number;
}
// GET /api/check-ins (docs/CHECK-INS.md): stays newest first, spot and all.
export interface Stay {
  id: string;
  ids: string[];
  at: string;
  arrived: string | null;
  left: string | null;
  lat: number;
  lon: number;
  accuracy_m: number | null;
  /** The zone it reads in: the phone's there, or else the account's. */
  time_zone: string;
  day: string;
  source: string;
  label: string;
  named_by: 'own' | 'place' | 'district' | 'none';
  place: string | null;
  name: string | null;
  district: string | null;
  via: string | null;
  token: string | null;
  client: string | null;
  // The tags of every check-in in it, keys and names.
  tags: string[];
  tag_names: string[];
  revision: number;
  release: string;
  version: string;
}
export interface NamedPlace {
  id: string;
  name: string;
  spots: { lat: number; lon: number }[];
  // No stop here is kept, and those kept already are hidden.
  ignored: boolean;
  // Copied onto each new check-in here.
  tags: string[];
  tag_names: string[];
  revision: number;
}
// POST /api/map/search: the pins with every word, by day and id.
export interface MapSearch {
  terms: string[];
  found: { date: string; id: string }[];
}

// Earned and not yet told (GET /api/badges/new): the welcome back's, each a
// track's highest tier, and `keys`, everything to mark told.
export interface NewBadge {
  key: string;
  id: string;
  name: string;
  line: string;
  version: string;
}
export interface NewBadges {
  badges: NewBadge[];
  keys: string[];
}

// Feedback to Jamie (packages/domain/feedback.ts feedbackView): never a file key.
export interface FeedbackView {
  id: string;
  kind: 'bug' | 'idea' | 'question' | 'other';
  text: string;
  status: 'open' | 'answered' | 'needs_info' | 'done';
  follows: string | null;
  via: 'web' | 'assistant';
  client: string | null;
  filed_at: string;
  updated_at: string;
  revision: number;
  answers: { at: string; text: string; status: 'answered' | 'needs_info' | 'done' }[];
  screenshots: { n: number; type: string; size: number; width?: number; height?: number }[];
}
