import { NATIVE_INSTALL_PS1, NATIVE_INSTALL_SH } from "@/lib/install-commands";
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock";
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

export function QuickStartSteps() {
  return (
    <Steps>
      <Step>
        <h3 className="text-fd-foreground m-0 text-lg font-medium">Install Kunai</h3>
        <p className="text-fd-muted-foreground mt-2 text-sm leading-relaxed">
          Run the command for your system. You don&apos;t need Node or Bun.
        </p>
        <Tabs items={["Linux, macOS", "Windows"]} className="mt-3">
          <Tab value="Linux, macOS">
            <DynamicCodeBlock lang="bash" code={NATIVE_INSTALL_SH} />
          </Tab>
          <Tab value="Windows">
            <DynamicCodeBlock lang="powershell" code={NATIVE_INSTALL_PS1} />
          </Tab>
        </Tabs>
        <p className="text-fd-muted-foreground mt-2 text-sm leading-relaxed">
          Homebrew, Scoop, Arch, npm and manual downloads are in{" "}
          <Link href="/docs/users/install-and-update">Install and update</Link>.
        </p>
      </Step>
      <Step>
        <h3 className="text-fd-foreground m-0 text-lg font-medium">Install a player</h3>
        <p className="text-fd-muted-foreground mt-2 text-sm leading-relaxed">
          Kunai plays video in <code>mpv</code>, or in VLC if you have that instead. Skip this if
          you already have one.
        </p>
        <Tabs items={PLAYERS.map((player) => player.system)} className="mt-3">
          {PLAYERS.map((player) => (
            <Tab key={player.system} value={player.system}>
              <DynamicCodeBlock lang="bash" code={player.command} />
            </Tab>
          ))}
        </Tabs>
        <p className="text-fd-muted-foreground mt-2 text-sm leading-relaxed">
          Kunai can&apos;t find it? See <Link href="/docs/users/mpv-setup">Install mpv</Link>.
        </p>
      </Step>
      <Step>
        <h3 className="text-fd-foreground m-0 text-lg font-medium">Search and pick a title</h3>
        <p className="text-fd-muted-foreground mt-2 text-sm leading-relaxed">
          Type <code>kunai</code>, then a title. Pick a result, choose an episode if it has any, and
          the video opens.
        </p>
      </Step>
      <Step>
        <h3 className="text-fd-foreground m-0 text-lg font-medium">If a video stops</h3>
        <p className="text-fd-muted-foreground mt-2 text-sm leading-relaxed">
          Press <code>r</code> to try again, or <code>Shift+F</code> for the next source.
        </p>
      </Step>
    </Steps>
  );
}
