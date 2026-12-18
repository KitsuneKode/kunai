# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.4.1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.1/kunai-darwin-arm64.tar.gz"
      sha256 "9144267a9fa49fc7608e46a867cfada80187bc2f9baa032a8b23144ad23477c7"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.1/kunai-darwin-x64.tar.gz"
      sha256 "c966229ddc19df3a79b5f1cb80184365ec6ac4fedb9b21d7007bb25c30ccc6f0"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.1/kunai-linux-arm64.tar.gz"
      sha256 "a7d63077e3f6dbc45573253ca5be760a6e3bb462e26e608e443f72e1851140e0"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.4.1/kunai-linux-x64.tar.gz"
      sha256 "fec2c051b3bd5c3a5cccbebd043da222f4778826a138df78a1242f3745d4d5e5"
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
