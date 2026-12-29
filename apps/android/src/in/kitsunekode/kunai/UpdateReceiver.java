package in.kitsunekode.kunai;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Receives the answer from Android's {@link android.content.pm.PackageInstaller}. */
public final class UpdateReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    Updater.get(context).onInstallResult(intent);
  }
}
