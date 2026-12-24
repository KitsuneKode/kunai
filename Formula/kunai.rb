# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.5.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.5.0/kunai-darwin-arm64.tar.gz"
      sha256 "24f5dde6df82f90fe6f618fc28e96d3954742d0477434ed8173274a1236433ba"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.5.0/kunai-darwin-x64.tar.gz"
      sha256 "cc6953dfaf299ed6ba3ef6f59cb188f802d637fe14f26fe2b245509959a3bc76"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.5.0/kunai-linux-arm64.tar.gz"
      sha256 "246c4d28dce093f4fa7f571527303b23005856470a67246b115474f552c57edb"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.5.0/kunai-linux-x64.tar.gz"
      sha256 "e29b28f50ffb5b990693aba2fd182a7538a787e8ef5b6310aac1fdc4c5295330"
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
