package in.kitsunekode.kunai;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/** Keeps Kunai running with a progress notification while downloading for offline watching. */
public final class DownloadNoticeService extends Service {
  private static final String CHANNEL = "downloads";
  private static final int NOTICE_ID = 2;
  private static DownloadNoticeService running;

  static void update(
      Context context, boolean onScreen, String title, int progress, int activeCount) {
    if (activeCount <= 0) {
      stop(context);
      return;
    }
    String safeTitle = title == null || title.isEmpty() ? "Downloading…" : title;
    int safeProgress = Math.max(0, Math.min(100, progress));
    DownloadNoticeService current = running;
    if (current != null) {
      current.post(safeTitle, safeProgress, activeCount);
      return;
    }
    if (!onScreen) return;
    Intent intent = new Intent(context, DownloadNoticeService.class);
    intent.putExtra("title", safeTitle);
    intent.putExtra("progress", safeProgress);
    intent.putExtra("count", activeCount);
    try {
      context.startForegroundService(intent);
    } catch (RuntimeException notAllowed) {
      Log.w(Engine.TAG, "Could not start download notification: " + notAllowed.getMessage());
    }
  }

  static void stop(Context context) {
    DownloadNoticeService current = running;
    running = null;
    if (current != null) {
      current.stopForeground(STOP_FOREGROUND_REMOVE);
      current.stopSelf();
      return;
    }
    context.stopService(new Intent(context, DownloadNoticeService.class));
  }

  @Override
  public void onCreate() {
    super.onCreate();
    running = this;
    getSystemService(NotificationManager.class)
        .createNotificationChannel(
            new NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW));
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    String title = intent != null ? intent.getStringExtra("title") : "Downloading…";
    int progress = intent != null ? intent.getIntExtra("progress", 0) : 0;
    int count = intent != null ? intent.getIntExtra("count", 1) : 1;
    Notification notice = buildNotice(title, progress, count);
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTICE_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
      } else {
        startForeground(NOTICE_ID, notice);
      }
    } catch (SecurityException denied) {
      Log.w(Engine.TAG, "Could not show download notification: " + denied.getMessage());
    }
    return START_NOT_STICKY;
  }

  @Override
  public void onTimeout(int startId, int fgsType) {
    stopForeground(STOP_FOREGROUND_REMOVE);
    stopSelf(startId);
  }

  @Override
  public void onDestroy() {
    if (running == this) running = null;
    super.onDestroy();
  }

  private void post(String title, int progress, int count) {
    try {
      getSystemService(NotificationManager.class)
          .notify(NOTICE_ID, buildNotice(title, progress, count));
    } catch (SecurityException ignored) {
      // Notifications denied; keep downloading without crashing.
    }
  }

  private Notification buildNotice(String title, int progress, int count) {
    PendingIntent open =
        PendingIntent.getActivity(
            this,
            0,
            new Intent(this, MainActivity.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    String body = count > 1 ? progress + "% · " + count + " active" : progress + "%";
    return new Notification.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.mark)
        .setContentTitle(title)
        .setContentText(body)
        .setProgress(100, progress, progress <= 0)
        .setOngoing(true)
        .setContentIntent(open)
        .build();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
