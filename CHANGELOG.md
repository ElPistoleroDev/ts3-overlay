# Changelog

Every version of TS3 Overlay, newest first. Beta versions (`-beta`) are released on GitHub as pre-releases.
This file is generated from `changelog.json` by `scripts/changelog-md.js`; edit that file instead.

## 1.3.1 - 2026-12-21

### Added

- **TeamSpeak friends in the channel list**: your TeamSpeak friends now show in green, with the custom name you gave them in TeamSpeak, for example [117B] R. Sampaio (Jugz). You can show the custom name only instead, [117B] Jugz; the callsign and anything else in [brackets] always stays. Thanks to JugnatRets. (Settings → Overlay → Channel list → Show TeamSpeak friends)
- **Only show the overlay while TeamSpeak is open**: a new startup option that keeps the overlay hidden until you open TeamSpeak, and hides it again once you close it. To use the overlay without FiveM, turn this on and "Only show the overlay while FiveM is running" off. Thanks to JugnatRets. (Settings → Startup → Only show the overlay while TeamSpeak is open)
- TAC tracker: LSSD's A-TAC 1-3 can now be ticked too (Settings → Overlay → TAC tracker, under LSSD). Channels named "Academy" are still left out. Thanks to JugnatRets.
- **Developer mode**: a new Developer tab in Settings for trying things out: show the overlay without FiveM running, a chat tester to type in-game chat lines and see what each one does, and an optional detailed developer log saved to a folder you choose (nothing is sent anywhere). Off by default. Thanks to JugnatRets. (Settings → Developer)

### Changed

- Callsign alerts: callsigns that start with letters, like D4N1, now also match their short form ("Nora 1"), as 2L51 already matched "Lincoln 51". Thanks to JugnatRets.
- Security: the overlay windows can no longer use the app's file, program and network access, and each page only runs its own scripts, so nothing slipped into a TeamSpeak name or chat line can run. Thanks to JugnatRets.

### Fixed

- Callsign alerts: a callsign like 117B no longer alerts on just "Boy" or "B", which come up all the time. Thanks to JugnatRets.

### Removed

- Leftover licence code that nothing used any more.

## 1.3.1-beta.3 - 2026-12-19

### Added

- **TeamSpeak friends in the channel list**: your TeamSpeak friends now show in green, with the custom name you gave them in TeamSpeak, for example [117B] R. Sampaio (Jugz). You can show the custom name only instead, [117B] Jugz; the callsign and anything else in [brackets] always stays. Friends added or renamed in TeamSpeak show within 30 seconds. Thanks to JugnatRets. (Settings → Overlay → Channel list → Show TeamSpeak friends)

## 1.3.1-beta.2 - 2026-12-13

### Added

- **Only show the overlay while TeamSpeak is open**: a new startup option that keeps the overlay hidden until you open TeamSpeak, and hides it again once you close it. To use the overlay without FiveM, turn this on and "Only show the overlay while FiveM is running" off. The tray shows "Waiting for TeamSpeak…" meanwhile. Thanks to JugnatRets. (Settings → Startup → Only show the overlay while TeamSpeak is open)

## 1.3.1-beta.1 - 2026-12-13

### Added

