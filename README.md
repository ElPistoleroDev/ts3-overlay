# TS3 Overlay

A TeamSpeak 3 overlay for FiveM roleplay. It sits on top of the game and shows who's in your TeamSpeak channel
and who's talking or whispering to you. It also alerts you to things you shouldn't miss in the in-game chat.

Free and open source under the [MIT licence](LICENSE). Windows only. What changed in each version:
[CHANGELOG.md](CHANGELOG.md).

## Features

- **Channel list:** who's in your channel, who's talking, muted and AFK. Whispers to you are highlighted, and you
  can turn on a separate whisper pop-up and a "Recent whispers" box.
- **Callsign alerts:** a sound and pop-up when your callsign or name comes up in the in-game chat, including
  phonetic callsigns ("2 Lincoln 51") and lines spoken to you directly.
- **Priority alerts:** a red box and siren for urgent radio phrases ("officer down", "shots fired"...), HQ calls and
  panic alarms, while you're on duty. The last panic alarm stays under the list.
- **Stolen vehicles:** dispatch stolen-plate reports listed in their own box, an alert when a listed plate turns up
  in chat, and a plate check you can type into.
- **TAC tracker:** busy tactical channels shown under the list, with an optional alert, and who's in them.
- **Also:** TeamSpeak pokes and messages as pop-ups, a notepad, a radio log, a shift timer, a "Mic muted" warning
  and friends connecting.

The chat-based alerts recognise the radio, dispatch and panic-alarm line formats of the server it was made for.
Other servers may word these differently.

## Installing

Download `TS3-Overlay-Setup-<version>.exe` from [Releases](../../releases/latest) and run it. Windows may warn
that the app isn't recognised, because it isn't code-signed: choose **More info → Run anyway**.

- **TeamSpeak:** turn on the ClientQuery plugin (Tools → Options → Addons). The overlay finds its API key itself.
- **FiveM:** use **Windowed Borderless** (Settings → Graphics → Screen Type). Nothing can be drawn over exclusive
  fullscreen.
- **Callsign:** put your callsign in your TeamSpeak name as a tag, e.g. `[2L51] Name`, for callsign and priority
  alerts.

Updates come from this repository's Releases. The overlay offers a new version when it starts. Tick **Get beta
updates** (Settings → About) to be offered pre-releases too.

## Using it

The tray icon (blue dot) has Settings and most actions. Default hotkeys, all changeable in Settings → Hotkeys:

| Hotkey | Does |
| --- | --- |
| `Alt+Shift+E` | Move mode: drag the boxes, scroll over one to resize it |
| `Alt+Shift+T` | Show / hide the overlay |
| `Alt+Shift+A` | Recent alerts |
| `Alt+Shift+R` | Radio log |
| `Alt+Shift+C` | Who's in the TAC channels |
| `Alt+Shift+P` | Plate check |
| `Alt+Shift+W` | Recent whispers box |
| `Alt+Shift+N` | Notepad |
| `Alt+Shift+S` | Stolen vehicles box |
| `Alt+Shift+X` | Dismiss a priority alert |

Settings and logs are kept in `%APPDATA%\ts3-overlay`.

## How it works

- **TeamSpeak:** read through TeamSpeak's own ClientQuery plugin on `127.0.0.1:25639` (`ts3.js`).
- **In-game chat:** read from FiveM's local NUI DevTools port, read-only (`chatwatch.js`), the same method
  GTAW-Log-Parser's Assistant uses.
- **Network:** nothing is sent anywhere. The only network request is the update check against GitHub's Releases.

## Development

The app is plain JavaScript and HTML (`main.js`, `ts3.js`, `chatwatch.js`, the `*.html` pages) and runs in two
ways:

- **Installed app:** built with [Tauri](https://tauri.app) in `tauri-test/`. `shim/backend.js` provides the
  Electron and Node APIs that `main.js` uses, and `src-tauri/` holds the Rust side. The installer is about 3 MB.
- **From source:** `npm install`, then `npm start`, which runs it with Electron.

To build the installer you need Node 22 and Rust:

```
npm ci --prefix tauri-test
cd tauri-test
npx tauri build
```

### Releasing

```
.\release.ps1          # next patch version
.\release.ps1 minor    # next minor version
.\release.ps1 -Beta    # a beta, published as a pre-release
```

Every release needs an entry in `changelog.json`, which is shown in Settings → About and in the update window. The
script commits, tags and pushes. GitHub Actions (`.github/workflows/build.yml`) then builds the installer and
publishes the release with `latest.yml`, which the overlay's update check reads.
