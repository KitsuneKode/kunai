package in.kitsunekode.kunai;

import android.app.Activity;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Checks for a newer signed APK, downloads and verifies it, and installs it through Android's
 * {@link PackageInstaller}.
 *
 * A bad update file or a dead network must never stop Kunai from opening.
 */
final class Updater {
  static final int JOB_ID = 4201;
  private static final long CHECK_INTERVAL_MS = 24L * 60 * 60 * 1000;
  private static final int MAX_JSON_BYTES = 16 * 1024;
  private static final int MAX_REDIRECTS = 5;
  private static final int CONNECT_TIMEOUT_MS = 10_000;
  private static final int READ_TIMEOUT_MS = 15_000;
  private static final String PREFS = "kunai_update";
  private static final String KEY_MODE = "mode";
  private static final String KEY_LAST_VERSION = "last_version_code";
  private static final String KEY_UPDATED_TO = "updated_to";

  private static final String MODE_AUTO = "auto";
  private static final String MODE_ASK = "ask";
  private static final String MODE_OFF = "off";

  private static Updater instance;

  static synchronized Updater get(Context context) {
    if (instance == null) instance = new Updater(context.getApplicationContext());
    return instance;
  }

  private final Context context;
  private final SharedPreferences prefs;
  private final File updatesDir;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final ExecutorService worker =
      Executors.newSingleThreadExecutor(
          task -> {
            Thread thread = new Thread(task, "kunai-updater");
            thread.setDaemon(true);
            return thread;
          });
  private final AtomicInteger generation = new AtomicInteger();

  private Runnable listener;
  private Activity currentActivity;
  private boolean appOnScreen;
  private boolean playerOpen;
  private boolean smallWindow;
  private boolean busy;
  private int activeJobRunId = -1;
  private boolean autoInstallPending;

  private String state = "idle";
  private String availableVersion = "";
  private String detail = "";
  private int progress = -1;
  private UpdateFile pendingUpdate;
  private File readyApk;
  private Intent pendingConfirm;

  private Updater(Context context) {
    this.context = context;
    this.prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    this.updatesDir = new File(context.getCacheDir(), "updates");
    recordInstalledVersion();
    cleanUpdatesDir();
  }

  void attach(Activity activity, Runnable onChange) {
    synchronized (this) {
      currentActivity = activity;
      listener = onChange;
      appOnScreen = true;
    }
  }

  void detach(Activity activity) {
    synchronized (this) {
      if (currentActivity == activity) {
        currentActivity = null;
        listener = null;
        appOnScreen = false;
      }
    }
  }

  void setOnScreen(boolean visible) {
    synchronized (this) {
      appOnScreen = visible;
    }
  }

  void setPlayerOpen(boolean open) {
    boolean maybeInstall;
    synchronized (this) {
      if (playerOpen == open) return;
      playerOpen = open;
      maybeInstall = !open && !smallWindow && autoInstallPending;
    }
    if (maybeInstall) tryDeferredInstall();
  }

  void setSmallWindow(boolean small) {
    boolean maybeInstall;
    synchronized (this) {
      if (smallWindow == small) return;
      smallWindow = small;
      maybeInstall = !small && !playerOpen && autoInstallPending;
    }
    if (maybeInstall) tryDeferredInstall();
  }

  private boolean isPlaybackBlocking() {
    synchronized (this) {
      return playerOpen || smallWindow || PlaybackService.isActive();
    }
  }

