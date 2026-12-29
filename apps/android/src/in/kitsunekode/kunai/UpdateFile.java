package in.kitsunekode.kunai;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;

/**
 * One published Android release and the checks it must pass before Android installs it.
 *
 * Kept free of Android imports so {@code UpdateFileTest} can run on a plain JDK.
 */
final class UpdateFile {
  /** Other I/O errors can include addresses and platform details. Never put those on the page. */
  static final class Problem extends IOException {
    private static final long serialVersionUID = 1L;

    Problem(String reason) {
      super(reason);
    }
  }

  static String reason(Exception error) {
    return error instanceof Problem ? error.getMessage() : "Could not update Kunai. Check your connection.";
  }

  static final String PRIMARY_URL =
      "https://raw.githubusercontent.com/KitsuneKode/kunai/published/android.json";
  static final String BACKUP_URL =
      "https://cdn.jsdelivr.net/gh/KitsuneKode/kunai@published/android.json";

  private static final String RELEASE_PREFIX =
      "https://github.com/KitsuneKode/kunai/releases/download/android-v";
  private static final long MAX_BYTES = 250L * 1024 * 1024;
  private static final int BUFFER_BYTES = 64 * 1024;
  private static final Pattern VERSION =
      Pattern.compile("^[0-9]+\\.[0-9]+\\.[0-9]+(?:-[A-Za-z0-9.]+)?$");
  private static final Pattern SHA256 = Pattern.compile("^[0-9a-f]{64}$");

  final String version;
  final long versionCode;
  final String url;
  final long size;
  final String sha256;
  final boolean allowLocal;

  UpdateFile(
      String version, long versionCode, String url, long size, String sha256)
      throws IOException {
    this(version, versionCode, url, size, sha256, false);
  }

  UpdateFile(
      String version,
      long versionCode,
      String url,
      long size,
      String sha256,
      boolean allowLocal)
      throws IOException {
    String cleanVersion = version == null ? "" : version.trim();
    String cleanHash = sha256 == null ? "" : sha256.trim().toLowerCase(Locale.ROOT);
    if (cleanVersion.length() > 32
        || !VERSION.matcher(cleanVersion).matches()
        || versionCode <= 0
        || size <= 0
        || size > MAX_BYTES
        || !SHA256.matcher(cleanHash).matches()) {
      throw new Problem("The update details are not valid.");
    }
    String release = RELEASE_PREFIX + cleanVersion + "/Kunai.apk";
    if (allowLocal ? !isAllowedRedirect(url, true) : !release.equals(url)) {
      throw new Problem("The update address is not allowed.");
    }
    this.version = cleanVersion;
    this.versionCode = versionCode;
    this.url = url.trim();
    this.size = size;
    this.sha256 = cleanHash;
    this.allowLocal = allowLocal;
  }

  static boolean isAllowedRedirect(String raw, boolean allowLocal) {
    if (raw == null) return false;
    URI uri;
    try {
      uri = URI.create(raw.trim());
    } catch (IllegalArgumentException bad) {
      return false;
    }
    if (uri.getRawUserInfo() != null || uri.getHost() == null || uri.getHost().isEmpty())
      return false;
    if (allowLocal) {
      return ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
          && "127.0.0.1".equals(uri.getHost()) && uri.getPort() > 0;
    }
    return "https".equals(uri.getScheme())
        && (uri.getPort() == -1 || uri.getPort() == 443)
        && ("github.com".equals(uri.getHost())
            || "release-assets.githubusercontent.com".equals(uri.getHost())
            || "objects.githubusercontent.com".equals(uri.getHost())
            || "raw.githubusercontent.com".equals(uri.getHost())
            || "cdn.jsdelivr.net".equals(uri.getHost()));
  }

  /** Copies exactly {@code size} bytes and checks the SHA-256 digest while streaming. */
  void copy(InputStream from, OutputStream to, BooleanSupplier keepGoing) throws IOException {
    MessageDigest digest = sha256();
    byte[] buffer = new byte[BUFFER_BYTES];
    long total = 0;
    while (true) {
      if (!keepGoing.getAsBoolean()) throw new Problem("Update download cancelled.");
      int count = from.read(buffer);
      if (count < 0) break;
      total += count;
      if (total > size) throw new Problem("The update size does not match.");
      digest.update(buffer, 0, count);
      to.write(buffer, 0, count);
    }
    if (total != size) throw new Problem("The update size does not match.");
    if (!hex(digest.digest()).equals(sha256)) {
      throw new Problem("The update checksum does not match.");
    }
  }

  /** Verifies an existing file on disk matches the promised size and SHA-256 hash. */
  void verifyFile(File file) throws IOException {
    if (file.length() != size) throw new Problem("The update size does not match.");
    OutputStream discard =
        new OutputStream() {
          @Override
          public void write(int b) {}

          @Override
          public void write(byte[] b, int off, int len) {}
        };
    try (InputStream in = new FileInputStream(file)) {
      copy(in, discard, () -> true);
    }
  }

  /** Refuses an APK for another app, another signing key, or an equal or older version. */
  void verify(
      String ownPackage,
      long ownVersion,
      String ownKey,
      String filePackage,
      long fileVersion,
      String fileKey)
      throws IOException {
    if (ownPackage == null || ownPackage.isEmpty() || !ownPackage.equals(filePackage)) {
      throw new Problem("This update is for another app.");
    }
    if (ownKey == null || ownKey.isEmpty() || fileKey == null || !ownKey.equalsIgnoreCase(fileKey)) {
      throw new Problem("This update was signed with a different key.");
    }
    if (fileVersion <= ownVersion) {
      throw new Problem("This update is not newer than the installed version.");
    }
    if (fileVersion != versionCode) {
      throw new Problem("This update does not match the version it promised.");
    }
  }

  /** Only Update is a request to download on a metered network or in Ask me mode. */
  static boolean mayDownload(String mode, boolean tappedUpdate, boolean metered) {
    return !"off".equals(mode) && (tappedUpdate || ("auto".equals(mode) && !metered));
  }

  boolean needsConsent(String mode, boolean tappedUpdate, long declinedVersion) {
    return !tappedUpdate && ("ask".equals(mode) || versionCode == declinedVersion);
  }

  static MessageDigest sha256() {
    try {
      return MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException missing) {
      throw new IllegalStateException("SHA-256 is missing", missing);
    }
  }

  static String hex(byte[] bytes) {
    char[] digits = "0123456789abcdef".toCharArray();
    char[] out = new char[bytes.length * 2];
    for (int i = 0; i < bytes.length; i++) {
      int value = bytes[i] & 0xff;
      out[i * 2] = digits[value >>> 4];
      out[i * 2 + 1] = digits[value & 0x0f];
    }
    return new String(out);
  }
}