- **Chat tester**: in developer mode, a window to type in-game chat lines without FiveM and see what each one does: callsign and priority alerts, the radio log, panic alarms and stolen vehicles. It can stand in a TeamSpeak name to try other callsigns. Lines from it are marked as simulated and aren't kept. Thanks to JugnatRets. (Settings → Developer, or the tray menu while developer mode is on)
- **Developer log**: in developer mode, an optional detailed log of what the overlay does (TeamSpeak, chat lines checked, what's shown and why, hotkeys, settings saved), one file a day, in a folder you choose. Nothing is sent anywhere. Thanks to JugnatRets. (Settings → Developer → Save a developer log)

### Changed

- Callsign alerts: callsigns that start with letters, like D4N1, now also match their short form ("Nora 1"), as 2L51 already matched "Lincoln 51". Thanks to JugnatRets.

### Fixed

- Callsign alerts: a callsign like 117B no longer alerts on just "Boy" or "B", which come up all the time. Thanks to JugnatRets.

## 1.3.1-beta - 2026-12-12

### Added

- TAC tracker: LSSD's A-TAC 1-3 can now be ticked too (Settings → Overlay → TAC tracker, under LSSD). Channels named "Academy" are still left out. Thanks to JugnatRets.
- **Developer mode**: a new Developer tab in Settings with a switch that shows the overlay without FiveM running, for trying things out. Features that need the in-game chat don't work while the game is closed. Off by default. Thanks to JugnatRets. (Settings → Developer)

### Changed

- Security: the overlay windows can no longer use the app's file, program and network access (only its hidden background page can), and each page only runs its own scripts, so nothing slipped into a TeamSpeak name or chat line can run. Thanks to JugnatRets.

### Removed

- Leftover licence code (signature checking and encrypted storage) that nothing used any more.

## 1.3.0 - 2026-11-29

### Changed

- **Free and open source**: TS3 Overlay is now open source under the MIT licence and no longer needs a token: anyone can install it, and the code is on GitHub. (Settings → About → Open source)
- Updates now come from the GitHub Releases page. Betas are published there as pre-releases, still only offered with "Get beta updates" on.
- Settings → About has Report a problem and Copy diagnostics (your version, settings and what the overlay can see, without your API key or notes) to paste into a GitHub issue.

### Removed

- The activation token and licence check.
- Online features that needed the licence server: badges on other overlay users, announcements and messages from the admin, remote restarts, forced updates and log requests. The overlay no longer sends anything anywhere; it only checks GitHub for updates.

## 1.2.2 - 2026-11-17

### Added

- **TAC tracker & TAC alert**: Busy tactical channels (LSPD TAC 1-4, LSSD S-TAC 1-2, MA 1-2) show as a small red marker under the channel list with how many are in it. Optionally a sound and pop-up when one gets busy, at most once every 3 minutes per channel. (Off by default · Settings → Overlay → TAC tracker: tick the channels to watch)
- **Mic muted warning**: A red bar on the channel list while your TeamSpeak mic is muted, so you don't talk into nothing. (On by default · Settings → Overlay → Channel list)
- **Shift timer & last panic**: How long you've been on duty, under the server name, and the latest panic alarm (where, who, how long ago) kept under the list for 30 minutes. (Shift timer is off by default (Settings → Overlay). Clear the panic line with `Alt+Shift+X`)
- **Plate check**: A small box to type a plate into, checked against the stolen vehicles list as you type. (`Alt+Shift+P` · Enter or Esc closes it and goes back to the game)
- **Radio log**: the last radio lines (BASE, HQ, TAC...) with how long ago, under the channel list. (`Alt+Shift+R`)
- **Who's in TAC**: lists who is in the ticked TAC channels. (`Alt+Shift+C`)
- Getting started: new users see a short checklist at the top of Settings.

### Changed

- **What's new shows examples**: New features in this list now come with a small picture of what they look like, where to find them (with your own hotkeys), and a Show me button that brings the real thing up on your overlay for a few seconds. (Settings → About → What's new)

## 1.2.2-beta.1 - 2026-11-16

### Added

- TAC alert: a sound and a pop-up (e.g. "TAC 2 now has 5") when a ticked TAC channel gets busy. Off by default; turn it on under Settings → Overlay → TAC tracker, where you can pick the sound. The same channel won't alert again for 3 minutes.
- Who's in TAC (Alt+Shift+C): lists who is in the ticked TAC channels, for a few seconds under the channel list.
- Radio log (Alt+Shift+R): the last radio lines (BASE, HQ, TAC...) with how long ago, under the channel list.
- Plate check (Alt+Shift+P): a small box to type a plate into, checked against the stolen vehicles list as you type. Enter or Esc closes it and goes back to the game.
- Mic muted warning: a red "Mic muted" bar on the channel list while your TeamSpeak mic is muted. On by default; Settings → Overlay → Channel list.
- Last panic: the latest panic alarm stays under the channel list (where, who, how long ago) for 30 minutes, or until you press the dismiss hotkey. On by default.
- Shift timer: "On duty 2h 14m" under the server name while you're on duty. Off by default. It carries on if the overlay restarts.
- Getting started: new users see a short checklist at the top of Settings.

## 1.2.2-beta - 2026-11-16

### Added

- TAC tracker: keep an eye on the tactical channels. Turn it on in Settings → Overlay → TAC tracker and tick the ones you want: LSPD (TAC 1-4), LSSD (S-TAC 1-2) and both (MA 1-2). When one has more than 3 people in it (you can change the number), it shows as a small red marker under the channel list with how many are in it, e.g. TAC 1 5, busiest first.

## 1.2.1 - 2026-11-05

### Fixed

