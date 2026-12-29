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
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** The page and the daily job share one worker. Only Android can finish an install. */
final class Updater {
  private static final int JOB_ID = 4201;
  private static final String PERMISSION =
      "Allow Kunai to install updates so new versions arrive automatically.";
  private static Updater instance;

  static synchronized Updater get(Context context) {
    if (instance == null) instance = new Updater(context.getApplicationContext());
    return instance;
  }

  private final Context context;
  private final SharedPreferences prefs;
  private final UpdateSource source;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private final PackageInfo own;
  private final PackageInstaller installer;
  private Activity activity;
  private Runnable listener;
  private boolean visible;
  private boolean player;
  private boolean small;
  private int downloads;
  private boolean permissionOpened;
  private boolean explicit;
  private Intent confirmation;
  private UpdateFile deferred;
  private volatile int generation;
  private volatile String state = "idle";
  private String detail = "";
  private String action;
  private String version = "";

  private Updater(Context context) {
    this.context = context;
    prefs = context.getSharedPreferences("kunai_update", Context.MODE_PRIVATE);
    source = new UpdateSource(context);
    PackageManager pm = context.getPackageManager();
    installer = pm.getPackageInstaller();
    try {
      own = pm.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
    } catch (PackageManager.NameNotFoundException impossible) {
      throw new IllegalStateException(impossible);
    }
    long current = own.getLongVersionCode();
    if (current > prefs.getLong("last_version_code", current))
      prefs.edit().putString("updated_to", own.versionName).remove("session").apply();
    prefs.edit().putLong("last_version_code", current).apply();
    worker.execute(source::clear);
  }

  void attach(Activity from, Runnable onChange) {
    activity = from;
    listener = onChange;
    schedule();
  }

  synchronized void detach(Activity from) {
    if (activity == from) {
      activity = null;
      listener = null;
      visible = false;
      downloads = 0;
      setSmallWindow(false);
    }
  }

  synchronized void setOnScreen(boolean shown) {
    visible = shown;
    if (shown && confirmation != null && !blocked() && activity != null) {
      confirm();
      return;
    }
    if (shown && !permissionOpened && confirmation == null && deferred == null
        && !"installing".equals(state) && !"ready".equals(state)) run(false, null, null);
  }

  synchronized void onAppResume() {
    if (!permissionOpened) return;
    permissionOpened = false;
    if (canInstall()) run(explicit, deferred, null);
    else show("needs-permission", "Permission was not granted. Allow Kunai to install updates.", "allow");
  }

  synchronized boolean beginPlayback() {
    if ("installing".equals(state)) return false;
    player = true;
    if (deferred != null && "ready".equals(state)) resumeDeferred();
    return true;
  }

  synchronized void setPlayerOpen(boolean open) {
    player = open;
    if (!open || (deferred != null && "ready".equals(state))) resumeDeferred();
  }

  synchronized void setSmallWindow(boolean active) {
    small = active;
    if (!active || (deferred != null && "ready".equals(state))) resumeDeferred();
  }

  synchronized void setActiveDownloads(int count) {
    int next = Math.max(0, count);
    if (downloads == next) return;
    downloads = next;
    resumeDeferred();
  }

  private synchronized boolean playerBlocked() {
    return player || small;
  }

  private synchronized boolean blocked() {
    return playerBlocked() || (!explicit && downloads > 0);
  }

  private synchronized String holdReason() {
    return playerBlocked()
        ? "Ready. Close the player to finish updating."
        : "Ready. Updates when downloads finish.";
  }

  private void resumeDeferred() {
    if (confirmation != null) {
      if (visible && activity != null && !blocked()) confirm();
      else if ("ready".equals(state) && !explicit && downloads > 0 && !playerBlocked())
        show("ready", "Ready. Updates when downloads finish.", "install");
      else if ("ready".equals(state) && playerBlocked())
        show("ready", "Tap Install to finish updating.", "install");
      return;
    }
    if (deferred == null || !"ready".equals(state)) return;
    if (blocked()) show("ready", holdReason(), playerBlocked() ? null : "update");
    else run(explicit, deferred, null);
  }

  private boolean canInstall() {
    return context.getPackageManager().canRequestPackageInstalls();
  }

