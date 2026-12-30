# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.8.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.8.0/kunai-darwin-arm64.tar.gz"
      sha256 "f2bdd568a85f24691ee855783cfba27207758bccc4f90a04adbfe0e0f2e32a3b"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.8.0/kunai-darwin-x64.tar.gz"
      sha256 "d4925d5d5ed970c10923f9e7a2535e002fb5db62d6ea577f65f58cd18e6c22f8"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.8.0/kunai-linux-arm64.tar.gz"
      sha256 "b99cab9ab157fc90d8512cf3e98e2bd7b3fa6370d1f8022f6d8d404789b4073a"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.8.0/kunai-linux-x64.tar.gz"
      sha256 "e7c4ffd9148aed28084513b4d485806b77cbb950378753bf5a90826421b4e8be"
    end
  end

  # Every archive ships exactly one platform-named binary (e.g. kunai-darwin-arm64).
  def install
    bin.install Dir["kunai-*"].first => "kunai"
    system "/usr/bin/codesign", "--force", "--sign", "-", bin/"kunai" if OS.mac? && Hardware::CPU.arm?
  end

  def caveats
    <<~EOS
      Kunai plays media through mpv — install it if you do not already have it:
        brew install mpv
      Optional extras enable more sources and downloads:
        brew install yt-dlp ffmpeg
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/kunai --version")
  end
end