- The overlay could stay on screen after closing FiveM, when FiveM was started from Steam (a FiveM helper keeps running while Steam is open). It now goes by the game itself.
- A stolen plate made of an ordinary word (like WEAPON) set off a plate alert whenever that word came up in chat, e.g. "Equipping service weapon". Plates now only match in capitals, as they appear in game.

## 1.2.1-beta - 2026-11-04

### Fixed

- The overlay could stay on screen after closing FiveM, when FiveM was started from Steam (a FiveM helper keeps running while Steam is open). It now goes by the game itself.
- A stolen plate made of an ordinary word (like WEAPON) set off a plate alert whenever that word came up in chat, e.g. "Equipping service weapon". Plates now only match in capitals, as they appear in game.

## 1.2.0 - 2026-10-29

### Changed

- TS3 Overlay is now much smaller: the download is about 3 MB instead of 98 MB. Everything looks and works the same, and your settings and token carry over.

## 1.2.0-beta - 2026-10-29

### Changed

- TS3 Overlay is now much smaller: the download is about 3 MB instead of 98 MB. Everything looks and works the same, and your settings and token carry over.

## 1.1.17 - 2026-10-25

### Added

- A search box in Settings (Ctrl+F): type what you're looking for, then click a result to jump straight to that option.
- Stolen plate alerts: when a plate from your Stolen vehicles box turns up in chat later (a plate check, a radio call, an ANPR hit), you get an alert and it flashes in the box. Turn it off in Settings → Stolen vehicles.
- The update window shows what's new in the version it's offering.
- Play more than one character? List them all in Settings → Callsign alerts → My character names, separated by commas, so your own messages as any of them never alert you.

### Changed

- The Stolen vehicles box also lists stolen reports made by officers and in other wordings, and shows the plate when the report gives one.

### Fixed

- The overlay could get stuck on "Not connected to a TeamSpeak server" after running for a long time, and "Reconnect to TeamSpeak" in the tray didn't fix it.
- If the tab selected in TeamSpeak isn't connected but another tab is, the overlay now uses the connected one.
- Your own radio calls could set off your callsign alert when you were playing a different character from the one in Settings. The surname in your TeamSpeak name now always counts as you too.

## 1.1.17-beta.2 - 2026-10-04

### Added

- A search box in Settings (Ctrl+F): type what you're looking for, then click a result to jump straight to that option.
- Stolen plate alerts: when a plate from your Stolen vehicles box turns up in chat later (a plate check, a radio call, an ANPR hit), you get an alert and it flashes in the box. Turn it off in Settings → Stolen vehicles.
- The update window shows what's new in the version it's offering.

### Changed

- The Stolen vehicles box also lists stolen reports made by officers, and shows the plate when the report gives one.

## 1.1.17-beta.1 - 2026-09-30

### Added

- Play more than one character? List them all in Settings → Callsign alerts → My character names, separated by commas, so your own messages as any of them never alert you.

### Fixed

- Your own radio calls could set off your callsign alert when you were playing a different character from the one in Settings → Callsign alerts → Character name. The surname in your TeamSpeak name now always counts as you too.

## 1.1.17-beta - 2026-09-28

### Fixed

- The overlay could get stuck on "Not connected to a TeamSpeak server" after running for a long time, and "Reconnect to TeamSpeak" in the tray didn't fix it.
- If the tab selected in TeamSpeak isn't connected but another tab is, the overlay now uses the connected one.

## 1.1.16 - 2026-09-27

### Added

- Badges next to other TS3 Overlay users, and a flask on beta testers. Turn them off in Settings → Overlay.
- A pop-up when one of your TeamSpeak friends connects to the server you're on. Turn it off in Settings → Messages.
- A warning when FiveM is in exclusive fullscreen, which hides the overlay, with how to fix it. It clears itself once you switch to Windowed Borderless.
- The overlay can show announcements and messages from the admin, with a sound (a new "Little ping"; pick another, or None, in Settings → Messages).

### Changed

- With "Hide after" set, the Recent whispers box only appears when you press its hotkey, not whenever someone whispers you.
- Boxes left on a monitor that's no longer connected now appear on your main screen, and go back when it's reconnected.
- "What's new" groups each update's changes into Added, Changed, Fixed and Removed, and shows the latest update with older ones under "Show older updates".

### Fixed

- Callsign and priority alerts sometimes going off again for an old message.

## 1.1.16-beta.2 - 2026-09-27

### Added

- A sound (a new "Little ping") for anything from the admin: announcements, messages, restarts and log requests. Pick another, or None, in Settings → Messages.

