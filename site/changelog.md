---
title: Release Notes for Release Notes
description: What's new in Release Notes, one release at a time.
---

Release Notes numbers itself the way it numbers you. It shipped on October 7, 2026, so that day is 0.0.0. Newest first. Changelog, the iPhone app, keeps [its own](/guide/changelog/).

## 0.0.86 · January 1

- The front page, the guide, the app and the morning email use plainer words. What Release Notes does is the same.
- The page you see after deleting your account now says a monthly backup can have your notes in it for up to a year, as Privacy does.

## 0.0.85 · December 31

- The monthly backup copies of Release Notes are now deleted within a year. They used to be kept with no end date, so a note or an account you delete is gone from them too, a year later at most.
- You can write to hello@yourversionnumber.com with a question, without signing in.

## 0.0.83 · December 29

- Signing up from an app, such as Changelog, takes you back to the app's request once you finish setting up, and the request waits an hour for you, up from ten minutes. If it does run out, the page tells you to start again from the app.

## 0.0.78 · December 24

- Someone else asking for sign-in emails to your address, or guessing at your code, is much less likely to use up your own tries. Each network gets a limit of its own now, so you can still sign in from yours.
- If a note you're editing on the web changed somewhere else after you opened it, Release Notes tells you and keeps your words in the box, instead of replacing the other change.
- Pressing **Save note** again after a dropped connection no longer keeps the note twice, and a save that fails no longer clears what you typed next.
- A note you start before midnight stays on that day, with its files and recordings, until you save it.
- A date added on your phone or by an assistant while you edit Upcoming as text is no longer taken for one you deleted.
- One brief failure while the morning email is being put together no longer costs you that day's email.
- An assistant connected to your account stays connected when you change what it may do just as it renews its access. An app or assistant that saves the same thing twice at once hears that it was saved.
- A web address that ends in a bracket, as many Wikipedia pages do, opens the right page.
- Words you type under the quoted email become a note when there are none above it. They used to be left out without a word. Replies from some mail apps that send no plain text now keep their words too, and leave the quoted email out.
- Forward an email to Release Notes and its words become the note, under a line that says who wrote them. Anything you type above it comes first. Only what you typed used to be kept.
- When you change your email's time or your city and today's email won't come because of it, Settings says **Starts tomorrow**.
- Deleting your account also removes the original of any email that never became a note, such as one Release Notes turned away.

## 0.0.67 · December 13

- When you delete a note, it disappears from your journal even if one of its files takes longer to remove. Release Notes keeps trying to remove the file for you.
- An app that saves notes offline can ask Release Notes to remember each delivery for as long as you keep your account. If the app tries again weeks later, you still get just one copy.

## 0.0.60 · December 6

- Replying to the morning email from a mail app that sends its pictures back, as Proton Mail does, no longer adds Yesterday's photos to today's notes. Only the files you attach are kept.

## 0.0.56 · December 2

- Signing in shows Cloudflare's check that you're not a bot under your email, and **Send me a link** waits until it's done, usually a second or two. If the check can't run in your browser, the page says so before you press anything.

## 0.0.34 · November 10

- While you record a voice memo on a note, bars beside **Stop** rise and fall with your voice, so you can see the microphone hears you. They lie flat when it hears nothing.

## 0.0.33 · November 9

- Email to Release Notes must come encrypted now, as Gmail, iCloud, Outlook and every major provider already send it. A reply from a server that can't is bounced back to you.
- Signing in lasts 90 days at most, however often you visit, and then the web asks you to sign in again. Apps and API tokens keep their own expiry.
- The Map's tag menu names each tag the way you last wrote it. Tagging the check-ins at a place tells you when one would have too many tags, rather than leaving the new ones off, and Activity no longer says a check-in was tagged when its tags stayed the same.

## 0.0.32 · November 8

