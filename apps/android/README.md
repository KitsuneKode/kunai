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
| `UpdateFile.java`      | Checks the update address, size, checksum, app, version and signing key |
| `UpdateSource.java`    | Reads `android.json`, downloads the APK and checks its signing key      |
| `Updater.java`         | Keeps update settings, waits for the player and starts the install      |
| `UpdateJob.java`       | Schedules the daily update check with `JobScheduler`                    |
| `UpdateReceiver.java`  | Handles Android's `PackageInstaller` result and confirmation prompt     |

Android’s own tools build the app. There are no extra libraries or Gradle.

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

## Updates

**Source fixes** arrive separately. Once the page is listening, `kunai serve`
loads the installed source pack and looks for signed fixes every six hours.
Offline mode and the **Fix sources automatically** setting control those checks.

**App updates** are in **Settings → Kunai for Android**. The installed version,
update status and next action appear together. Kunai checks `android.json` on
the `published` branch when it opens and about once a day through Android’s
`JobScheduler`. It can also read a backup from jsDelivr.

- **Automatic** is the default. Tap **Allow** and turn on **Allow from this
  source** in Android Settings. Kunai downloads on unmetered networks.
  Tap **Update** to use a metered connection.
- **Ask me** checks for new versions and waits for **Update** before downloading.
- **Off** cancels scheduled checks. Offline mode also stops checks and downloads.

Kunai checks the HTTPS release address, byte count, SHA-256, package name,
higher version code and matching signing certificate. It waits for you to
close the player, including paused video and the small window. Installing
stops the app. Open it again to see the new version on Home.

Android 12 and newer can install automatically. Android 9–11 ask you to
confirm, and newer versions can also ask. Cancelling leaves that version
available until you choose **Update**. An older build without this updater
needs one manual APK install first.

## Publish

After a Kunai version is out, run the `Android release` workflow with that version. It
wraps the program from that release, signs it, waits for the owner's approval and makes a
release named `android-v0.6.0`. After the release exists, it writes `android.json`
(`version`, `versionCode`, `url`, `size`, `sha256`) to the `published` branch using
`PUBLISH_NEWEST_BY: .versionCode` so an older run cannot overwrite a newer release.
The key is in the `release-production` environment as
`KUNAI_ANDROID_KEYSTORE_BASE64` and `KUNAI_ANDROID_KEYSTORE_PASSWORD`.

## Test an update

From `apps/android`, check the download and install rules with a JDK alone.

```sh
javac --release 17 -d dist/update-test src/in/kitsunekode/kunai/UpdateFile.java test/UpdateFileTest.java
java -cp dist/update-test in.kitsunekode.kunai.UpdateFileTest
```

For a private emulator test, use `--debug --version 0.7.1` and
`--debug --version 0.7.2` with separate `--out` paths and the same throwaway
key. Serve the second APK and its `android.json` on loopback. Point the
manifest’s `url` at the APK on that same server. Install the first build,
then use `adb reverse` for the port and `run-as in.kitsunekode.kunai` to
write the manifest URL to `files/debug-update-url.txt` before starting the app.
Only a debug build reads that file, and both test URLs must use `127.0.0.1`.

## Test on a device

```sh
bun run --cwd apps/android apk --program /tmp/kunai/kunai-android-x64 --debug
bun run --cwd apps/android test:device dist/kunai-x86_64.apk --live "Night of the Living Dead"
```

`--live` searches, plays and needs a source that answers today. The `Android app`
workflow runs the rest on an emulator for every change here or to the phone page.
