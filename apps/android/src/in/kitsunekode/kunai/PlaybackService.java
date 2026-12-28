package in.kitsunekode.kunai;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * The player's controls outside the app: lock screen, notification shade, headset buttons and
 * watches. It also keeps Android from stopping Kunai while something plays.
 */
public final class PlaybackService extends Service {
  /** Runs a line of the page's own player. */
  interface Remote {
    void run(String script);
  }

  static Remote remote;
  private static Playing next;
  private static PlaybackService running;

  private static final String CHANNEL = "playing";
  private static final int NOTICE = 1;

  private final Handler main = new Handler(Looper.getMainLooper());
  private MediaSession session;
  private String posterOf = "";
  private Bitmap poster;

  static void show(MainActivity from, Playing playing) {
    next = playing;
    if (running != null) running.update(playing);
    // Android only lets an app on screen start this.
    else if (!playing.paused && from.isOnScreen())
      from.startForegroundService(new Intent(from, PlaybackService.class));
  }

  static boolean isActive() {
    return running != null;
  }

  static void end() {
    next = null;
    if (running != null) running.stopSelf();
  }

  @Override
  public void onCreate() {
    running = this;
    getSystemService(NotificationManager.class)
        .createNotificationChannel(
            new NotificationChannel(
                CHANNEL, getString(R.string.now_playing), NotificationManager.IMPORTANCE_LOW));
    session = new MediaSession(this, "Kunai");
    session.setCallback(
        new MediaSession.Callback() {
          @Override
          public void onPlay() {
            run("video.play()");
          }

          @Override
          public void onPause() {
            run("video.pause()");
          }

          @Override
          public void onStop() {
            run("video.pause()");
          }

          @Override
          public void onSeekTo(long position) {
            run("video.currentTime = " + position / 1000.0);
          }

          @Override
          public void onRewind() {
            run("video.currentTime -= 10");
          }

          @Override
          public void onFastForward() {
            run("video.currentTime += 10");
          }

          @Override
          public void onSkipToPrevious() {
            run("document.dispatchEvent(new Event('kunai:previous'))");
          }

          @Override
          public void onSkipToNext() {
            run("document.dispatchEvent(new Event('kunai:next'))");
          }
        });
    session.setActive(true);
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    String action = intent == null ? null : intent.getAction();
    if (action != null) {
      if (action.equals("play")) run("video.play()");
      else if (action.equals("pause")) run("video.pause()");
      else if (action.equals("back")) run("video.currentTime -= 10");
      else if (action.equals("forward")) run("video.currentTime += 10");
      return START_NOT_STICKY;
    }
    Notification notice = notice(next);
    if (Build.VERSION.SDK_INT >= 29)
      startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
    else startForeground(NOTICE, notice);
    if (next == null) stopSelf();
    else update(next);
    return START_NOT_STICKY;
  }

  private static void run(String script) {
    if (remote != null) remote.run(script);
  }

  private void update(Playing playing) {
    if (!playing.poster.equals(posterOf)) fetchPoster(playing.poster);
    MediaMetadata.Builder about =
        new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, playing.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, playing.detail)
            .putLong(
                MediaMetadata.METADATA_KEY_DURATION, playing.duration > 0 ? playing.duration : -1);
    if (poster != null) about.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, poster);
    session.setMetadata(about.build());
    session.setPlaybackState(
        new PlaybackState.Builder()
            .setActions(
                PlaybackState.ACTION_PLAY
                    | PlaybackState.ACTION_PAUSE
                    | PlaybackState.ACTION_PLAY_PAUSE
                    | PlaybackState.ACTION_STOP
                    | PlaybackState.ACTION_SEEK_TO
                    | PlaybackState.ACTION_REWIND
                    | PlaybackState.ACTION_FAST_FORWARD
                    | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                    | PlaybackState.ACTION_SKIP_TO_NEXT)
            .setState(
                playing.paused ? PlaybackState.STATE_PAUSED : PlaybackState.STATE_PLAYING,
                playing.position,
                playing.paused ? 0f : 1f)
            .build());
    getSystemService(NotificationManager.class).notify(NOTICE, notice(playing));
  }

  private Notification notice(Playing playing) {
    boolean paused = playing != null && playing.paused;
    return new Notification.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.mark)
        .setContentTitle(playing == null ? getString(R.string.app_name) : playing.title)
        .setContentText(playing == null ? "" : playing.detail)
        .setLargeIcon(poster)
        .setColor(getColor(R.color.sakura))
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOnlyAlertOnce(true)
        .setOngoing(!paused)
        .setContentIntent(
            PendingIntent.getActivity(
                this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
        .addAction(button("back", R.drawable.back, R.string.back_10))
        .addAction(
            paused
                ? button("play", R.drawable.play, R.string.play)
                : button("pause", R.drawable.pause, R.string.pause))
        .addAction(button("forward", R.drawable.forward, R.string.forward_10))
        .setStyle(
            new Notification.MediaStyle()
                .setMediaSession(session.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2))
        .build();
  }

  private Notification.Action button(String action, int icon, int label) {
    Intent press = new Intent(this, PlaybackService.class).setAction(action);
    return new Notification.Action.Builder(
            Icon.createWithResource(this, icon),
            getString(label),
            PendingIntent.getService(this, 0, press, PendingIntent.FLAG_IMMUTABLE))
        .build();
  }

  private void fetchPoster(String address) {
    posterOf = address;
    poster = null;
    if (!address.startsWith("https://")) return;
    new Thread(
            () -> {
              Bitmap found = null;
              try {
                HttpURLConnection connection =
                    (HttpURLConnection) new URL(address).openConnection();
                connection.setConnectTimeout(8_000);
                connection.setReadTimeout(8_000);
                try (InputStream body = connection.getInputStream()) {
                  found = BitmapFactory.decodeStream(body);
                } finally {
                  connection.disconnect();
                }
              } catch (IOException noPoster) {
                // The controls work without a picture.
              }
              Bitmap picture = found;
              main.post(
                  () -> {
                    if (picture == null || !address.equals(posterOf) || next == null) return;
                    poster = picture;
                    if (running == this) update(next);
                  });
            },
            "poster")
        .start();
  }

  @Override
  public void onTaskRemoved(Intent root) {
    stopSelf();
  }

  @Override
  public void onDestroy() {
    running = null;
    session.release();
    stopForeground(STOP_FOREGROUND_REMOVE);
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
