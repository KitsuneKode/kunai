# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.7.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.0/kunai-darwin-arm64.tar.gz"
      sha256 "adf59fa5a01668e4ce0f5417810bafcfaedb519066199dcbc87cd4f48cb841c7"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.0/kunai-darwin-x64.tar.gz"
      sha256 "1c25742ead8544dad0ff4eb9ab02e7ec2c4c8a693648c67173d9532a799b2119"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.0/kunai-linux-arm64.tar.gz"
      sha256 "9ba302a5fa6bb1d5d36349034dcdb9264ab6eb67fd4ebe599316104f55230235"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.7.0/kunai-linux-x64.tar.gz"
      sha256 "a53991e96e954210bd942d7350ba0947436ea37480a6e44f81b0929a9c30f279"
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
