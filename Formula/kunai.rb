# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.4.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.0/kunai-darwin-arm64.tar.gz"
      sha256 "929ec40e96e93db70094ad58845d37ac751be7cf67f4923c53bcdf1240a7e833"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.0/kunai-darwin-x64.tar.gz"
      sha256 "b9d8f7150e8eca9feb9bab7f3d62d518e4ccade932da62d7415953182e0e48eb"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.0/kunai-linux-arm64.tar.gz"
      sha256 "e1bcd97e047d14e6ddcc37d8e317816662fd2e03a31620791c36c3ecc46ab0f5"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.0/kunai-linux-x64.tar.gz"
      sha256 "86f966490d80ac910bf81c5fe52d4db417d87ea25394119c91b2f42043070ba3"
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
