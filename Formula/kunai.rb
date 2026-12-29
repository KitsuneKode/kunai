# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.7.2"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.2/kunai-darwin-arm64.tar.gz"
      sha256 "f6aa7717454f504a86ddba447d127833b26c0fefae316ab41528537cdc641209"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.2/kunai-darwin-x64.tar.gz"
      sha256 "b2c8df35c29b771dda1300ea66513475d039497cd174b09e2a3404108c3bea46"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.2/kunai-linux-arm64.tar.gz"
      sha256 "8774106cc706de9e20ccde45e618dc9baacf9385528a9ec6b2f7fcaa2f6c2791"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.2/kunai-linux-x64.tar.gz"
      sha256 "e3ebfdbe6725d06601293590ceb01d4f248ec130ce517b3b3488a8b5d3c6df97"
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
