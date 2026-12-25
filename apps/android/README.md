# Kunai for Android

One app to install, with nothing else to set up: no Termux, no player, no computer.

It is a small screen around the same program the terminal uses. Android unpacks
`libkunai.so`, which is Kunai's own Android build, and the app runs
`kunai serve --no-open` with it. The page that opens is the phone page from
`apps/cli/src/app/serve/web`, so a change there reaches the app too.

| File                   | What it does                                                            |
| ---------------------- | ----------------------------------------------------------------------- |
| `Engine.java`          | Starts Kunai, reads its link, says when it stops                        |
| `MainActivity.java`    | The page, full screen, back, the small window, searches from other apps |
| `PlaybackService.java` | Lock screen, notification and headset controls                          |
| `Playing.java`         | What the page says is on (`PhoneNowPlaying` in `phone-types.ts`)        |

There are no libraries and no Gradle. The Java comes to about 30 KB; the
rest is Kunai.

## Build

You need a JDK (17 or newer) and the Android SDK with `build-tools;36.0.0` and
`platforms;android-36`.

```sh
bun run --cwd apps/cli build:binaries -- --only android-arm64 --output-directory /tmp/kunai
export JAVA_HOME=... ANDROID_HOME=...
bun run --cwd apps/android apk --program /tmp/kunai/kunai-android-arm64
adb install -r apps/android/dist/kunai-arm64-v8a.apk
```

Use `android-x64` for an emulator on a PC.

## The signing key

Android only updates an app when the new one has the same key. A build with no key
set gets a test key made on that computer, so it can never update a published app.
A published app needs one key, kept for good, in `KUNAI_ANDROID_KEYSTORE` and
`KUNAI_ANDROID_KEYSTORE_PASSWORD`. If it is lost, everyone has to uninstall first.

## Publish

After a Kunai version is out, run the `Android release` workflow with that version. It
wraps the program from that release, signs it, waits for the owner's approval and makes a
release named `android-v0.6.0`. The key is in the `release-production` environment as
`KUNAI_ANDROID_KEYSTORE_BASE64` and `KUNAI_ANDROID_KEYSTORE_PASSWORD`.

## Test on a device

```sh
bun run --cwd apps/android apk --program /tmp/kunai/kunai-android-x64 --debug
bun run --cwd apps/android test:device dist/kunai-x86_64.apk --live "Night of the Living Dead"
```

`--live` searches, plays and needs a source that answers today. The `Android app`
workflow runs the rest on an emulator for every change here or to the phone page.
