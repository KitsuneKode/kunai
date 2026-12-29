package in.kitsunekode.kunai;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;

/** Runs on a JDK, without an Android SDK or a phone. */
public final class UpdateFileTest {
  private static final String URL =
      "https://github.com/KitsuneKode/kunai/releases/download/android-v1.2.3/Kunai.apk";
  private static final String HASH =
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

  interface Check {
    void run() throws Exception;
  }

  private static void refuses(Check check, String reason) throws Exception {
    try {
      check.run();
      throw new AssertionError("Accepted " + reason);
    } catch (IOException expected) {
      if (!expected.getMessage().contains(reason)) throw expected;
    }
  }

  private static UpdateFile file(String url, long size) throws IOException {
    return new UpdateFile("1.2.3", 1002003, url, size, HASH);
  }

  private static void copy(String bytes) throws Exception {
    file(URL, 3).copy(new ByteArrayInputStream(bytes.getBytes("UTF-8")), new ByteArrayOutputStream(), () -> true);
  }

  public static void main(String[] args) throws Exception {
    if (UpdateFile.mayDownload("ask", false, false)
        || UpdateFile.mayDownload("auto", false, true)
        || UpdateFile.mayDownload("off", true, false)
        || !UpdateFile.mayDownload("ask", true, true)
        || !UpdateFile.mayDownload("auto", false, false)) throw new AssertionError("download policy");
    if (UpdateFile.isAllowedRedirect("https://example.org/Kunai.apk", false)
        || UpdateFile.isAllowedRedirect("http://github.com/Kunai.apk", false)
        || !UpdateFile.isAllowedRedirect("https://release-assets.githubusercontent.com/a?b=c", false))
      throw new AssertionError("redirect policy");
    refuses(() -> file(URL.replace("1.2.3", "1.2.4"), 3), "address");
    if (UpdateFile.reason(new IOException("unexpected end of stream on internal address"))
        .contains("internal address")) throw new AssertionError("network details shown");
    copy("abc");
    refuses(() -> copy("abd"), "checksum");
    refuses(() -> copy("ab"), "size");
    refuses(() -> copy("abcd"), "size");
    refuses(() -> file(URL, Long.MAX_VALUE), "details");
    refuses(() -> file(URL.replace("https:", "http:"), 3), "address");
    refuses(() -> file(URL.replace("github.com", "example.org"), 3), "address");
    refuses(() -> file("http://127.0.0.1:9000/Kunai.apk", 3), "address");
    UpdateFile update = file(URL, 3);
    if (!update.needsConsent("auto", false, 1002003)
        || update.needsConsent("auto", true, 1002003)
        || update.needsConsent("auto", false, 1002002))
      throw new AssertionError("a cancelled version must wait for Update");
    update.verify("app", 1, "key", "app", 1002003, "key");
    refuses(() -> update.verify("app", 1, "key", "other", 1002003, "key"), "another app");
    refuses(() -> update.verify("app", 1, "key", "app", 1002003, "other"), "different key");
    refuses(() -> update.verify("app", 1002003, "key", "app", 1002003, "key"), "newer");
    refuses(() -> update.verify("app", 10, "key", "app", 9, "key"), "newer");
    refuses(() -> update.verify("app", 1, "key", "app", 2, "key"), "version");
    File good = Files.createTempFile("kunai-update-good-", ".apk").toFile();
    File bad = Files.createTempFile("kunai-update-bad-", ".apk").toFile();
    try {
      try (FileOutputStream out = new FileOutputStream(good)) {
        out.write("abc".getBytes("UTF-8"));
      }
      try (FileOutputStream out = new FileOutputStream(bad)) {
        out.write("abd".getBytes("UTF-8"));
      }
      update.verifyFile(good);
      refuses(() -> update.verifyFile(bad), "checksum");
    } finally {
      good.delete();
      bad.delete();
    }
  }
}
