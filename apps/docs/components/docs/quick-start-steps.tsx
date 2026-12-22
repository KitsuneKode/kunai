import { NATIVE_INSTALL_PS1, NATIVE_INSTALL_SH } from "@/lib/install-commands";
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock";
import { Step, Steps } from "fumadocs-ui/components/steps";
import Link from "next/link";

export function QuickStartSteps() {
  return (
    <Steps>
      <Step>
        <h3 className="text-fd-foreground m-0 text-lg font-medium">Install Kunai</h3>
        <p className="text-fd-muted-foreground mt-2 text-sm leading-relaxed">
          Run the command for your system. You don&apos;t need Node or Bun.
        </p>
        <div className="mt-2">
          <DynamicCodeBlock
            lang="bash"
            code={`# Linux / macOS
${NATIVE_INSTALL_SH}

# Windows (PowerShell)
${NATIVE_INSTALL_PS1}

kunai --version`}
          />
        </div>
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
        <div className="mt-2">
          <DynamicCodeBlock
            lang="bash"
            code={`# Linux
sudo pacman -S mpv        # Arch
sudo apt install mpv      # Debian/Ubuntu
sudo dnf install mpv      # Fedora

# macOS
brew install mpv

# Windows
winget install mpv`}
          />
        </div>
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
