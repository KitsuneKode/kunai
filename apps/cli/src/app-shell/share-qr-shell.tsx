import { mountRootContent } from "@/app-shell/root-content-state";
import { sanitizeTerminalText } from "@/app-shell/shell-text";
import { palette } from "@/app-shell/shell-theme";
import { StagePage, useStagePageSpace } from "@/app-shell/stage/stage-page";
import { PRESS } from "@/app-shell/stage/stage-parts";
import { useShellDimensions } from "@/app-shell/use-viewport-policy";
import { encodeQrMatrix, renderQrHalfBlocks } from "@/domain/share/qr-code";
import { Box, Text, useInput } from "ink";
import React, { useMemo } from "react";

export function buildTerminalShareQr(url: string): string | null {
  try {
    return renderQrHalfBlocks(encodeQrMatrix(url));
  } catch {
    return null;
  }
}

export function ShareQrShell({
  title,
  url,
  shortCode,
  copied,
  onBack,
}: {
  readonly title: string;
  readonly url: string;
  readonly shortCode: string | null;
  readonly copied: boolean;
  readonly onBack: () => void;
}) {
  const { cols, rows } = useShellDimensions();
  const qr = useMemo(() => buildTerminalShareQr(url), [url]);
  const qrLines = qr?.split("\n") ?? [];
  const qrColumns = qrLines[0]?.length ?? 0;
  const space = useStagePageSpace();
  // The code gets what it needs first; the words go beside it, or under it.
  const beside = space.width >= qrColumns + 28;
  const fits = qr !== null && cols >= qrColumns + 4 && rows >= qrLines.length + (beside ? 6 : 10);

  useInput((input, key) => {
    if (key.escape || key.return || (!key.ctrl && !key.meta && input.toLowerCase() === "q")) {
      onBack();
    }
  });

  const words = (
    <Box
      flexDirection="column"
      flexShrink={0}
      width={beside ? space.width - qrColumns - 4 : undefined}
    >
      <Text bold color={palette.text}>
        {sanitizeTerminalText(title)}
      </Text>
      <Text color={palette.textDim}>
        {fits
          ? "Scan it with a phone to open this title."
          : qr
            ? "Make the window bigger to see a code to scan."
            : "This link is too long for a code."}
      </Text>
      {fits && shortCode ? <Text color={palette.textDim}>{`Code ${shortCode}`}</Text> : null}
      <Box marginTop={1}>
        <Text color={palette.muted}>
          {copied ? "The link is copied too. Paste it anywhere." : url}
        </Text>
      </Box>
    </Box>
  );

  return (
    <StagePage
      name="Share"
      space={space}
      keys={[{ key: "Esc", label: "back", press: PRESS.escape }]}
    >
      <Box flexDirection={beside ? "row" : "column"} columnGap={4} rowGap={1}>
        {fits ? (
          <Box flexShrink={0} width={qrColumns}>
            <Text color={palette.text}>{qr}</Text>
          </Box>
        ) : null}
        {words}
      </Box>
    </StagePage>
  );
}

export function openShareQrShell(input: {
  readonly title: string;
  readonly url: string;
  readonly shortCode: string | null;
  readonly copied: boolean;
}): Promise<void> {
  const session = mountRootContent<undefined>({
    kind: "picker",
    renderContent: (finish) => <ShareQrShell {...input} onBack={() => finish(undefined)} />,
    fallbackValue: undefined,
  });
  return session.result;
}
