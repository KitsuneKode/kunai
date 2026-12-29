# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.7.1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.1/kunai-darwin-arm64.tar.gz"
      sha256 "ce3b34347d1588a391a7d1eadc772e8068955503fc94b4bfa7d37ce322f30aee"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.1/kunai-darwin-x64.tar.gz"
      sha256 "a70bdc05754999b90c43f9ef9ad88fb13330d15b12f01c88ef20ec78c6408a16"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.1/kunai-linux-arm64.tar.gz"
      sha256 "4d3aa8781eeb616aad80f2cf027b76bd61048ae87662f07faa978b1e614caf6d"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.1/kunai-linux-x64.tar.gz"
      sha256 "3e713e468e8453f718b4a654947222de06a27cd0bdf342430d472291b19f693c"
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
