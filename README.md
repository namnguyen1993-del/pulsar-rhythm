# Pulsar

An original touch rhythm game built as an iPhone home-screen web app. Tap circles on the beat, follow sliders, spin spinners. It plays standard-mode `.osu` / `.osz` beatmaps that you import from your phone.

**Play:** https://namnguyen1993-del.github.io/pulsar-rhythm/

## Install on iPhone
1. Open the link above in **Safari**.
2. Tap **Share** → **Add to Home Screen**.
3. Launch Pulsar from the home screen: it runs fullscreen with no Safari bars and works offline.

## Getting beatmaps onto your phone
Download `.osz` files (in Safari, or AirDrop them from a computer) so they land in the **Files** app. In Pulsar tap **Import** → **Choose File** and pick one or more `.osz` files. Loose `.osu` + audio files picked together also work.

## Features
- Hit circles, sliders (bezier, linear, perfect-circle, catmull), repeats, ticks, spinners, stacking
- 300/100/50/miss timing windows from OD, approach rate, circle size, HP drain and failing
- Mods: Easy, No Fail, Half Time, Hard Rock, Double Time, Hidden, Flashlight, Auto
- Local leaderboards per difficulty, grades, full-combo badges, unstable rate
- Profile with rating, level, play count, accuracy, top and recent plays
- Settings: audio offset + tap calibration, volumes, background dim, playfield size, hit error meter
- Backup / restore of scores and settings as a JSON file
- Built-in original demo track ("Neon Drift", synthesized in the browser) with three difficulties

Everything is stored on the device (IndexedDB). Use **Settings → Export** now and then to keep a backup.

## Notes
- Turn off silent mode if you hear no sound on older iOS versions.
- Some `.ogg` audio may not decode on older iOS; most beatmaps use `.mp3`.
- Fonts: Orbitron and Rajdhani, SIL Open Font License.
