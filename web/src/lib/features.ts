// What Release Notes does, as one list: each feature's head, its one line
// and the guide page that says the rest. The front page's tour
// (components/tour.tsx) draws the groups' features it shows, /features/
// draws every one, and /guide/ lists their guide pages (site-pages.ts), so
// the tour and the docs can't say different things. Every line is true of
// the product today; a number in one is checked against its constant by
// tests-node/site.test.ts, as the pages' are. No JSX, so the site's build
// and the server's tests read it as it is.

export interface Feature {
  /** Bold, ending in a full stop: "Upcoming." */
  head: string;
  /** One or two sentences, plain text. */
  line: string;
  /** The guide page that says the rest, like /guide/upcoming/. */
  guide: string;
  /** False for a feature /features/ lists and the front page's tour leaves out. */
  tour?: false;
}

export interface FeatureGroup {
  head: string;
  features: Feature[];
}

export const FEATURES: FeatureGroup[] = [
  {
    head: 'Ways to write',
    features: [
      {
        head: 'Reply, or write on the web.',
        line: 'Answer from any mail app, or write here, today or any day back to your birthday.',
        guide: '/guide/replying/'
      },
      {
        head: 'Photos, voice memos and PDFs.',
        line: 'Attach photos, voice memos and PDFs to a reply, or add them on the web. They stay with their day.',
        guide: '/guide/photos-and-voice/'
      },
      {
        head: 'Bold, lists and quotes.',
        line: 'A note written on the web can make words bold or italic, and hold lists and quotes. Older notes stay the way you typed them.',
        guide: '/guide/start/',
        tour: false
      },
      { head: 'An address of your own.', line: 'Mail a note any day, no reply needed.', guide: '/guide/address/' },
      {
        head: 'On your Home Screen.',
        line: 'Add it to your phone and it opens like an app.',
        guide: '/guide/start/'
      },
      {
        head: 'An iPhone app.',
        line: 'Changelog adds a note in two taps, with photos, a voice memo or where you are, or from Siri, a widget or the share sheet. It’s in testing on TestFlight.',
        guide: '/guide/changelog/',
        tour: false
      },
      {
        head: 'Claude or ChatGPT.',
        line: 'Connect Claude or ChatGPT to read your notes, and to add to them only if you allow it.',
        guide: '/guide/agents/'
      },
      {
        head: 'Your own apps and scripts.',
        line: 'Make an API token, and a script, a shortcut or an app can add notes as you, with photos and where you were.',
        guide: '/guide/tokens/'
      }
    ]
  },
  {
    head: 'Looking back and ahead',
    features: [
      {
        head: 'Yesterday’s notes.',
        line: 'Each morning shows what you sent the day before, so you know it all arrived.',
        guide: '/guide/the-email/'
      },
      {
        head: 'On this day.',
        line: 'What you wrote on this same day in every earlier release.',
        guide: '/guide/the-email/'
      },
      {
        head: 'A look back on your birthday.',
        line: 'Your birthday email sums up the year you just finished and links to a page with all of it.',
        guide: '/guide/the-email/'
      },
      {
        head: 'Streaks, counts and badges.',
        line: 'See how many days in a row you’ve written, and earn badges along the way. You won’t hear about it if you miss a day.',
        guide: '/guide/badges/'
      },
      {
        head: 'Weather and places.',
        line: 'Each day is saved with its weather. You can also save where you wrote a note, and see your notes on a map.',
        guide: '/guide/places-and-map/'
      },
      {
        head: 'Upcoming.',
        line: 'Add birthdays, anniversaries and trips, and the morning email reminds you. You can see them in your calendar too.',
        guide: '/guide/upcoming/'
      }
    ]
  },
  {
    head: 'Finding and keeping your notes',
    features: [
      {
        head: 'Tags and search.',
        line: '#hashtags in any note, and search across every word. Turn it on, and what you said in a voice memo and what’s in a photo are found too.',
        guide: '/guide/tags-and-search/'
      },
      {
        head: 'A book of your days.',
        line: 'Any days you pick, set as a PDF with their photos, places and weather, to read or to print.',
        guide: '/guide/book/',
        tour: false
      },
      {
        head: 'Take your notes with you.',
        line: 'Download everything as a zip, with your photos and recordings, or delete it, any time.',
        guide: '/guide/export/'
      }
    ]
  },
  {
    head: 'Pausing and leaving',
    features: [
      {
        head: 'Take a break.',
        line: 'Pause the emails for 1 to 60 days and they start again on their own, or stop them altogether. Nothing is deleted either way.',
        guide: '/guide/pause-and-stop/',
        tour: false
      },
      {
        head: 'Delete your account.',
        line: 'This deletes every note, file and setting. You can download a copy first.',
        guide: '/guide/delete/',
        tour: false
      }
    ]
  }
];

/** The groups and features the front page's tour shows, in order. */
export const tourGroups = () =>
  FEATURES.map((g) => ({ ...g, features: g.features.filter((f) => f.tour !== false) })).filter(
    (g) => g.features.length
  );
