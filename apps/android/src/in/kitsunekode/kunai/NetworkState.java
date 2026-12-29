package in.kitsunekode.kunai;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Tracks whether the default network is metered on the Android side so downloads pause and resume
 * even when the WebView is asleep.
 */
final class NetworkState {
  private final ConnectivityManager manager;
  private final File stateFile;
  private ConnectivityManager.NetworkCallback callback;

  NetworkState(Context context) {
    this.manager = context.getSystemService(ConnectivityManager.class);
    this.stateFile = new File(context.getFilesDir(), "network-metered");
  }

  File file() {
    return stateFile;
  }

  void start() {
    if (manager == null || callback != null) return;
    write(manager.isActiveNetworkMetered());
    callback =
        new ConnectivityManager.NetworkCallback() {
          @Override
          public void onAvailable(Network network) {
            write(manager.isActiveNetworkMetered());
          }

          @Override
          public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
            boolean unmetered =
                capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
            write(!unmetered);
          }

          @Override
          public void onLost(Network network) {
            write(manager.isActiveNetworkMetered());
          }
        };
    manager.registerDefaultNetworkCallback(callback);
  }

  void stop() {
    if (manager == null || callback == null) return;
    try {
      manager.unregisterNetworkCallback(callback);
    } catch (IllegalArgumentException ignored) {
      // Already unregistered.
    }
    callback = null;
  }

  private void write(boolean metered) {
    File temp = new File(stateFile.getPath() + ".tmp");
    byte[] content = (metered ? "1" : "0").getBytes(StandardCharsets.UTF_8);
    try (FileOutputStream out = new FileOutputStream(temp)) {
      out.write(content);
      out.flush();
    } catch (IOException ignored) {
      return;
    }
    if (!temp.renameTo(stateFile)) {
      // Fall back to keeping the previous value on filesystem error.
      //noinspection ResultOfMethodCallIgnored
      temp.delete();
    }
  }
}