  private boolean isDebuggable() {
    return (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
  }

  private String debugOverrideUrl() {
    if (!isDebuggable()) return null;
    File file = new File(context.getFilesDir(), "debug-update-url.txt");
    if (!file.isFile() || file.length() > 512) return null;
    try (FileInputStream in = new FileInputStream(file)) {
      String raw = new String(readBounded(in, 512), StandardCharsets.UTF_8).trim();
      return raw.isEmpty() ? null : raw;
    } catch (IOException ignored) {
      return null;
    }
  }

  private PackageInfo ownPackageInfo() throws IOException {
    try {
      PackageManager pm = context.getPackageManager();
      int flags = PackageManager.GET_SIGNING_CERTIFICATES;
      if (Build.VERSION.SDK_INT >= 33) {
        return pm.getPackageInfo(
            context.getPackageName(), PackageManager.PackageInfoFlags.of(flags));
      }
      return pm.getPackageInfo(context.getPackageName(), flags);
    } catch (PackageManager.NameNotFoundException missing) {
      throw new IOException("Could not read the installed app version.", missing);
    }
  }

  private String ownVersionName() {
    try {
      String name = ownPackageInfo().versionName;
      return name == null ? "0.0.0" : name;
    } catch (IOException ignored) {
      return "0.0.0";
    }
  }

  private long ownVersionCode() {
    try {
      return ownPackageInfo().getLongVersionCode();
    } catch (IOException ignored) {
      return 0;
    }
  }

  private boolean canInstall() {
    return context.getPackageManager().canRequestPackageInstalls();
  }

  private String mode() {
    String saved = prefs.getString(KEY_MODE, MODE_AUTO);
    if (MODE_ASK.equals(saved) || MODE_OFF.equals(saved)) return saved;
    return MODE_AUTO;
  }

  private boolean isOffline() {
    File config = new File(context.getFilesDir(), ".config/kunai/config.json");
    if (!config.isFile() || config.length() > 1024 * 1024) return false;
    try (FileInputStream in = new FileInputStream(config)) {
      JSONObject json = new JSONObject(new String(readBounded(in, 1024 * 1024), StandardCharsets.UTF_8));
      return json.optBoolean("offlineMode", false);
    } catch (IOException | JSONException unreadable) {
      return false;
    }
  }

  private boolean isMetered() {
    ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
    return manager != null && manager.isActiveNetworkMetered();
  }

  /** Remembers the running version so we can announce once right after an update. */
  private void recordInstalledVersion() {
    long current = ownVersionCode();
    if (current <= 0) return;
    long previous = prefs.getLong(KEY_LAST_VERSION, 0);
    if (previous == 0) {
      prefs.edit().putLong(KEY_LAST_VERSION, current).apply();
    } else if (current > previous) {
      prefs
          .edit()
          .putLong(KEY_LAST_VERSION, current)
          .putString(KEY_UPDATED_TO, ownVersionName())
          .apply();
    }
  }

  void dismissUpdated() {
    prefs.edit().remove(KEY_UPDATED_TO).apply();
    notifyChanged();
  }

  void onAppOpen() {
    syncSchedule();
    cleanUpdatesDir();
    if (MODE_OFF.equals(mode())) return;
    checkAsync(false, null);
  }

  void onAppResume() {
    boolean canNow = canInstall();
    File apk = null;
    UpdateFile update = null;
    boolean triggerInstall = false;
    UpdateFile downloadNow = null;
    synchronized (this) {
      if (canNow && "needs-permission".equals(state)) {
        if (readyApk != null && readyApk.isFile() && pendingUpdate != null) {
          if (isPlaybackBlocking()) {
            setLocked("ready", pendingUpdate.version, "Close the player to finish installing.", -1);
          } else {
            apk = readyApk;
            update = pendingUpdate;
            triggerInstall = true;
          }
        } else if (pendingUpdate != null && MODE_AUTO.equals(mode())) {
          downloadNow = pendingUpdate;
        } else {
          setLocked("idle", "", "", -1);
        }
      }
    }
    notifyChanged();
    if (triggerInstall) {
      startInstall(apk, update);
    } else if (downloadNow != null) {
      startDownload(downloadNow, false);
    }
  }

  void syncSchedule() {
    JobScheduler scheduler = context.getSystemService(JobScheduler.class);
    if (scheduler == null) return;
    if (MODE_OFF.equals(mode())) {
      scheduler.cancel(JOB_ID);
      return;
    }
    if (scheduler.getPendingJob(JOB_ID) != null) return;
    JobInfo job =
        new JobInfo.Builder(JOB_ID, new ComponentName(context, UpdateJob.class))
            .setPeriodic(CHECK_INTERVAL_MS)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .build();
    scheduler.schedule(job);
  }

  void setMode(String nextMode) {
    if (!MODE_AUTO.equals(nextMode) && !MODE_ASK.equals(nextMode) && !MODE_OFF.equals(nextMode))
      return;
    prefs.edit().putString(KEY_MODE, nextMode).apply();
    syncSchedule();
    if (MODE_OFF.equals(nextMode)) {
      generation.incrementAndGet();
      synchronized (this) {
        autoInstallPending = false;
        pendingConfirm = null;
        pendingUpdate = null;
        readyApk = null;
        setLocked("idle", "", "", -1);
      }
      cleanUpdatesDir(-2);
      notifyChanged();
      return;
    }
    if (MODE_AUTO.equals(nextMode) && !canInstall()) {
      synchronized (this) {
        setLocked(
            "needs-permission",
            availableVersion,
            "Allow Kunai to install updates so new versions arrive automatically.",
            -1);
      }
      notifyChanged();
      return;
    }
    checkAsync(false, null);
  }

  void performAction(String action, Activity activity) {
    if ("allow".equals(action)) {
      openInstallPermission(activity);
      return;
    }
    if ("check".equals(action) || "retry".equals(action)) {
      checkAsync(true, null);
      return;
    }
    if ("update".equals(action)) {
      if (isOffline()) {
        setState("offline", availableVersion, "Turn off offline mode to check for updates.", -1);
        return;
      }
      UpdateFile chosen;
      synchronized (this) {
        chosen = pendingUpdate;
      }
      if (chosen == null) {
        checkAsync(true, null);
        return;
      }
      if (!canInstall()) {
        setState(
            "needs-permission",
            chosen.version,
            "Allow Kunai to install updates to install version " + chosen.version + ".",
            -1);
        return;
      }
      startDownload(chosen, true);
      return;
    }
    if ("install".equals(action)) {
      if (isPlaybackBlocking()) {
        setState("ready", availableVersion, "Close the player to finish installing.", -1);
        return;
      }
      if (!canInstall()) {
        openInstallPermission(activity);
        return;
      }
      Intent confirm;
      File apk;
      UpdateFile update;
      synchronized (this) {
        confirm = pendingConfirm;
        pendingConfirm = null;
        apk = readyApk;
        update = pendingUpdate;
      }
      if (confirm != null) {
        launchConfirm(confirm, activity);
      } else if (apk != null && apk.isFile() && update != null) {
        startInstall(apk, update);
      } else {
        checkAsync(true, null);
      }
    }
  }

  private void openInstallPermission(Activity activity) {
    Intent intent =
        new Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + context.getPackageName()));
    try {
      if (activity != null) activity.startActivity(intent);
      else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    } catch (ActivityNotFoundException unavailable) {
      setState(
          "failed",
          availableVersion,
          "Open Android Settings to allow Kunai to install updates.",
          -1);
    }
  }

  private void launchConfirm(Intent confirm, Activity activity) {
    try {
      if (activity != null) activity.startActivity(confirm);
      else context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      setState("installing", availableVersion, "", -1);
    } catch (ActivityNotFoundException failed) {
      setState("failed", availableVersion, "Could not open the Android installer.", -1);
    }
  }

  void cancelActive() {
    boolean changed = false;
    synchronized (this) {
      if (activeJobRunId < 0 || generation.get() != activeJobRunId) return;
      generation.incrementAndGet();
      activeJobRunId = -1;
      if (MODE_OFF.equals(mode())) return;
      if (!"checking".equals(state) && !"downloading".equals(state)) return;
      if (pendingUpdate != null) {
        setLocked("available", pendingUpdate.version, "", -1);
      } else if (!availableVersion.isEmpty()) {
        setLocked("available", availableVersion, "", -1);
      } else {
        setLocked("idle", "", "", -1);
      }
      changed = true;
    }
    if (changed) notifyChanged();
  }

  void runJob(Runnable done) {
    if (MODE_OFF.equals(mode())) {
      done.run();
      return;
    }
    checkAsync(false, done, true);
  }

  private void checkAsync(boolean manual, Runnable done) {
    checkAsync(manual, done, false);
  }

  private void checkAsync(boolean manual, Runnable done, boolean fromJob) {
    final int runId;
    synchronized (this) {
      if (busy) {
        if (done != null) done.run();
        return;
      }
      busy = true;
      runId = generation.incrementAndGet();
      activeJobRunId = fromJob ? runId : -1;
    }
    worker.execute(
        () -> {
          try {
            doCheck(manual, runId);
          } finally {
            synchronized (Updater.this) {
              busy = false;
              if (activeJobRunId == runId) activeJobRunId = -1;
            }
            if (done != null) done.run();
          }
        });
  }

  private void startDownload(UpdateFile update, boolean manual) {
    final int runId;
    synchronized (this) {
      if (busy) return;
      busy = true;
      runId = generation.incrementAndGet();
      activeJobRunId = -1;
    }
    worker.execute(
        () -> {
          try {
            downloadAndMaybeInstall(update, manual, runId);
          } finally {
            synchronized (Updater.this) {
              busy = false;
            }
          }
        });
  }

  private void startInstall(File apk, UpdateFile update) {
    synchronized (this) {
      if (busy) return;
      busy = true;
    }
    worker.execute(
        () -> {
          try {
            installApk(apk, update);
          } finally {
            synchronized (Updater.this) {
              busy = false;
            }
          }
        });
  }

  private void tryDeferredInstall() {
    File apk;
    UpdateFile update;
    synchronized (this) {
      if (busy || readyApk == null || !readyApk.isFile() || pendingUpdate == null) return;
      if (!canInstall() || isPlaybackBlocking()) return;
      apk = readyApk;
      update = pendingUpdate;
      autoInstallPending = false;
      busy = true;
    }
    worker.execute(
        () -> {
          try {
            installApk(apk, update);
          } finally {
            synchronized (Updater.this) {
              busy = false;
            }
          }
        });
  }

  private void doCheck(boolean manual, int runId) {
    if (isOffline()) {
      setStateIfCurrent(runId, "offline", "", "Turn off offline mode to check for updates.", -1);
      return;
    }
    if (!manual && MODE_OFF.equals(mode())) return;
    if (!setStateIfCurrent(runId, "checking", "", "", -1)) return;
    String override = debugOverrideUrl();
    boolean allowLocal = override != null;
    UpdateFile found;
    try {
      found = fetchManifest(override, allowLocal);
    } catch (IOException error) {
      if (generation.get() != runId) return;
      Log.w(Engine.TAG, "Update check failed: " + error.getMessage());
      if (manual) {
        setStateIfCurrent(runId, "failed", "", plainError(error, "Could not check for updates."), -1);
      } else {
        boolean hasReady;
        String readyVersion;
        synchronized (this) {
          hasReady = readyApk != null && readyApk.isFile() && pendingUpdate != null;
          readyVersion = hasReady ? pendingUpdate.version : "";
        }
        setStateIfCurrent(runId, hasReady ? "ready" : "idle", readyVersion, "", -1);
      }
      return;
    }
    if (generation.get() != runId) return;
    if (found == null || found.versionCode <= ownVersionCode()) {
      synchronized (this) {
        if (generation.get() != runId) return;
        pendingUpdate = null;
        readyApk = null;
        autoInstallPending = false;
      }
      cleanUpdatesDir(-2);
      setStateIfCurrent(runId, "up-to-date", "", "", -1);
      return;
    }
    synchronized (this) {
      if (generation.get() != runId) return;
      pendingUpdate = found;
    }
    File existing = apkFileFor(found.versionCode);
    if (existing.isFile() && existing.length() == found.size) {
      try {
        found.verifyFile(existing);
        verifyArchive(existing, found);
        synchronized (this) {
          if (generation.get() != runId) return;
          readyApk = existing;
        }
        maybeAutoInstall(existing, found, manual);
        return;
      } catch (IOException invalid) {
        existing.delete();
      }
    }
    if (MODE_AUTO.equals(mode())) {
      if (!canInstall()) {
        setStateIfCurrent(
            runId,
            "needs-permission",
            found.version,
            "Allow Kunai to install updates so new versions arrive automatically.",
            -1);
        return;
      }
      if (!manual && isMetered()) {
        setStateIfCurrent(runId, "waiting-wifi", found.version, "Will download on Wi-Fi.", -1);
        return;
      }
      downloadAndMaybeInstall(found, manual, runId);
      return;
    }
    if (manual) {
      if (!canInstall()) {
        setStateIfCurrent(
            runId,
            "needs-permission",
            found.version,
            "Allow Kunai to install updates to install version " + found.version + ".",
            -1);
        return;
      }
      downloadAndMaybeInstall(found, true, runId);
    } else {
      setStateIfCurrent(runId, "available", found.version, "", -1);
    }
  }

  private void downloadAndMaybeInstall(UpdateFile update, boolean manual, int runId) {
    if (isOffline()) {
      setStateIfCurrent(
          runId, "offline", update.version, "Turn off offline mode to download updates.", -1);
      return;
    }
    if (!manual && isMetered()) {
      setStateIfCurrent(runId, "waiting-wifi", update.version, "Will download on Wi-Fi.", -1);
      return;
    }
    if (!updatesDir.isDirectory() && !updatesDir.mkdirs()) {
      setStateIfCurrent(
          runId, "failed", update.version, "Could not create space for the update.", -1);
      return;
    }
    cleanUpdatesDir(update.versionCode);
    File part = new File(updatesDir, "update-" + update.versionCode + ".part");
    File target = apkFileFor(update.versionCode);
    if (part.exists()) part.delete();
    if (!setStateIfCurrent(runId, "downloading", update.version, "", 0)) return;
    try {
      HttpURLConnection connection = openFollowingRedirects(update.url, update.allowLocal);
      try {
        int code = connection.getResponseCode();
        if (code < 200 || code >= 300) {
          throw new IOException("Could not download the update (" + code + ").");
        }
        try (InputStream in = connection.getInputStream();
            FileOutputStream fileOut = new FileOutputStream(part)) {
          OutputStream counting =
              new OutputStream() {
                long written;
                int lastPercent;
                long lastNotify;

                @Override
                public void write(int b) throws IOException {
                  fileOut.write(b);
                  bump(1);
                }

                @Override
                public void write(byte[] bytes, int off, int len) throws IOException {
                  fileOut.write(bytes, off, len);
                  bump(len);
                }

                private void bump(int count) {
                  written += count;
                  int percent = (int) Math.min(100, (written * 100) / update.size);
                  long now = System.currentTimeMillis();
                  if (percent >= lastPercent + 2 || now - lastNotify >= 250 || percent == 100) {
                    lastPercent = percent;
                    lastNotify = now;
                    setStateIfCurrent(runId, "downloading", update.version, "", percent);
                  }
                }
              };
          update.copy(in, counting, () -> generation.get() == runId && !MODE_OFF.equals(mode()));
        }
      } finally {
        connection.disconnect();
      }
      if (generation.get() != runId) {
        part.delete();
        return;
      }
      verifyArchive(part, update);
      if (target.exists()) target.delete();
      if (!part.renameTo(target)) {
        throw new IOException("Could not save the verified update.");
      }
    } catch (IOException error) {
      part.delete();
      if (generation.get() != runId) return;
      Log.w(Engine.TAG, "Update download failed: " + error.getMessage());
      setStateIfCurrent(
          runId, "failed", update.version, plainError(error, "Could not download the update."), -1);
      return;
    }
    synchronized (this) {
      readyApk = target;
      pendingUpdate = update;
    }
    maybeAutoInstall(target, update, manual);
  }

  private void maybeAutoInstall(File apk, UpdateFile update, boolean manual) {
    if (!canInstall()) {
      setState(
          "needs-permission",
          update.version,
          "Allow Kunai to install updates to install version " + update.version + ".",
          -1);
      return;
    }
    if (isPlaybackBlocking()) {
      synchronized (this) {
        autoInstallPending = manual || MODE_AUTO.equals(mode());
      }
      setState("ready", update.version, "Will install when playback stops.", -1);
      return;
    }
    if (manual || MODE_AUTO.equals(mode())) {
      installApk(apk, update);
    } else {
      setState("ready", update.version, "", -1);
    }
  }

  private void installApk(File apk, UpdateFile update) {
    if (isPlaybackBlocking()) {
      synchronized (this) {
        autoInstallPending = true;
      }
      setState("ready", update.version, "Will install when playback stops.", -1);
      return;
    }
    if (!canInstall()) {
      setState(
          "needs-permission",
          update.version,
          "Allow Kunai to install updates to install version " + update.version + ".",
          -1);
      return;
    }
    try {
      verifyArchive(apk, update);
    } catch (IOException invalid) {
      apk.delete();
      synchronized (this) {
        readyApk = null;
      }
      setState("failed", update.version, plainError(invalid, "The update could not be checked."), -1);
      return;
    }
    PackageInstaller installer = context.getPackageManager().getPackageInstaller();
    for (PackageInstaller.SessionInfo old : installer.getMySessions()) {
      try {
        installer.abandonSession(old.getSessionId());
      } catch (SecurityException | IllegalArgumentException ignored) {
        // Already gone.
      }
    }
    int sessionId = -1;
    try {
      PackageInstaller.SessionParams params =
          new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
      params.setAppPackageName(context.getPackageName());
      params.setSize(update.size);
      if (Build.VERSION.SDK_INT >= 31) {
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
      }
      sessionId = installer.createSession(params);
      try (PackageInstaller.Session session = installer.openSession(sessionId)) {
        try (InputStream in = new FileInputStream(apk);
            OutputStream out = session.openWrite("kunai.apk", 0, update.size)) {
          // Hash and size-check the exact bytes entering the install session (closes TOCTOU gap).
          update.copy(in, out, () -> true);
          session.fsync(out);
        }
        Intent callback = new Intent(context, UpdateReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, callback, flags);
        setState("installing", update.version, "", -1);
        session.commit(pending.getIntentSender());
      }
    } catch (IOException | SecurityException error) {
      if (sessionId >= 0) {
        try {
          installer.abandonSession(sessionId);
        } catch (SecurityException | IllegalArgumentException ignored) {
          // Already gone.
        }
      }
      Log.w(Engine.TAG, "Update install failed: " + error.getMessage());
      setState("failed", update.version, plainError(error, "Could not start the installer."), -1);
    }
  }

  void onInstallResult(Intent intent) {
    int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      Intent confirm =
          Build.VERSION.SDK_INT >= 33
              ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
              : intent.getParcelableExtra(Intent.EXTRA_INTENT);
      if (confirm == null) {
        setState("failed", availableVersion, "Could not open the Android installer.", -1);
        return;
      }
      boolean openNow;
      Activity activity;
      synchronized (this) {
        openNow = appOnScreen && !isPlaybackBlocking();
        activity = currentActivity;
        if (!openNow) pendingConfirm = confirm;
      }
      if (openNow) {
        launchConfirm(confirm, activity);
      } else {
        setState("ready", availableVersion, "Tap Install to finish updating.", -1);
      }
      return;
    }
    if (status == PackageInstaller.STATUS_SUCCESS) {
      synchronized (this) {
        readyApk = null;
        pendingConfirm = null;
        autoInstallPending = false;
      }
      cleanUpdatesDir();
      setState("up-to-date", "", "", -1);
      return;
    }
    if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
      synchronized (this) {
        autoInstallPending = false;
        if (readyApk != null && readyApk.isFile()) {
          setLocked("ready", availableVersion, "Update cancelled.", -1);
        } else {
          setLocked("failed", availableVersion, "Update cancelled.", -1);
        }
      }
      notifyChanged();
      return;
    }
    String reason = failureReason(status);
    boolean dropFile =
        status == PackageInstaller.STATUS_FAILURE_CONFLICT
            || status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE
            || status == PackageInstaller.STATUS_FAILURE_INVALID;
    synchronized (this) {
      autoInstallPending = false;
      pendingConfirm = null;
      if (dropFile && readyApk != null) {
        readyApk.delete();
        readyApk = null;
      }
    }
    setState("failed", availableVersion, reason, -1);
  }

  private static String failureReason(int status) {
    switch (status) {
      case PackageInstaller.STATUS_FAILURE_BLOCKED:
        return "Android blocked this update.";
      case PackageInstaller.STATUS_FAILURE_CONFLICT:
        return "This update conflicts with the installed app.";
      case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
        return "This update is not compatible with this phone.";
      case PackageInstaller.STATUS_FAILURE_INVALID:
        return "The update file is not valid.";
      case PackageInstaller.STATUS_FAILURE_STORAGE:
        return "Not enough storage space for this update.";
      default:
        return "The update could not be installed.";
    }
  }

  private void verifyArchive(File apk, UpdateFile update) throws IOException {
    PackageManager pm = context.getPackageManager();
    int flags = PackageManager.GET_SIGNING_CERTIFICATES;
    PackageInfo archive =
        Build.VERSION.SDK_INT >= 33
            ? pm.getPackageArchiveInfo(apk.getPath(), PackageManager.PackageInfoFlags.of(flags))
            : pm.getPackageArchiveInfo(apk.getPath(), flags);
    if (archive == null) {
      throw new IOException("The downloaded file is not a valid app package.");
    }
    PackageInfo own = ownPackageInfo();
    update.verify(
        own.packageName,
        own.getLongVersionCode(),
        signingKey(own),
        archive.packageName,
        archive.getLongVersionCode(),
        signingKey(archive));
  }

  private static String signingKey(PackageInfo info) throws IOException {
    SigningInfo signing = info.signingInfo;
    if (signing == null) throw new IOException("This update has no signing key.");
    if (signing.hasMultipleSigners()) {
      Signature[] certs = signing.getApkContentsSigners();
      if (certs == null || certs.length == 0)
        throw new IOException("This update has no signing key.");
      String[] digests = new String[certs.length];
      for (int i = 0; i < certs.length; i++) {
        digests[i] = UpdateFile.hex(UpdateFile.sha256().digest(certs[i].toByteArray()));
      }
      Arrays.sort(digests);
      return String.join(",", digests);
    }
    Signature[] history = signing.getSigningCertificateHistory();
    if (history == null || history.length == 0)
      throw new IOException("This update has no signing key.");
    return UpdateFile.hex(UpdateFile.sha256().digest(history[history.length - 1].toByteArray()));
  }

  private UpdateFile fetchManifest(String override, boolean allowLocal) throws IOException {
    String[] addresses =
        override != null
            ? new String[] {override}
            : new String[] {UpdateFile.PRIMARY_URL, UpdateFile.BACKUP_URL};
    IOException lastError = null;
    for (String address : addresses) {
      try {
        HttpURLConnection connection = openFollowingRedirects(address, allowLocal);
        try {
          int code = connection.getResponseCode();
          if (code == HttpURLConnection.HTTP_NOT_FOUND) return null;
          if (code < 200 || code >= 300) {
            throw new IOException("Could not check for updates (" + code + ").");
          }
          try (InputStream in = connection.getInputStream()) {
            String body = new String(readBounded(in, MAX_JSON_BYTES), StandardCharsets.UTF_8);
            return parseManifest(body, allowLocal);
          }
        } finally {
          connection.disconnect();
        }
      } catch (IOException error) {
        lastError = error;
      }
    }
    throw lastError != null ? lastError : new IOException("Could not check for updates.");
  }

  private static UpdateFile parseManifest(String body, boolean allowLocal) throws IOException {
    try {
      JSONObject json = new JSONObject(body);
      if (!json.has("version")
          || !json.has("versionCode")
          || !json.has("url")
          || !json.has("size")
          || !json.has("sha256")) {
        throw new IOException("The update details are not valid.");
      }
      long versionCode = json.getLong("versionCode");
      long size = json.getLong("size");
      return new UpdateFile(
          json.getString("version"),
          versionCode,
          json.getString("url"),
          size,
          json.getString("sha256"),
          json.optString("notes", ""),
          allowLocal);
    } catch (JSONException bad) {
      throw new IOException("The update details could not be read.", bad);
    }
  }

  private static HttpURLConnection openFollowingRedirects(String rawUrl, boolean allowLocal)
      throws IOException {
    String current = rawUrl;
    for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!UpdateFile.isAllowedRedirect(current, allowLocal)) {
        throw new IOException("The update address is not allowed.");
      }
      HttpURLConnection connection = (HttpURLConnection) new URL(current).openConnection();
      connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
      connection.setReadTimeout(READ_TIMEOUT_MS);
      connection.setInstanceFollowRedirects(false);
      connection.setRequestProperty("Accept", "*/*");
      int code = connection.getResponseCode();
      if (code == HttpURLConnection.HTTP_MOVED_PERM
          || code == HttpURLConnection.HTTP_MOVED_TEMP
          || code == HttpURLConnection.HTTP_SEE_OTHER
          || code == 307
          || code == 308) {
        String next = connection.getHeaderField("Location");
        connection.disconnect();
        if (next == null || next.isEmpty()) throw new IOException("The update redirect was empty.");
        current = new URL(new URL(current), next).toString();
        continue;
      }
      return connection;
    }
    throw new IOException("Too many update redirects.");
  }

  private static byte[] readBounded(InputStream in, int maxBytes) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buffer = new byte[4096];
    int total = 0;
    while (true) {
      int count = in.read(buffer);
      if (count < 0) break;
      total += count;
      if (total > maxBytes) throw new IOException("The update details are too large.");
      out.write(buffer, 0, count);
    }
    return out.toByteArray();
  }

  private File apkFileFor(long versionCode) {
    return new File(updatesDir, "update-" + versionCode + ".apk");
  }

  private void cleanUpdatesDir() {
    cleanUpdatesDir(-1);
  }

  private void cleanUpdatesDir(long keepVersionCode) {
    File[] files = updatesDir.listFiles();
    if (files == null) return;
    boolean wipeAll = keepVersionCode == -2;
    long installed = ownVersionCode();
    for (File file : files) {
      String name = file.getName();
      if (keepVersionCode > 0 && name.equals("update-" + keepVersionCode + ".apk")) continue;
      if (name.endsWith(".part") || name.endsWith(".apk")) {
        if (!wipeAll && keepVersionCode <= 0 && name.startsWith("update-") && name.endsWith(".apk")) {
          try {
            long code = Long.parseLong(name.substring(7, name.length() - 4));
            if (code > installed) continue;
          } catch (NumberFormatException ignored) {
            // Delete unknown apk files.
          }
        }
        file.delete();
      }
    }
  }

  private static String plainError(Exception error, String fallback) {
    String message = error.getMessage();
    if (message == null || message.trim().isEmpty()) return fallback;
    if (message.length() > 160) return fallback;
    return message;
  }

  private void setState(String nextState, String version, String nextDetail, int nextProgress) {
    synchronized (this) {
      setLocked(nextState, version, nextDetail, nextProgress);
    }
    notifyChanged();
  }

  private boolean setStateIfCurrent(
      int runId, String nextState, String version, String nextDetail, int nextProgress) {
    boolean updated = false;
    synchronized (this) {
      if (generation.get() == runId) {
        setLocked(nextState, version, nextDetail, nextProgress);
        updated = true;
      }
    }
    if (updated) notifyChanged();
    return updated;
  }

  private void setLocked(String nextState, String version, String nextDetail, int nextProgress) {
    state = nextState;
    availableVersion = version == null ? "" : version;
    detail = nextDetail == null ? "" : nextDetail;
    progress = nextProgress;
  }

  private void notifyChanged() {
    main.post(
        () -> {
          Runnable callback;
          synchronized (Updater.this) {
            callback = listener;
          }
          if (callback != null) callback.run();
        });
  }

  String snapshotJson() {
    String currentMode = mode();
    boolean needsPermission = !canInstall();
    String updatedTo = prefs.getString(KEY_UPDATED_TO, "");
    JSONObject out = new JSONObject();
    try {
      synchronized (this) {
        out.put("version", ownVersionName());
        out.put("mode", currentMode);
        out.put("state", state);
        out.put("needsPermission", needsPermission);
        if (!availableVersion.isEmpty()) out.put("availableVersion", availableVersion);
        if (!detail.isEmpty()) out.put("detail", detail);
        if (progress >= 0) out.put("progress", progress);
        if (!updatedTo.isEmpty()) out.put("updatedTo", updatedTo);
        String action = actionFor(currentMode, state, needsPermission);
        if (action != null) out.put("action", action);
      }
    } catch (JSONException impossible) {
      return "{}";
    }
    return out.toString();
  }

  private static String actionFor(String mode, String state, boolean needsPermission) {
    if ("checking".equals(state) || "downloading".equals(state) || "installing".equals(state)) {
      return null;
    }
    if ("needs-permission".equals(state)) return "allow";
    if ("ready".equals(state)) return needsPermission ? "allow" : "install";
    if ("available".equals(state) || "waiting-wifi".equals(state)) return "update";
    if ("failed".equals(state)) return "retry";
    if (MODE_AUTO.equals(mode) && needsPermission) return "allow";
    if (MODE_OFF.equals(mode)) return null;
    return "check";
  }
}
