# typed: false
# frozen_string_literal: true

# Homebrew formula for Kunai — rendered by scripts/packaging/render-channels.ts
# from the published SHA256SUMS.archives. Do not edit by hand; the packaging
# workflow regenerates this file on every release.
class Kunai < Formula
  desc "Terminal-first streaming CLI for anime, series, and movies, played in mpv"
  homepage "https://kunai.kitsunekode.in"
  version "0.6.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.6.0/kunai-darwin-arm64.tar.gz"
      sha256 "ce15be0ab3a429f553eb7a9cdcb73ed09c808cf99797fe0d117401cf1fd9fe61"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.6.0/kunai-darwin-x64.tar.gz"
      sha256 "e3733b56718cba90b0a05b8056f71a93f40d37a4bdfddd520a622f07949f0472"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.6.0/kunai-linux-arm64.tar.gz"
      sha256 "bf51cbba07c17952aebfe1cf5fbcb430dccbdd30cc17988bc01bfa8b1aa14bd2"
    end
    on_intel do
      url "https://github.com/KitsuneKode/kunai/releases/download/v0.6.0/kunai-linux-x64.tar.gz"
      sha256 "0d2f35159f0b90e521cbcd182f15ef08b6bb46c520f349cd54170744fbb24014"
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
