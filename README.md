# Crosspatch

A private, two-player word game for phones. One person starts a game and sends a link; the
other taps it, types their name, and plays. There are no accounts, ads or tracking.

## Everyday jobs

**Allow an extra word.** Edit [`words/extra-words.txt`](words/extra-words.txt) on GitHub (pencil
icon), add the word on its own line, and press *Commit changes*. The site updates itself in a few
minutes. Close and reopen the game to pick it up.

**Someone has a new phone.** They open their private link (*My private link* on the games list). It has all their games.
If the person you invited has lost theirs, tap the original invite, or any "your turn" message from
the person who started the game. Those links sign them back in.

**Keep links private.** Anyone with a player's link can play as them.

## How it works

- A static site (Vite + TypeScript) on GitHub Pages. Pushing to `main` tests and publishes it.
- Games are stored in Firebase Firestore, on the free Spark plan, with anonymous sign-in.
- Two players share a "room", which holds all their games. Each player has a long random key, and
  `firestore.rules` only lets in a device that has shown one of the two keys.
- Each turn is saved in a transaction against a version number, so a repeated or out-of-date move
  can't count twice.
- Both racks are in the saved game. The app never shows the other player's, but someone technical
  could look. That's a deliberate choice for players who trust each other.

| Where | What |
| --- | --- |
| `src/engine/` | Rules, scoring, tile set and bonus squares. No screen or network code. |
| `src/store.ts` | Everything that talks to Firebase |
| `src/game.ts` | The game screen |
| `src/main.ts` | The other screens, and moving between them |
| `firestore.rules` | Who can read and write. After a change, paste it into the Firebase console (Firestore > Rules > Publish). |
| `words/` | Word lists and their licences |

## Working on it

Needs Node 24 or later.

```sh
npm install
npm run dev     # uses the real database set in src/firebase-config.ts
npm test        # rules, scoring and word list
```

The other tests use the Firebase emulators, which need Java 25
(`npx firebase-tools emulators:start --only auth,firestore --project demo-crosspatch`).
With those running:

```sh
npx playwright install chromium webkit
npm run test:rules    # security rules
npm run test:e2e      # a whole game between two phone-sized browsers
```

`test:e2e` needs a build that uses the emulators: run `npx vite build` with the environment
variable `VITE_EMULATOR` set to `1` first.

To run the same browser tests against the published site, set the environment variable `SITE` to its
address. They leave a couple of finished test games in the real database. After publishing new
security rules, wait about 10 minutes first: some of Google's servers keep using the old ones.

## Credits

Word list: ENABLE (public domain) and SCOWL, © Kevin Atkinson. See `words/LICENSES.txt`.
Typeface: Atkinson Hyperlegible, by the Braille Institute (SIL Open Font License).
