# Study Gate

Answer one Anki card before Instagram, TikTok or any other app opens. A free, personal take on ScrollToll that runs as a web app in Safari, with iOS Shortcuts doing the app gating.

## What it does

- **Imports your Anki decks** (.apkg). Works with every format: Anki 2.1.50+ default exports (`collection.anki21b`, zstd), "legacy" exports (`collection.anki21`) and very old ones (`collection.anki2`). Images and audio come along.
- **Keeps your Anki progress.** Review cards keep their interval and due date. If the deck used FSRS in Anki, its stability and difficulty carry over too.
- **FSRS scheduling**, the algorithm modern Anki uses, with a desired-retention setting.
- **Questions that are hard to fake:**
  - *Multiple choice* built automatically from your own deck. The wrong options are other answers from the same note type, picked to look like the right one.
  - *Typed answers* with typo tolerance. Used automatically for Anki "type in the answer" cards.
  - *Flip and self-grade*, like Anki. "Again" doesn't count toward unlocking.
- **Gate:** N correct answers (you choose) unlock the app for N minutes (you choose). Then it locks again.
- **Starred cards** with your own notes, **stats** (cards today, unlocks earned, streak), JSON **backup/restore**.
- Works offline once loaded. Deck cards render in a sandboxed frame, so a deck's CSS and scripts can't break the app.
- Falls back to mental-math questions until you import a deck.

## How the gate works (no paid Apple account needed)

```
Open Instagram
   └─ Automation "When any of these apps is opened" → runs the "Study Gate" shortcut
         └─ reads Shortcuts/gate/unlock-until.txt
               ├─ still unlocked → nothing happens, you scroll
               └─ locked → opens the gate page (#/gate) in your browser
                     └─ you answer, tap "Open Instagram" →
                        shortcuts://run-shortcut?name=Study Gate&input=text&text=unlock\n5\ninstagram://
                           └─ the same shortcut writes now+5 min to unlock-until.txt and opens Instagram
```

Setup is two steps (guide in the app at `#/setup`): add the ready-made shortcut, then make one automation.

The shortcut's source is `shortcut/StudyGate.cherri`, compiled with [Cherri](https://github.com/electrikmilk/cherri)
(`cherri StudyGate.cherri --skip-sign`) and signed on a Mac:
`shortcuts sign --mode anyone --input StudyGate-unsigned.shortcut --output StudyGate.shortcut`.
The gate page's address is written into the shortcut, so change it there if the site moves.

This is a softer lock than Apple's Screen Time API: you could turn the automation off. The real OS-level block needs the Family Controls entitlement, which Apple only gives to paid developer accounts ($99/year). The app's quiz and import code doesn't depend on how the gating happens, so a native Screen Time layer could wrap it later.

## Hosting

It's a static site: serve the `web/` folder over HTTPS from anywhere (GitHub Pages, Netlify, Cloudflare Pages). There's no build step and no server code. Your decks never leave your phone. They're stored in Safari's IndexedDB.

Local preview: `python3 -m http.server 8000 -d web` then open http://localhost:8000.

## Tests

```
node tests/parse.test.mjs tests/fixtures/pharm_new.apkg tests/fixtures/pharm_legacy.apkg   # .apkg parsing, both formats
node tests/logic.test.mjs                                                                 # FSRS, typed-answer matching, templates
python3 tests/e2e.py web tests/fixtures /tmp/shots                                       # WebKit iPhone emulation (needs playwright)
```

`tests/make_fixtures.py` regenerates the fixtures with the official `anki` Python package (`pip install anki`).

## Layout

```
web/index.html, styles.css, sw.js, manifest.webmanifest
web/js/apkg.js       .apkg reader (zip, zstd, SQLite via sql.js, protobuf configs)
web/js/render.js     Anki template renderer ({{Field}}, sections, cloze, hint, type, furigana)
web/js/importer.js   turns a package into cards, imports Anki scheduling, saves to IndexedDB
web/js/quiz.js       picks the next card, builds multiple choice / typed questions
web/js/sched.js      FSRS via ts-fsrs
web/js/app.js        screens: home, gate, study, decks, starred, settings, setup guide
web/vendor/          sql.js, fflate, fzstd, ts-fsrs (all MIT)
```
