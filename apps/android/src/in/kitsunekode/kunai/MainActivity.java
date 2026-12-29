package in.kitsunekode.kunai;

import android.Manifest;
import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.util.Rational;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import org.json.JSONException;
import org.json.JSONObject;

/** Kunai's phone page, full screen, with Kunai running behind it on this phone. */
public final class MainActivity extends Activity implements Engine.Listener {
  /** The first Chromium that can lay the page out. */
  private static final int OLDEST_WEB_VIEW = 88;
  private static final int REQUEST_PICK_FILE = 1001;
  private static final int REQUEST_SAVE_FILE = 1002;
  private static final int REQUEST_NOTIFICATIONS = 1003;
  private static final String PREFS_DOWNLOAD_NOTICE = "kunai_download_notice";
  private static final String KEY_ASKED_NOTIFICATIONS = "asked_notifications";

  private Engine engine;
  private int lastDownloadActive;
  private String lastDownloadTitle = "Downloading…";
  private int lastDownloadProgress;
  private ValueCallback<Uri[]> pendingFileChoice;
  private String pendingSaveContent;
  private Updater updater;
  private FrameLayout root;
  private WebView web;
  private WebMessagePort updatePort;
  private LinearLayout note;
  private View fullScreen;
  private WebChromeClient.CustomViewCallback fullScreenDone;
  private Uri home;
  /** Where the page goes once Kunai answers: "/" or a search from another app. */
  private String place = "/";
  private boolean focusSearch;
  private boolean onScreen;
  private boolean playing;

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    root = new FrameLayout(this);
    root.setBackgroundColor(getColor(R.color.ground));
    setContentView(root);
    if (Build.VERSION.SDK_INT >= 30) {
      getWindow().setDecorFitsSystemWindows(false);
      root.setOnApplyWindowInsetsListener(
          (view, insets) -> {
            Insets edges =
                insets.getInsets(
                    WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
            if (fullScreen == null && !isInPictureInPictureMode())
              view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            else view.setPadding(0, 0, 0, 0);
            return WindowInsets.CONSUMED;
          });
    }
    web = createPage();
    root.addView(web);
    if (Build.VERSION.SDK_INT >= 33)
      getOnBackInvokedDispatcher()
          .registerOnBackInvokedCallback(
              OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
    PlaybackService.remote = script -> runOnUiThread(() -> runOnPlayer(script));
    read(getIntent());
    updater = Updater.get(this);
    updater.attach(this, this::notifyUpdate);
    say(getString(R.string.starting), "", null);
    engine = new Engine(this, this);
    engine.start();
  }

  private WebView createPage() {
    if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0)
      WebView.setWebContentsDebuggingEnabled(true);
    WebView page = new WebView(this);
    page.setBackgroundColor(getColor(R.color.ground));
    page.setOverScrollMode(View.OVER_SCROLL_NEVER);
    page.setVisibility(View.INVISIBLE);
    WebSettings settings = page.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    // The next episode starts by itself, with no tap to allow it.
    settings.setMediaPlaybackRequiresUserGesture(false);
    page.addJavascriptInterface(new Bridge(), "KunaiApp");
    page.setWebViewClient(
        new WebViewClient() {
          @Override
          public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri to = request.getUrl();
            // The bridge below is for Kunai's own page only, so nothing else opens here.
            if (home != null && home.getAuthority().equals(to.getAuthority())) return false;
            try {
              startActivity(new Intent(Intent.ACTION_VIEW, to));
            } catch (ActivityNotFoundException noBrowser) {
              Log.w(Engine.TAG, "Nothing on this phone opens the link");
            }
            return true;
          }

          @Override
          public void onPageStarted(WebView view, String url, Bitmap icon) {
            closeUpdatePort();
            keepAwake(false);
            PlaybackService.end();
            updater.setPlayerOpen(false);
          }

          @Override
          public void onPageFinished(WebView view, String url) {
            if (home == null) return;
            connectUpdates(view);
            view.setVisibility(View.VISIBLE);
            LinearLayout covering = note;
            // The words stay until the page has something to show, not an empty screen.
            view.postVisualStateCallback(
                0,
                new WebView.VisualStateCallback() {
                  @Override
                  public void onComplete(long request) {
                    covering.setVisibility(View.GONE);
                  }
                });
            Log.i(Engine.TAG, "The page is open");
          }
        });
    page.setWebChromeClient(
        new WebChromeClient() {
          @Override
          public void onShowCustomView(View view, CustomViewCallback done) {
            showFullScreen(view, done);
          }

          /** Nothing, so the page's own black shows until the film does, not Android's grey sign. */
          @Override
          public Bitmap getDefaultVideoPoster() {
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
          }

          @Override
          public void onHideCustomView() {
            leaveFullScreen();
          }

          @Override
          public boolean onShowFileChooser(
              WebView webView,
              ValueCallback<Uri[]> filePathCallback,
              FileChooserParams fileChooserParams) {
            if (pendingFileChoice != null) pendingFileChoice.onReceiveValue(null);
            pendingFileChoice = filePathCallback;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(
                Intent.EXTRA_MIME_TYPES, new String[] {"application/json", "text/plain"});
            try {
              startActivityForResult(intent, REQUEST_PICK_FILE);
              return true;
            } catch (ActivityNotFoundException none) {
              pendingFileChoice = null;
              return false;
            }
          }
        });
    return page;
  }

  private void closeUpdatePort() {
    if (updatePort != null) updatePort.close();
    updatePort = null;
  }

  /** The normal JS bridge is visible to embedded players. Give only our top page the controls. */
  private void connectUpdates(WebView page) {
    if (updatePort != null) return;
    WebMessagePort[] pair = page.createWebMessageChannel();
    updatePort = pair[0];
    updatePort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
      @Override
      public void onMessage(WebMessagePort port, WebMessage message) {
        String command = message.getData();
        if (port != updatePort || command == null) return;
        if (command.startsWith("mode:")) updater.setMode(command.substring(5));
        else if ("seen".equals(command)) updater.dismissUpdated();
        else updater.performAction(command);
      }
    });
    page.postWebMessage(new WebMessage("kunai-updates", new WebMessagePort[] {pair[1]}),
        Uri.parse("http://" + home.getAuthority()));
  }

  /** The calls the page makes. They arrive on another thread. */
  private final class Bridge {
    @JavascriptInterface
    public void playing(String json) {
      runOnUiThread(
          () -> {
            try {
              show(new Playing(json));
            } catch (JSONException broken) {
              Log.w(Engine.TAG, "The page said something this app cannot read");
            }
          });
    }

    @JavascriptInterface
    public void closed() {
      runOnUiThread(
          () -> {
            keepAwake(false);
            PlaybackService.end();
            web.evaluateJavascript("document.getElementById('player')?.hidden", hidden -> {
              if ("true".equals(hidden)) updater.setPlayerOpen(false);
            });
          });
    }

    @JavascriptInterface
    public String updateState() {
      return updater.snapshotJson();
    }

    @JavascriptInterface
    public boolean beginPlayback() {
      return updater.beginPlayback();
    }

    @JavascriptInterface
    public void saveFile(String filename, String mimeType, String content) {
      runOnUiThread(
          () -> {
            pendingSaveContent = content;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mimeType == null || mimeType.isEmpty() ? "application/json" : mimeType);
            intent.putExtra(Intent.EXTRA_TITLE, filename == null ? "kunai-library.json" : filename);
            try {
              startActivityForResult(intent, REQUEST_SAVE_FILE);
            } catch (ActivityNotFoundException none) {
              pendingSaveContent = null;
              notifySaveFile("failed");
            }
          });
    }

    @JavascriptInterface
    public void openUrl(String url) {
      if (url == null || !url.startsWith("https://")) return;
      runOnUiThread(
          () -> {
            try {
              startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (ActivityNotFoundException noBrowser) {
              Log.w(Engine.TAG, "Nothing on this phone opens the link");
            }
          });
    }

    @JavascriptInterface
    public boolean supportsDownloads() {
      return true;
    }

    @JavascriptInterface
    public boolean isMetered() {
      ConnectivityManager cm = getSystemService(ConnectivityManager.class);
      return cm != null && cm.isActiveNetworkMetered();
    }

    @JavascriptInterface
    public void downloading(String json) {
      runOnUiThread(() -> onDownloadNotice(json));
    }

    @JavascriptInterface
    public void ready() {
      runOnUiThread(
          () -> {
            if (!focusSearch) return;
            focusSearch = false;
            web.requestFocus();
            web.evaluateJavascript("document.querySelector('input[type=search]')?.focus()", null);
          });
    }
  }

  private void show(Playing now) {
    updater.setPlayerOpen(true);
    keepAwake(!now.paused);
    PlaybackService.show(this, now);
    if (now.width > 0 && now.height > 0) setPictureInPictureParams(smallWindow(now));
  }

  private void keepAwake(boolean awake) {
    playing = awake;
    root.setKeepScreenOn(awake);
    if (!awake && Build.VERSION.SDK_INT >= 31)
      setPictureInPictureParams(
          new PictureInPictureParams.Builder().setAutoEnterEnabled(false).build());
  }

  private PictureInPictureParams smallWindow(Playing now) {
    // Android refuses shapes wider than 2.39:1 or taller than 1:2.39.
    double shape = Math.max(0.42, Math.min(2.38, (double) now.width / now.height));
    PictureInPictureParams.Builder window =
        new PictureInPictureParams.Builder()
            .setAspectRatio(new Rational((int) Math.round(shape * 1000), 1000));
    if (Build.VERSION.SDK_INT >= 31) window.setAutoEnterEnabled(playing);
    return window.build();
  }

  @Override
  protected void onUserLeaveHint() {
    // From Android 12 the system does this by itself, with a smoother change.
    if (playing && Build.VERSION.SDK_INT < 31)
      enterPictureInPictureMode(new PictureInPictureParams.Builder().build());
  }

  @Override
  public void onPictureInPictureModeChanged(boolean small, Configuration configuration) {
    updater.setSmallWindow(small);
    root.requestApplyInsets();
    web.evaluateJavascript(
        "document.documentElement.classList.toggle('small-window', " + small + ")", null);
  }

  private void showFullScreen(View view, WebChromeClient.CustomViewCallback done) {
    if (fullScreen != null) leaveFullScreen();
    fullScreen = view;
    fullScreenDone = done;
    root.addView(view, new FrameLayout.LayoutParams(-1, -1));
    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
    showBars(false);
  }

  private void leaveFullScreen() {
    if (fullScreen == null) return;
    root.removeView(fullScreen);
    fullScreen = null;
    fullScreenDone.onCustomViewHidden();
    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    showBars(true);
  }

  private void showBars(boolean shown) {
    if (Build.VERSION.SDK_INT >= 30) {
      WindowInsetsController bars = getWindow().getInsetsController();
      if (bars == null) return;
      bars.setSystemBarsBehavior(
          WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
      if (shown) bars.show(WindowInsets.Type.systemBars());
      else bars.hide(WindowInsets.Type.systemBars());
      root.requestApplyInsets();
    } else {
      root.setSystemUiVisibility(
          shown
              ? View.SYSTEM_UI_FLAG_VISIBLE
              : View.SYSTEM_UI_FLAG_FULLSCREEN
                  | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                  | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
  }

  @Override
  public void onBackPressed() {
    goBack();
  }

  private void goBack() {
    if (fullScreen != null) leaveFullScreen();
    else if (web.canGoBack()) web.goBack();
    else moveTaskToBack(true);
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    if (read(intent) && home != null) open("");
  }

  /** True when the intent asks for a place in the app. */
  private boolean read(Intent intent) {
    String action = String.valueOf(intent.getAction());
    if (action.equals(Intent.ACTION_PROCESS_TEXT)) {
      CharSequence words = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
      if (words == null || words.toString().trim().isEmpty()) return false;
      place = "/?q=" + Uri.encode(words.toString().trim());
      return true;
    }
    focusSearch = action.equals("in.kitsunekode.kunai.SEARCH");
    if (focusSearch) place = "/?page=search";
    return focusSearch;
  }

  @Override
  public void onReady(String link) {
    if (webViewIsOld()) {
      say(getString(R.string.old_web_view), getString(R.string.update_web_view), null);
      return;
    }
    home = Uri.parse(link);
    open("#" + home.getFragment());
  }

  /**
   * The secret goes along once. After that it would make a repeated address a jump inside the page
   * instead of a new load.
   */
  private void open(String secret) {
    web.loadUrl("http://" + home.getAuthority() + place + secret);
    place = "/";
  }

  /** The page is drawn by a part of Android that the Play Store updates on its own. */
  private static boolean webViewIsOld() {
    PackageInfo drawer = WebView.getCurrentWebViewPackage();
    if (drawer == null || drawer.versionName == null) return true;
    try {
      return Integer.parseInt(drawer.versionName.split("\\.")[0]) < OLDEST_WEB_VIEW;
    } catch (NumberFormatException unknown) {
      return false;
    }
  }

  @Override
  public void onStopped(String trouble) {
    home = null;
    keepAwake(false);
    PlaybackService.end();
    updater.setActiveDownloads(0);
    updater.setPlayerOpen(false);
    web.setVisibility(View.INVISIBLE);
    say(getString(R.string.stopped), trouble, getString(R.string.start_again));
  }

  /** Words over the empty page, for the moments it cannot speak for itself. */
  private void say(String words, String detail, String button) {
    if (note != null) root.removeView(note);
    int edge = Math.round(24 * getResources().getDisplayMetrics().density);
    note = new LinearLayout(this);
    note.setOrientation(LinearLayout.VERTICAL);
    note.setGravity(Gravity.CENTER);
    note.setPadding(edge, edge, edge, edge);
    note.setBackgroundColor(getColor(R.color.ground));
    note.addView(text(words, 18, R.color.ink));
    if (!detail.isEmpty()) note.addView(text(detail, 13, R.color.dim));
    if (button != null) {
      Button again = new Button(this);
      again.setText(button);
      again.setAllCaps(false);
      again.setTextColor(getColor(R.color.ground));
      again.setBackgroundTintList(getColorStateList(R.color.sakura));
      again.setOnClickListener(
          pressed -> {
            say(getString(R.string.starting), "", null);
            engine.start();
          });
      note.addView(again, new LinearLayout.LayoutParams(-2, -2));
    }
    root.addView(note, new FrameLayout.LayoutParams(-1, -1));
  }

  private TextView text(String words, int size, int color) {
    TextView view = new TextView(this);
    view.setText(words);
    view.setTextSize(size);
    view.setTextColor(getColor(color));
    view.setGravity(Gravity.CENTER);
    view.setPadding(0, 0, 0, size);
    return view;
  }

  private void runOnPlayer(String script) {
    web.evaluateJavascript(
        "{ const video = document.getElementById('video'); " + script + " }", null);
  }

  private void notifyUpdate() {
    if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('kunaiupdate'))", null);
  }

  private void notifySaveFile(String status) {
    if (web != null)
      web.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('kunaisavefile',{detail:'" + status + "'}))",
          null);
  }

  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);
    if (requestCode == REQUEST_PICK_FILE) {
      ValueCallback<Uri[]> callback = pendingFileChoice;
      pendingFileChoice = null;
      if (callback == null) return;
      Uri picked = resultCode == RESULT_OK && data != null ? data.getData() : null;
      callback.onReceiveValue(picked != null ? new Uri[] {picked} : null);
      return;
    }
    if (requestCode == REQUEST_SAVE_FILE) {
      String content = pendingSaveContent;
      pendingSaveContent = null;
      if (resultCode != RESULT_OK || data == null || data.getData() == null || content == null)
        return;
      try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
        if (out == null) {
          notifySaveFile("failed");
          return;
        }
        out.write(content.getBytes(StandardCharsets.UTF_8));
        notifySaveFile("saved");
      } catch (Exception failed) {
        notifySaveFile("failed");
      }
    }
  }

  boolean isOnScreen() {
    return onScreen;
  }

  @Override
  protected void onStart() {
    super.onStart();
    onScreen = true;
    updater.setOnScreen(true);
    // Android may have ended Kunai while the app was away.
    if (!engine.isRunning() && home != null) {
      home = null;
      engine.start();
    }
  }

  @Override
  protected void onResume() {
    super.onResume();
    updater.onAppResume();
  }

  @Override
  protected void onStop() {
    super.onStop();
    onScreen = false;
    updater.setOnScreen(false);
  }

  private void maybeAskNotificationPermission() {
    if (Build.VERSION.SDK_INT < 33 || !onScreen) return;
    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
        == PackageManager.PERMISSION_GRANTED) return;
    SharedPreferences prefs = getSharedPreferences(PREFS_DOWNLOAD_NOTICE, MODE_PRIVATE);
    if (prefs.getBoolean(KEY_ASKED_NOTIFICATIONS, false)) return;
    prefs.edit().putBoolean(KEY_ASKED_NOTIFICATIONS, true).apply();
    try {
      requestPermissions(
          new String[] {Manifest.permission.POST_NOTIFICATIONS}, REQUEST_NOTIFICATIONS);
    } catch (RuntimeException unavailable) {
      Log.w(Engine.TAG, "Notification prompt unavailable: " + unavailable.getMessage());
    }
  }

  @Override
  public void onRequestPermissionsResult(
      int requestCode, String[] permissions, int[] grantResults) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode != REQUEST_NOTIFICATIONS) return;
    boolean granted =
        grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
    if (granted && lastDownloadActive > 0) {
      DownloadNoticeService.update(
          this, true, lastDownloadTitle, lastDownloadProgress, lastDownloadActive);
    }
  }

  @Override
  public void onDownloadNotice(String json) {
    try {
      JSONObject data = new JSONObject(json);
      int active = data.optInt("active", 0);
      if (active <= 0) {
        lastDownloadActive = 0;
        updater.setActiveDownloads(0);
        DownloadNoticeService.stop(this);
      } else {
        lastDownloadActive = active;
        lastDownloadTitle = data.optString("title", "Downloading…");
        lastDownloadProgress = data.optInt("progress", 0);
        updater.setActiveDownloads(active);
        maybeAskNotificationPermission();
        DownloadNoticeService.update(
            this, onScreen, lastDownloadTitle, lastDownloadProgress, lastDownloadActive);
      }
    } catch (JSONException ignored) {
      lastDownloadActive = 0;
      updater.setActiveDownloads(0);
      DownloadNoticeService.stop(this);
    }
  }

  @Override
  protected void onDestroy() {
    PlaybackService.remote = null;
    PlaybackService.end();
    DownloadNoticeService.stop(this);
    updater.setPlayerOpen(false);
    updater.detach(this);
    engine.stop();
    root.removeAllViews();
    closeUpdatePort();
    web.destroy();
    super.onDestroy();
  }
}