### Changed

- With "Hide after" set, the Recent whispers box only appears when you press its hotkey, not whenever someone whispers you.
- "What's new" shows the latest update, with older ones tucked away under "Show older updates".

## 1.1.16-beta.1 - 2026-09-26

### Added

- A pop-up when one of your TeamSpeak friends connects to the server you're on. Turn it off in Settings → Messages.

### Changed

- Badges on other TS3 Overlay users are now shown by default. Turn them off in Settings → Overlay.

## 1.1.16-beta - 2026-09-26

### Added

- Optional badges: turn on "Show badges on other TS3 Overlay users" (Settings → Overlay) to see a badge next to anyone using the overlay, and a flask on beta testers.
- A warning when FiveM is in exclusive fullscreen, which hides the overlay, with how to fix it. It clears itself once you switch to Windowed Borderless.
- The overlay can now show announcements and messages from the admin.

### Changed

- "What's new" now groups each update's changes into Added, Changed, Fixed and Removed, and shows them all without scrolling when there's room.
- Boxes left on a monitor that's no longer connected now appear on your main screen, and go back when it's reconnected.

## 1.1.15 - 2026-09-26

### Added

- Notepad box: with your cursor up in game, click it and type. Notes are saved as you type, and there's a Clear button (with Undo).
- "Stolen vehicles" box listing stolen plate reports from dispatch, with who reported it and their number.
- The Recent whispers box can hide by itself a set number of seconds after a whisper ends.

### Changed

- New look for the channel commander badge, based on the LSSD sheriff's badge.

### Fixed

- Alerts sometimes going off a second time for the same message (for example after alt-tabbing or opening Settings).

## 1.1.15-beta.2 - 2026-09-25

### Fixed

- Alerts sometimes going off a second time for the same message (for example after alt-tabbing or opening Settings).

## 1.1.15-beta.1 - 2026-09-25

### Changed

- New look for the channel commander badge, based on the LSSD sheriff's badge.

## 1.1.15-beta - 2026-09-25

### Added

- Notepad box: with your cursor up in game, click it and type. Notes are saved as you type, and there's a Clear button (with Undo).
- "Stolen vehicles" box listing stolen plate reports from dispatch, with who reported it and their number.
- The Recent whispers box can hide by itself a set number of seconds after a whisper ends.

## 1.1.14 - 2026-09-25

### Added

- "Get beta updates" option in Settings → About: try new features before everyone else, and go back to the stable version whenever you like.

## 1.1.10 - 2026-09-25

### Changed

- "What's new" now lists every update since v1.1.10, newest first.

## 1.1.9 - 2026-09-25

- "What's new" now shows just the changes in the version you're running.

## 1.1.8 - 2026-09-25

- New "What's new" section here in Settings → About, listing what changed in each version.
- Darker scrollbars in Settings to match the theme.

## 1.1.7 - 2026-09-25

- Updates now download only the parts that changed, usually under 1 MB, so they finish in seconds.
- If that isn't possible, it automatically falls back to downloading the full update.

## 1.1.6 - 2026-09-25

- Much more reliable updates: the download resumes if your connection drops, and is checked before installing.
- Fixed an issue where an update could start two installers at once and not install.

## 1.1.5 - 2026-09-25

- Updates try to recover by themselves if a download stalls.
- Update activity is now recorded in updater.log in the settings folder.

## 1.1.4 - 2026-09-25

- The update progress bar now shows real download progress.

## 1.1.3 - 2026-09-25

- Smaller app: unused language files removed (about 48 MB less on disk).

## 1.1.2 - 2026-09-25

- New update window with a progress bar, instead of the Windows pop-up.

## 1.1.1 - 2026-09-25

- Tamper protection: the app won't start if its files have been modified.
- The token screen now says who to message on Discord for a token.

## 1.1.0 - 2026-09-25

- Token activation: each token works on one PC.
- Automatic updates, offered when the overlay starts.
- Now installs like a normal app instead of a single exe.
- New About tab in Settings.

## 1.0.0 - 2026-09-24

- First version: channel list with talking and whisper highlights, sheriff badge for channel commanders.
- Whisper pop-up and Recent whispers box.
- Callsign alerts from the in-game chat, including phonetic callsigns.
- Priority alerts (red box) for urgent radio calls and panic alarms.
- TeamSpeak pokes and messages on screen, and the Recent alerts panel.
- Move and resize every box, auto-start with Windows, show only while FiveM is running.