  private String mode() {
    return prefs.getString("mode", "auto");
  }

  private void schedule() {
    JobScheduler scheduler = context.getSystemService(JobScheduler.class);
    if (scheduler == null) return;
    if ("off".equals(mode())) scheduler.cancel(JOB_ID);
    else if (scheduler.getPendingJob(JOB_ID) == null) {
      scheduler.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(context, UpdateJob.class))
          .setPeriodic(24L * 60 * 60 * 1000)
          .setPersisted(true)
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
          .build());
    }
  }

  synchronized void setMode(String next) {
    if (!("auto".equals(next) || "ask".equals(next) || "off".equals(next))) return;
    if ("installing".equals(state)) return;
    prefs.edit().putString("mode", next).apply();
    schedule();
    generation++;
    if (confirmation != null) {
      int session = prefs.getInt("session", -1);
      prefs.edit().remove("session").apply();
      if (session >= 0) worker.execute(() -> abandon(session));
    }
    deferred = null;
    confirmation = null;
    explicit = false;
    version = "";
    worker.execute(source::clear);
    show("idle", "", null);
    run(false, null, null);
  }

  synchronized void performAction(String choice) {
    if (activity == null || !visible || !choice.equals(action) || "off".equals(mode())) return;
    if ("allow".equals(choice)) {
      try {
        permissionOpened = true;
        activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + context.getPackageName())));
      } catch (ActivityNotFoundException | SecurityException unavailable) {
        permissionOpened = false;
        show("failed", "Open Android Settings to allow Kunai to install updates.", "retry");
      }
    } else if ("install".equals(choice) && confirmation != null) {
      if (!playerBlocked()) confirm();
    } else {
      run("update".equals(choice), ("install".equals(choice) || "update".equals(choice)) ? deferred : null, null);
    }
  }

  synchronized int runJob(Runnable done) {
    if (confirmation != null || deferred != null) return -1;
    return run(false, null, done);
  }

  synchronized void stopJob(int id) {
    if (id != -1 && generation == id && ("checking".equals(state) || "downloading".equals(state))) {
      generation++;
      if (!version.isEmpty()) show("available", "", "update");
      else show("idle", "", "check");
    }
  }

  /** No network, download or package parsing on the page's thread. */
  private synchronized int run(boolean tapped, UpdateFile ready, Runnable done) {
    if ("off".equals(mode()) || "checking".equals(state) || "downloading".equals(state)
        || "installing".equals(state)) return -1;
    final int id = ++generation;
    explicit = tapped;
    deferred = null;
    show("checking", "", null);
    worker.execute(() -> {
      try {
        if (id == generation) check(id, tapped, ready);
      } catch (IOException | RuntimeException error) {
        boolean current;
        synchronized (Updater.this) {
          current = id == generation;
        }
        if (!current) return;
        source.clear();
        report(id, "failed", UpdateFile.reason(error), "retry");
      } finally {
        if (done != null) main.post(done);
      }
    });
    return id;
  }

  private void check(int id, boolean tapped, UpdateFile ready) throws IOException {
    if (source.offline()) {
      report(id, "offline", "", "check");
      return;
    }
    UpdateFile update = ready == null ? source.latest() : ready;
    synchronized (this) {
      if (id != generation) return;
      version = update == null ? "" : update.version;
      if (update == null || update.versionCode <= own.getLongVersionCode()) {
        version = "";
        source.clear();
        show("up-to-date", "", "auto".equals(mode()) && !canInstall() ? "allow" : "check");
        return;
      }
      if (ready == null && update.needsConsent(mode(), tapped, prefs.getLong("declined", -1))) {
        show("available", "", "update");
        return;
      }
      if (!canInstall()) {
        show("needs-permission", tapped ? "Allow Kunai to install this update." : PERMISSION, "allow");
        return;
      }
    }
    if (ready == null || !source.apk.isFile()) {
      if (!UpdateFile.mayDownload(mode(), tapped, source.metered())) {
        report(id, "waiting-wifi", "Waiting for an unmetered network.", "update");
        return;
      }
      report(id, "downloading", "", null);
      source.download(update, () -> generation == id, tapped);
    }
    if (id != generation) return;
    source.verify(update, own);
    if (defer(id, update)) return;
    install(id, update);
  }

  private synchronized boolean defer(int id, UpdateFile update) {
    if (id != generation) return true;
    if (!blocked()) return false;
    deferred = update;
    show("ready", holdReason(), playerBlocked() ? null : "update");
    return true;
  }

  private void abandon(int session) {
    try {
      installer.abandonSession(session);
    } catch (SecurityException | IllegalArgumentException gone) {
      // Android already removed the session.
    }
  }

  private void install(int id, UpdateFile update) throws IOException {
    for (PackageInstaller.SessionInfo old : installer.getMySessions()) abandon(old.getSessionId());
    PackageInstaller.SessionParams params =
        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
    params.setAppPackageName(own.packageName);
    params.setSize(update.size);
    if (Build.VERSION.SDK_INT >= 31)
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
    int sessionId = installer.createSession(params);
    boolean committed = false;
    try (PackageInstaller.Session session = installer.openSession(sessionId)) {
      try (InputStream in = new FileInputStream(source.apk);
          OutputStream out = session.openWrite("kunai.apk", 0, update.size)) {
        // Also verifies a download that waited on disk while the player was open.
        update.copy(in, out, () -> generation == id);
        session.fsync(out);
      }
      Intent callback = new Intent(context, UpdateReceiver.class);
      int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
      PendingIntent pending = PendingIntent.getBroadcast(context, sessionId, callback, flags);
      if (source.offline()) {
        report(id, "offline", "", "check");
        return;
      }
      synchronized (this) {
        // Playback may have started while copying. Block starts until Android answers.
        if (defer(id, update)) return;
        prefs.edit().putInt("session", sessionId).putLong("target", update.versionCode).apply();
        show("installing", "", null);
        session.commit(pending.getIntentSender());
        committed = true;
      }
    } finally {
      if (!committed) abandon(sessionId);
    }
    source.clear();
  }

  synchronized void onInstallResult(Intent intent) {
    int sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
    if (sessionId < 0 || sessionId != prefs.getInt("session", -1)) return;
    int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      confirmation = intent.getParcelableExtra(Intent.EXTRA_INTENT);
      if (confirmation == null) show("failed", "Could not open the Android installer.", "retry");
      else if (visible && activity != null && !blocked()) confirm();
      else if (!explicit && downloads > 0 && !playerBlocked())
        show("ready", "Ready. Updates when downloads finish.", "install");
      else show("ready", "Tap Install to finish updating.", "install");
      return;
    }
    if (status == PackageInstaller.STATUS_FAILURE_ABORTED)
      prefs.edit().putLong("declined", prefs.getLong("target", -1)).apply();
    prefs.edit().remove("session").apply();
    confirmation = null;
    if (status == PackageInstaller.STATUS_SUCCESS) show("up-to-date", "", "check");
    else show("failed", failureReason(status),
        status == PackageInstaller.STATUS_FAILURE_ABORTED ? "update" : "retry");
  }

  private void confirm() {
    try {
      activity.startActivity(confirmation);
      show("installing", "", null);
    } catch (ActivityNotFoundException | SecurityException unavailable) {
      show("failed", "Could not open the Android installer.", "retry");
    }
    confirmation = null;
  }

  private static String failureReason(int status) {
    switch (status) {
      case PackageInstaller.STATUS_FAILURE_ABORTED:
        return "Update cancelled.";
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

  private synchronized void report(int id, String next, String reason, String button) {
    if (id == generation) show(next, reason, button);
  }

  private synchronized void show(String next, String reason, String button) {
    state = next;
    detail = reason;
    action = button;
    main.post(() -> {
      if (listener != null) listener.run();
    });
  }

  void dismissUpdated() {
    prefs.edit().remove("updated_to").apply();
  }

  synchronized String snapshotJson() {
    try {
      return new JSONObject()
          .put("version", own.versionName)
          .put("mode", mode())
          .put("state", state)
          .put("needsPermission", "allow".equals(action))
          .put("availableVersion", version)
          .put("detail", detail)
          .put("action", action)
          .put("updatedTo", prefs.getString("updated_to", ""))
          .toString();
    } catch (JSONException impossible) {
      return "{}";
    }
  }
}
