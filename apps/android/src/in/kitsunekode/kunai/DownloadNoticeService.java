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

/** Keeps Kunai running with a progress notification while downloading for offline watching. */
public final class DownloadNoticeService extends Service {
  private static final String CHANNEL = "downloads";
  private static final int NOTICE_ID = 2;

  static void update(Context context, String title, int progress, int activeCount) {
    if (activeCount <= 0) {
      context.stopService(new Intent(context, DownloadNoticeService.class));
      return;
    }
    Intent intent = new Intent(context, DownloadNoticeService.class);
    intent.putExtra("title", title == null ? "Downloading…" : title);
    intent.putExtra("progress", Math.max(0, Math.min(100, progress)));
    intent.putExtra("count", activeCount);
    context.startForegroundService(intent);
  }

  static void stop(Context context) {
    context.stopService(new Intent(context, DownloadNoticeService.class));
  }

  @Override
  public void onCreate() {
    super.onCreate();
    getSystemService(NotificationManager.class)
        .createNotificationChannel(
            new NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW));
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    String title = intent != null ? intent.getStringExtra("title") : "Downloading…";
    int progress = intent != null ? intent.getIntExtra("progress", 0) : 0;
    int count = intent != null ? intent.getIntExtra("count", 1) : 1;
    PendingIntent open =
        PendingIntent.getActivity(
            this,
            0,
            new Intent(this, MainActivity.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    String body = count > 1 ? progress + "% · " + count + " active" : progress + "%";
    Notification notice =
        new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.mark)
            .setContentTitle(title)
            .setContentText(body)
            .setProgress(100, progress, progress <= 0)
            .setOngoing(true)
            .setContentIntent(open)
            .build();
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTICE_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
    } else {
      startForeground(NOTICE_ID, notice);
    }
    return START_NOT_STICKY;
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