- Tags are their own field now. Under the box where you write a note, type a tag in **Tags** and press Enter: it can have spaces and emoji, like Road Trip or 🚗 Lake, with or without a #. A #word in a note is still a tag, and taking off its chip takes it out of the words. Road Trip, road trip and road-trip are one tag. [Tags and search](/guide/tags-and-search/) has more.
- Upcoming dates take several tags, your calendar shows them, and a tag's page lists its Upcoming dates and check-ins beside its notes.
- Check-ins have tags, and so do remembered places: every new check-in at a place gets its tags, and adding one offers once to tag the check-ins already there, saying how many. On the Map, a tag keeps the check-ins with it as well as the notes. [Check-ins](/guide/check-ins/) has more.
- The morning email names a day's tags on a line of their own, and search finds a note by a tag that isn't in its words.
- Apps on [the API](/guide/api/notes/) and agents you've connected can set tags by name, on notes, dates, check-ins and places, and find them by any spelling. If an agent can't see the new abilities yet, refresh or reconnect it.
- A remembered place can be ignored: tick **Ignore this location** under Check-ins in Settings, and no stop there is kept from then on. The check-ins already there are hidden, not deleted, and come back when you untick it. **Delete existing check-ins here** deletes them instead, once it has told you how many. [Check-ins](/guide/check-ins/) has more, and [the API](/guide/api/check-ins/) can do the same.
- The Map has **Trails**: tick it, and a line joins your check-ins in the order you stopped, and a dotted one your notes in the order you wrote them, through whatever the filters keep. [Places and the map](/guide/places-and-map/) has more.
- Apps on [the API](/guide/api/archive/) can put a search on their own map: the pins of the notes with the words or the tag you're looking for. Each pin says when its note was written, so an app can join your notes in the order you wrote them.
- When an app or agent asks to connect, the page says where Allow sends you, under the name the app gave itself. Only the real Changelog, Claude and ChatGPT can use those names now, and Cancel no longer sends you on to the website that asked.
- **Write out what I say** writes out up to 120 minutes of recordings a day, beside the 30 recordings it already took, each counted from the size of its file. A recording too long to fit in a day isn't written out. [Photos, voice memos and PDFs](/guide/photos-and-voice/) has more.
- Files you email count toward an account's 200 files and 2 GB a day, as files added on the web and through apps do. Past that, an email's files stay in the email, and its note is still kept. [Photos, voice memos and PDFs](/guide/photos-and-voice/) has more.
- An account writes up to 200 notes a day on the web, makes up to 10 books and zips a day, and draws up to 5,000 pieces of the map a day. If a book's commentary fails 3 times in a day, it waits until the next day. [Make a book](/guide/book/) has more.
- Members can always get a sign-in email, even while Release Notes is turning away a flood of them for addresses with no account. Signing up takes a plain email address.
- **Sign out other devices**, under Your account in Settings, signs out every other phone and computer signed in to your account, and keeps you signed in where you are. Apps and API tokens keep their access until you remove them.
- Activity shows an email’s subject only when it came from you. An email from anyone else, or one that failed its checks, shows the address it came from and what became of it.
- The page a sign-in link opens says which address it signs in, and warns you if this browser is signed in to a different account. If you didn’t ask for a link, don’t use it.

## 0.0.30 · November 6

