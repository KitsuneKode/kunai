// Shows one notice through the desktop, with what each system already has
//
// The words are passed as arguments or environment values, never as script
// text, so a title with a quote in it cannot become a command.

import { whichLive } from "@/infra/os/which";

export type DesktopNotice = { readonly title: string; readonly body: string };

export type DesktopNoticeRuntime = {
  readonly platform: NodeJS.Platform;
  readonly which: (command: string) => string | null;
  readonly spawn: (
    command: string[],
    env: Readonly<Record<string, string>>,
  ) => { readonly exited: Promise<number> };
};

const APPLE_SCRIPT = [
  "on run argv",
  "display notification (item 2 of argv) with title (item 1 of argv)",
  "end run",
];

const POWERSHELL = `
[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] > $null
$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$text = $xml.GetElementsByTagName('text')
$text.Item(0).AppendChild($xml.CreateTextNode($env:KUNAI_NOTICE_TITLE)) > $null
$text.Item(1).AppendChild($xml.CreateTextNode($env:KUNAI_NOTICE_BODY)) > $null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
`;

const defaultRuntime: DesktopNoticeRuntime = {
  platform: process.platform,
  which: (command) => whichLive(command),
  spawn: (command, env) =>
    Bun.spawn(command, {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      env: { ...process.env, ...env },
    }),
};

function commandFor(
  notice: DesktopNotice,
  { platform, which }: DesktopNoticeRuntime,
): readonly string[] | null {
  if (platform === "darwin") {
    const osascript = which("osascript");
    return osascript
      ? [
          osascript,
          ...APPLE_SCRIPT.flatMap((line) => ["-e", line]),
          "--",
          notice.title,
          notice.body,
        ]
      : null;
  }
  if (platform === "win32") {
    const powershell = which("powershell.exe") ?? which("powershell");
    return powershell
      ? [powershell, "-NoProfile", "-NonInteractive", "-Command", POWERSHELL]
      : null;
  }
  const send = which("notify-send");
  return send ? [send, "--app-name=Kunai", "--", notice.title, notice.body] : null;
}

/** Can this machine show one at all? */
export function canShowDesktopNotice(runtime: DesktopNoticeRuntime = defaultRuntime): boolean {
  return commandFor({ title: "", body: "" }, runtime) !== null;
}

export async function showDesktopNotice(
  notice: DesktopNotice,
  runtime: DesktopNoticeRuntime = defaultRuntime,
): Promise<boolean> {
  const command = commandFor(notice, runtime);
  if (!command) return false;
  try {
    const child = runtime.spawn([...command], {
      KUNAI_NOTICE_TITLE: notice.title,
      KUNAI_NOTICE_BODY: notice.body,
    });
    return (await child.exited) === 0;
  } catch {
    return false;
  }
}
