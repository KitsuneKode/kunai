package in.kitsunekode.kunai;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.ConnectivityManager;
import android.os.SystemClock;
import android.util.JsonReader;
import android.util.JsonToken;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.function.BooleanSupplier;
import org.json.JSONException;
import org.json.JSONObject;

/** The worker's only files are a private download and the finished APK. */
final class UpdateSource {
  private final Context context;
  final File apk;
  private final File part;

  UpdateSource(Context context) {
    this.context = context;
    apk = new File(context.getCacheDir(), "update.apk");
    part = new File(context.getCacheDir(), "update.part");
  }

  void clear() {
    part.delete();
    apk.delete();
  }

  boolean offline() {
    File file = new File(context.getFilesDir(), Paths.CONFIG);
    if (!file.exists()) return false;
    try (InputStream in = new FileInputStream(file)) {
      return new JSONObject(read(in, 1024 * 1024)).optBoolean("offlineMode");
    } catch (IOException | JSONException unreadable) {
      return true;
    }
  }

  boolean metered() {
    ConnectivityManager network = context.getSystemService(ConnectivityManager.class);
    return network == null || network.isActiveNetworkMetered();
  }

  UpdateFile latest() throws IOException {
    part.delete();
    File test = new File(context.getFilesDir(), "debug-update-url.txt");
    if ((context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 && test.isFile()) {
      try (InputStream in = new FileInputStream(test)) {
        return manifest(read(in, 512).trim(), true);
      }
    }
    try {
      return manifest(UpdateFile.PRIMARY_URL, false);
    } catch (IOException unavailable) {
      return manifest(UpdateFile.BACKUP_URL, false);
    }
  }

  private static UpdateFile manifest(String address, boolean local) throws IOException {
    HttpURLConnection connection = open(address, local);
    try {
      if (connection.getResponseCode() == 404) return null;
      if (connection.getResponseCode() != 200) throw new UpdateFile.Problem("Could not check for updates.");
      try (InputStream in = connection.getInputStream()) {
        return parse(read(in, 16384), local);
      }
    } finally {
      connection.disconnect();
    }
  }

  /** Read a flat file. Reject nested objects and arrays before a broken file can exhaust the stack. */
  private static UpdateFile parse(String raw, boolean local) throws IOException {
    JSONObject fields = new JSONObject();
    try (JsonReader reader = new JsonReader(new StringReader(raw))) {
      reader.beginObject();
      while (reader.hasNext()) {
        String name = reader.nextName();
        if (fields.has(name)) throw new JSONException("duplicate field");
        boolean number = name.equals("versionCode") || name.equals("size");
        if (reader.peek() != (number ? JsonToken.NUMBER : JsonToken.STRING))
          throw new JSONException("wrong type");
        if (number) fields.put(name, reader.nextLong());
        else fields.put(name, reader.nextString());
      }
      reader.endObject();
      if (reader.peek() != JsonToken.END_DOCUMENT) throw new JSONException("extra data");
      return new UpdateFile(fields.getString("version"), fields.getLong("versionCode"),
          fields.getString("url"), fields.getLong("size"), fields.getString("sha256"), local);
    } catch (UpdateFile.Problem problem) {
      throw problem;
    } catch (JSONException | IOException | IllegalStateException | NumberFormatException invalid) {
      throw new UpdateFile.Problem("The update details could not be read.");
    }
  }

  private static String read(InputStream in, int limit) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] bytes = new byte[4096];
    int count;
    while ((count = in.read(bytes)) != -1) {
      if (out.size() + count > limit) throw new UpdateFile.Problem("The update details are too large.");
      out.write(bytes, 0, count);
    }
    return out.toString("UTF-8");
  }

  private static HttpURLConnection open(String address, boolean local) throws IOException {
    for (int hop = 0; hop <= 5; hop++) {
      if (!UpdateFile.isAllowedRedirect(address, local))
        throw new UpdateFile.Problem("The update address is not allowed.");
      HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
      connection.setConnectTimeout(8000);
      connection.setReadTimeout(15000);
      connection.setInstanceFollowRedirects(false);
      try {
        int code = connection.getResponseCode();
        if (code < 300 || code >= 400) return connection;
        String next = connection.getHeaderField("Location");
        if (next == null) throw new UpdateFile.Problem("The update address is missing.");
        address = new URL(connection.getURL(), next).toString();
      } catch (IOException error) {
        connection.disconnect();
        throw error;
      }
      connection.disconnect();
    }
    throw new UpdateFile.Problem("Too many update redirects.");
  }

  void download(UpdateFile update, BooleanSupplier active, boolean explicit) throws IOException {
    clear();
    HttpURLConnection connection = open(update.url, update.allowLocal);
    try {
      if (connection.getResponseCode() != 200) throw new UpdateFile.Problem("Could not download the update.");
      try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
        update.copy(in, out, new BooleanSupplier() {
          long nextCheck;
          public boolean getAsBoolean() {
            if (!active.getAsBoolean()) return false;
            long now = SystemClock.elapsedRealtime();
            if (now < nextCheck) return true;
            nextCheck = now + 500;
            return !offline() && (explicit || !metered());
          }
        });
      }
      if (!part.renameTo(apk)) throw new UpdateFile.Problem("Could not save the update.");
    } finally {
      part.delete();
      connection.disconnect();
    }
  }

  void verify(UpdateFile update, PackageInfo own) throws IOException {
    update.verifyFile(apk);
    PackageInfo archive = context.getPackageManager().getPackageArchiveInfo(
        apk.getPath(), PackageManager.GET_SIGNING_CERTIFICATES);
    if (archive == null) throw new UpdateFile.Problem("The downloaded file is not a valid app package.");
    update.verify(own.packageName, own.getLongVersionCode(), signingKey(own),
        archive.packageName, archive.getLongVersionCode(), signingKey(archive));
  }

  private static String signingKey(PackageInfo info) throws IOException {
    if (info.signingInfo == null) throw new UpdateFile.Problem("This update has no signing key.");
    Signature[] certs = info.signingInfo.getApkContentsSigners();
    if (certs == null || certs.length == 0) throw new UpdateFile.Problem("This update has no signing key.");
    String[] digests = new String[certs.length];
    for (int i = 0; i < certs.length; i++)
      digests[i] = UpdateFile.hex(UpdateFile.sha256().digest(certs[i].toByteArray()));
    Arrays.sort(digests);
    return String.join(",", digests);
  }
}