- [Check-ins](/guide/check-ins/) have their own place on the web: the stops an app sends, with when you got there and left. They have a filter in Activity, a page each to name or delete them or write about them, their own marks on the Map, and a section in Settings for the places you remember. [The API](/guide/api/check-ins/) can send them, and so can [Changelog](/guide/changelog/), the iPhone app, once you turn on **Notice where I stop** in its Settings.
- [The API's guide](/guide/api/) is a set of pages now, not one long one: errors and limits, notes, your archive, places, check-ins, Upcoming and recipes to copy, with [a reference](/guide/api/reference/) of every request. Tools and agents can fetch [the same description](https://notes.yourversionnumber.com/v1/openapi.json) as OpenAPI, with no token.
- The API has [a changelog of its own](/guide/api/changelog/), with a feed, and [one link to give an agent](/guide/api/llms.txt), which holds the whole guide.
- [Describe my photos](/guide/photos-and-voice/) now describes your biggest photos too. It used to pass over a large photo without saying so. Now Claude gets a smaller copy, and your photo stays as it was.
- [HEIC photos](/guide/photos-and-voice/), the iPhone's own format, get a small copy now, so they show in the daily email, and Describe my photos describes them. Both go by way of a JPEG, and your HEIC stays as you sent it.

## 0.0.29 · November 5

- Apps on [the API](/guide/api/) can read a whole note now: its tags, its place, who wrote it, whether it has bold or lists, and the transcript of a voice memo or the description of a photo, if you turned those on. So an app can show a voice memo's words under its player.
- A token can read your whole archive now and change nothing. Tick the new read option when you make one, and an app can show your days, search your notes, look back on this day, list your tags and releases, draw your map and show your badges. [The API guide](/guide/api/) has the list.
- An agent you've connected can write bold, italic, lists and quotes now, and read your map. It can change or clear where its own notes were, too. If it can't see the new abilities yet, refresh or reconnect it.
- Today on the web now shows On this day under your notes: what you wrote on this day of each earlier release, as the morning email does.
- You can take one file off a note now. Open the note with Edit, and each of its files has a Remove. The others stay as they are. A note with no words keeps its last file, so delete the note instead. A file that came by email stays in that note's email until you delete the note. Apps on [the API](/guide/api/) can do this too.
- Apps on [the API](/guide/api/) can write as the web does: a note with bold and lists, a saved note's place set, changed or taken away, and a day's own place. An earlier day's weather follows, as it does on the web.
- The token form in Settings and the page where an app asks to sign in used to say no token reads your notes. Since the new read option that's no longer so, and they now say a token reads your other notes only if you tick **Read all your notes**.

## 0.0.25 · November 1

- New icons. A browser tab shows a flat ivory v with its tangerine period on cobalt, and on a Home Screen the same v is folded from paper. If you added Release Notes to your Home Screen before today, it keeps the old icon until you add it again. Mail apps that show a sender's logo show the flat v beside the morning email, and the header on every page shows it too, on its blue tile.
- Apps on [the API](/guide/api/) can tell whether you're a Supporting Member of the Weekly Thing, so Changelog can offer members its other icons, and which week and day you're on, so Changelog's widget can show them as Today does.

## 0.0.23 · October 30

- Notes written on the web can have **bold** and _italic_ words, lists, numbered lists and quotes: use the buttons under the box, or type the marks. They show on the web and in the email. [Getting started](/guide/start/) says how.
- Apps on [the API](/guide/api/) can tell which account and which token they're signed in with, and a note an app sends again under another of your tokens is still filed once. An app that prefers plain text to JSON gets it however its request says so, and a request whose body contradicts its address is refused rather than guessed at. A Shortcut can send a note as a form, and the longest note fits however a script escapes its characters. An app can read back the notes it sent on any days, with their photos and recordings, and read the activity log a day at a time. If you let it, a token can read all your notes, however you wrote them, and change or delete them, so an app can open an earlier note and edit it.
- Changelog, the iPhone app, has [its page in the guide](/guide/changelog/), with screenshots and an invitation to its test on TestFlight. [Features](/features/) lists it too.
- Smaller things: in Settings, a new API token wraps to fit a phone, and its Copy button comes into view as soon as it's made. In Feedback, Attach a screenshot is a link, as Add files is under the note box, rather than the browser's own file button. Upcoming's calendar link no longer says reminders come only in the email, now that an app can show them too. A long tag breaks to fit a phone, in a note's own words, Search's tags, the row under the note box and the activity log, instead of running off the side. A note in Hebrew or Arabic reads right to left, in the box as you type it and once it's saved. A hashtag in any language is a tag, like #東京 or #Москва, with its own page and its place in Search. A mistyped address in the guide shows Release Notes' own Not found page, not a raw error. A note keeps no stray control characters, like a terminal's color codes, whichever way it comes in.

## 0.0.22 · October 29

- API tokens in Settings: make one, and a script, a shortcut or an app can add notes as you, with photos, recordings, PDFs and where you were, and keep your Upcoming dates. The web shows which token added each note, and your first earns a new badge, API release. [The API](/guide/api/) says how.
- An app can sign you in instead of asking you to paste a token: Release Notes opens, and you choose the token it gets, its name, what it may do and when it expires. [Building a client](/guide/api/clients/) says how it works.
- Four new badges in Firsts and craft: Signed commit, Issue opened, Merged upstream and Tarball.
- A new track, Roadmap, for the dates you add to Upcoming, climbing from alpha to LTS like the others.
- [The guide](/guide/), open to anyone before signing up: How it works, Getting started, the morning email, Replying, the FAQ and Privacy, and a page for every feature, from photos to agents. [Features](/features/) lists them all, a line each.
- Send Jamie feedback from You: something wrong, an idea or a question, with up to 3 screenshots. Jamie reads every item, and the answer comes by email.
- PDFs attached to a reply, or mailed to your own address, now stay with their note, as photos and voice memos do.
- A row of tags under the note box: tap one to add its hashtag, tap again to take it out. Pin the ones you use most, and the rest follow by how often you've used them lately.
- This page.

## 0.0.21 · October 28

- Under the countdown in the email, and on Today: which week and day of your life this is. A nod to _Four Thousand Weeks_.
- Add a profile photo in Settings. It shows on the You tab, and your browser strips its location and other details before it's sent.
- An agent you've let add notes can now fix a note it wrote, and, with a separate OK, attach photos, voice memos and PDFs to it.
- Smaller things: mail apps that show sender logos show the Release Notes mark. On Android, the Home Screen app fills the screen, and the calendar link explains how to add it. The foot of Settings shows the build number, counted like this page.

## 0.0.18 · October 25

- Make a book: a PDF of any days you pick, 6 by 9 inches or US Letter, with your photos, a calendar of contents and an index of tags and places.
- Weekly Thing Supporting Members get a badge for each year they give, a thank-you in their birthday email naming that year's nonprofit, and commentary by Claude in up to 10 books a release.
- Earned a badge since your last visit? The web welcomes you back with it.
- Release Notes comes with the Weekly Thing. If your address doesn't get it yet, sign-up offers to add you.

## 0.0.17 · October 24

- **Here** saves exactly where you are, named by its neighborhood, or by a business nearby that you pick. "Add where I am" does the same for each new note on Today, and only asks for your location when you save.
- A photo's own location names its note, iPhone photos included. A note with no place of its own shows the day's city, or your home.
- **The Map:** every note with a place of its own, filtered by words, tag or release. Pick a group of pins to list its notes. Place links on the web and in the email open it.
- A new look across the app and every email, with You and Map tabs and Search in the header. Agents can say which city a note was written in.

## 0.0.14 · October 21

- **Activity**, under You: everything that came in, changed or went out, newest first, kept as long as your account and included in your export. An agent's reads show as one line a day.

## 0.0.13 · October 20

- **Badges.** Tracks that climb from alpha to LTS, a shelf for this release, Firsts and craft, and Collectibles for notes on special version numbers. A few are secret.
- The morning email names any badge you earned since the last one, and points out a special day beside the number. "Show badges" in Settings turns it all off.
- If an email to Release Notes can't be added, from another address say, you get an email telling you so.
- An agent with read access can now see the rest of your account too: badges, releases, On this day and your settings.

## 0.0.10 · October 17

- A private calendar link for Upcoming, so your dates show in your calendar app.
- Search your Upcoming dates.
- Edit every Upcoming date at once as text, one line each, previewed before anything is saved.
- With a separate OK, an agent can keep your Upcoming dates. Add it to a connection you already have from Settings.

## 0.0.7 · October 14

- Filter Upcoming by kind and by tag, and give any date a tag of its own.

## 0.0.6 · October 13

- **Upcoming:** birthdays, anniversaries, trips and events, with reminders in the morning email, up to 3 at a time. Give a birthday its year and you'll see what version they turn.
- Connect an agent such as Claude or ChatGPT to read your notes. With a separate OK, it can add notes when you ask, and they show who wrote them.
- Settings, in four parts: Daily email, Writing and search, Connected agents and Your account. And Release Notes has a logo of its own.
- Now and then, a short note from Jamie about what's new, under its own heading in the morning email.

## 0.0.5 · October 12

- **Yesterday** in the morning email: everything you sent the day before, photos included, so you know it all arrived.
- An address of your own. Mail a note or a photo to it any day, no reply needed.
- A note can say where it was, typed in or taken from its photo, and a day's weather follows its place.
- Each year of your life gets a page, birthday to birthday. On your birthday the email sums up the release just closed.

## 0.0.2 · October 9

- Add photos, voice memos and PDFs on the web, or record a voice memo right in the page. Open a photo over the page to see it whole.
- **Search:** every tag you've used, and any word across your notes. Turn on "Write out what I say" and "Describe my photos", and search finds what's in those too.
- **On this day** in the morning email: the same day in every earlier release, with its tags. A quiet line counts your notes, days and photos so far.
- Add it to your Home Screen and it opens like an app. A reply more than 72 hours late gets a short email back, pointing you to the day's page.

## 0.0.1 · October 8

- Sign up on the web: your birthday first, then your email, your city and the time your email comes. Your first email comes at once.
- Sign in with a link or a code, and write, edit or delete notes for today or any day back to your birthday. Reply as often as you like; it all adds up to the day's notes.
- Photos and voice memos in a reply stay with their note, and links show by the name of the page.
- Each day keeps its weather, and the morning email has the forecast. Pause the emails, unsubscribe, export everything as a zip, or delete your account, any time.

## 0.0.0 · October 7

- Initial release. One email a morning, with your version number as the subject and standing alone at the top, 24 dots that fill as the year goes, and your streak. Whatever you reply is kept as that day's release notes.
