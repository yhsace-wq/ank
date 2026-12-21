# Study Gate for iPhone (native, real Screen Time lock)

Pick apps from Apple's list; they get locked by iOS itself. Opening one shows a "Answer a card first" screen. Tap **Answer a card**, tap the notification that appears, answer one card, and your apps open for the unlock length you set (5 minutes by default). Then they lock again on their own.

The study screens are the same code as the web version (`../web`), bundled inside the app so they work offline.

## Needs

- A Mac with Xcode 16 or newer
- A paid Apple Developer Program membership ($99/year). Apple only allows the Screen Time API (Family Controls) on paid accounts.
- iPhone on iOS 17 or newer, with Developer Mode on (Settings › Privacy & Security › Developer Mode)

## Install (one time, about 10 minutes)

1. Open `ios/Config.xcconfig` in any text editor and change the two lines at the top:
   - `DEVELOPMENT_TEAM`: your Team ID, from developer.apple.com/account › Membership details
   - `BUNDLE_PREFIX`: anything reverse-domain that's yours, e.g. `com.sachin`
2. Open `ios/StudyGate.xcodeproj` in Xcode.
3. Plug in your iPhone, choose it at the top of the Xcode window, and press **Run** (▶).
   Xcode registers the app ID, the App Group and the Family Controls capability for you. If it asks to register your device, say yes.
4. On the phone: allow Screen Time access, allow notifications, choose your apps. Done.

The app stays installed for a year (the length of a paid developer profile). After that, press Run again.

## How it fits together

```
StudyGate (app)         SwiftUI shell + WKWebView running ../web, app picker, unlock
ShieldConfig (ext)      the lock screen iOS shows over a blocked app
ShieldAction (ext)      "Answer a card" → posts a notification that opens the app on a question
ActivityMonitor (ext)   puts the lock back when the unlock time runs out
Shared/BlockStore.swift selection + shield + timed unlock, shared through an App Group
```

Apple doesn't let a lock screen open its own app directly, which is why the notification step exists. Every app in this category works the same way.

`project.yml` is the XcodeGen spec the project was generated from. Only needed if you add targets.
