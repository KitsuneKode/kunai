import { CommandBlock } from "@/components/docs/command-block";
import { NATIVE_INSTALL_PS1, NATIVE_INSTALL_SH } from "@/lib/install-commands";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import Link from "next/link";

const PLAYERS = [
  { system: "Arch", command: "sudo pacman -S mpv" },
  { system: "Debian, Ubuntu", command: "sudo apt install mpv" },
  { system: "Fedora", command: "sudo dnf install mpv" },
  { system: "macOS", command: "brew install mpv" },
  { system: "Windows", command: "winget install --id mpv-player.mpv-CI.MSVC -e" },
] as const;

/** The three steps between a new computer and the search box. */
export function QuickStartSteps() {
  return (
    <Steps>
      <Step>
        <h3>Install Kunai</h3>
        <p>
          Copy the command for your system and run it in Terminal or PowerShell. If you already
          installed Kunai, skip this step.
        </p>
        <Tabs items={["Linux and macOS", "Windows"]}>
          <Tab value="Linux and macOS">
            <CommandBlock command={NATIVE_INSTALL_SH} />
          </Tab>
          <Tab value="Windows">
            <CommandBlock command={NATIVE_INSTALL_PS1} />
          </Tab>
        </Tabs>
        <p>
          <Link href="/docs/users/install-and-update">Other ways to install</Link>
        </p>
      </Step>
      <Step>
        <h3>Check your player</h3>
        <p>
          If you already have mpv or VLC, you’re ready to try a film. Otherwise, install mpv.
          YouTube uses mpv and also needs yt-dlp.
        </p>
        <Tabs items={PLAYERS.map((player) => player.system)}>
          {PLAYERS.map((player) => (
            <Tab key={player.system} value={player.system}>
              <CommandBlock command={player.command} />
            </Tab>
          ))}
        </Tabs>
        <p>
          <Link href="/docs/users/mpv-setup">Help with mpv</Link>
        </p>
      </Step>
      <Step>
        <h3>Open Kunai</h3>
        <p>
          In a new terminal, type <code>kunai</code> and press Enter. At the search box, type a
          title and press Enter again.
        </p>
      </Step>
    </Steps>
  );
}
