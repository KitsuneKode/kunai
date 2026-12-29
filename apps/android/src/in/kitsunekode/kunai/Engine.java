package in.kitsunekode.kunai;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Kunai itself: the Android build of the command-line program, running `kunai serve`.
 *
 * It ships as `libkunai.so` because Android runs nothing an app wrote, only what it unpacked from
 * the app's own native libraries. The page it serves is open to this phone alone and needs the
 * secret in the link it prints.
 */
final class Engine {
  interface Listener {
    void onReady(String link);

    /** @param trouble what Kunai said went wrong, or empty when it was only closed */
    void onStopped(String trouble);

    void onDownloadNotice(String json);
  }

  static final String TAG = "Kunai";
  private static final Pattern LINK = Pattern.compile("http://127\\.0\\.0\\.1:\\d+/#\\S+");
  private static final String DOWNLOAD_STATE_PREFIX = "KUNAI_DOWNLOAD_STATE:";
  private static final int LINES_KEPT = 8;

  private final Context context;
  private final Listener listener;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final NetworkState networkState;
  private Process process;

  Engine(Context context, Listener listener) {
    this.context = context.getApplicationContext();
    this.listener = listener;
    this.networkState = new NetworkState(this.context);
  }

  boolean isRunning() {
    return process != null && process.isAlive();
  }

  void start() {
    if (isRunning()) return;
    networkState.start();
    File home = context.getFilesDir();
    ProcessBuilder command =
        new ProcessBuilder(
                context.getApplicationInfo().nativeLibraryDir + "/libkunai.so",
                "serve",
                "--no-open")
            .directory(home)
            .redirectErrorStream(true);
    Map<String, String> env = command.environment();
    env.put("HOME", home.getPath());
    env.put("TMPDIR", context.getCacheDir().getPath());
    env.put("XDG_CACHE_HOME", context.getCacheDir().getPath());
    env.put("NO_COLOR", "1");
    env.put("KUNAI_ANDROID_APP", "1");
    env.put("KUNAI_NETWORK_STATE_FILE", networkState.file().getPath());
    try {
      process = command.start();
    } catch (IOException error) {
      Log.e(TAG, "Kunai did not start", error);
      listener.onStopped(String.valueOf(error.getMessage()));
      return;
    }
    Process started = process;
    Thread reader = new Thread(() -> read(started), "kunai-output");
    reader.setDaemon(true);
    reader.start();
  }

  /** Kunai saves the place in the film on this signal, then ends. */
  void stop() {
    networkState.stop();
    Process running = process;
    process = null;
    if (running != null) running.destroy();
  }

  private void read(Process from) {
    ArrayDeque<String> last = new ArrayDeque<>();
    try (BufferedReader lines =
        new BufferedReader(new InputStreamReader(from.getInputStream()))) {
      for (String line = lines.readLine(); line != null; line = lines.readLine()) {
        Matcher link = LINK.matcher(line);
        if (link.find()) {
          String found = link.group();
          main.post(() -> listener.onReady(found));
          continue; // The link holds the secret, so it stays out of the log.
        }
        if (line.startsWith(DOWNLOAD_STATE_PREFIX)) {
          String payload = line.substring(DOWNLOAD_STATE_PREFIX.length());
          main.post(() -> listener.onDownloadNotice(payload));
          continue;
        }
        Log.i(TAG, line);
        if (last.size() == LINES_KEPT) last.removeFirst();
        last.addLast(line);
      }
    } catch (IOException closed) {
      // The program ended; what it said is already kept.
    }
    String trouble = failed(from) ? String.join("\n", last) : "";
    main.post(
        () -> {
          if (process == from) {
            process = null;
            listener.onStopped(trouble);
          }
        });
  }

  /** Ending by itself is 0, and Android ending it to free memory is 128 or more. */
  private static boolean failed(Process ended) {
    try {
      int code = ended.waitFor();
      return code > 0 && code < 128;
    } catch (InterruptedException stopped) {
      return false;
    }
  }
}
