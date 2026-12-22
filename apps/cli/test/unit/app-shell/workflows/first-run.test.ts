import { afterEach, describe, expect, test } from "bun:test";

import {
  forceCloseRootContent,
  getRootContentSession,
  subscribeRootContentSession,
} from "@/app-shell/root-content-state";
import {
  askForMissingPlayer,
  askToCountInstall,
  openMachineCheck,
} from "@/app-shell/workflows/first-run";
import { resolveQuit } from "@/app-shell/workflows/quit-workflow";
import type { Container } from "@/container";
import type { CapabilitySnapshot, probeCapabilities } from "@/ui";
import { act } from "react";

import { READY_MACHINE, WITHOUT_MPV } from "../../../harness/capture-pages";
import { render, stripAnsi } from "../../../harness/render-capture";
import { UNSET_PAYLOAD_FIXTURE } from "../../../support/analytics-fixtures";

/** Escape as a terminal with the Kitty keyboard protocol sends it. */
const ESC = "\x1b[27u";

afterEach(() => void forceCloseRootContent(null));

/** A few turns of the loop: the key, its promise, and the paint after it. */
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1)
      await new Promise<void>((resolve) => setImmediate(resolve));
  });

/** The page the workflow mounted, on a screen, with a keyboard. */
async function page() {
  const session = await new Promise<NonNullable<ReturnType<typeof getRootContentSession>>>(
    (resolve) => {
      const inspect = () => {
        const current = getRootContentSession();
        if (!current) return;
        unsubscribe();
        resolve(current);
      };
      const unsubscribe = subscribeRootContentSession(inspect);
      inspect();
    },
  );
  const handle = render(session.element, { columns: 80, rows: 24 });
  await settle();
  return {
    frame: stripAnsi(handle.lastFrame()),
    press: async (key: string) => {
      act(() => handle.stdin.enqueue([key]));
      await settle();
      handle.unmount();
    },
    leave: () => handle.unmount(),
  };
}

function container(
  options: {
    readonly shouldAsk?: boolean;
    readonly snapshot?: CapabilitySnapshot | null;
    readonly activeJobs?: boolean;
  } = {},
) {
  const consent: string[] = [];
  const asked: boolean[] = [];
  // SAFETY: only the members these workflows read.
  const value = {
    playerMode: "auto",
    config: { mpvHwdec: "auto" },
    capabilitySnapshot: options.snapshot ?? null,
    stateManager: { getState: () => ({ activeModals: [] }), dispatch: () => {} },
    downloadService: { hasActiveJobs: () => options.activeJobs ?? false },
    usageAnalytics: {
      shouldAsk: ({ isInteractive }: { isInteractive: boolean }) => {
        asked.push(isInteractive);
        return isInteractive && (options.shouldAsk ?? true);
      },
      describePayload: () => UNSET_PAYLOAD_FIXTURE,
      setConsent: async (choice: string) => {
        consent.push(choice);
      },
    },
  } as unknown as Container;
  return { value, consent, asked };
}

const probeOf = (snapshot: CapabilitySnapshot) =>
  (async () => snapshot) as unknown as typeof probeCapabilities;

describe("asking to count the install", () => {
  test.each([
    ["y", "enabled"],
    ["n", "disabled"],
    [ESC, "disabled"],
  ])("%j is saved through the service as %s", async (key, saved) => {
    const { value, consent } = container();
    const done = askToCountInstall(value, true);
    const shown = await page();
    expect(shown.frame).toContain("Count this install?");
    await shown.press(key);
    await done;
    expect(consent).toEqual([saved]);
  });

  test("a session torn down on the page is not an answer", async () => {
    const { value, consent } = container();
    const done = askToCountInstall(value, true);
    (await page()).leave();
    forceCloseRootContent(null);
    await done;
    expect(consent).toEqual([]);
  });

  test("nothing is shown when the service says not to ask, or there is no terminal", async () => {
    const answered = container({ shouldAsk: false });
    await askToCountInstall(answered.value, true);
    const piped = container();
    await askToCountInstall(piped.value, false);
    expect(getRootContentSession()).toBeNull();
    expect([...answered.consent, ...piped.consent]).toEqual([]);
  });

  test("quitting asks before it leaves", async () => {
    // The test runner is not a terminal, so this proves the question is reached.
    const { value, asked } = container();
    expect(await resolveQuit(value)).toBe("quit");
    expect(asked).toHaveLength(1);
  });
});

describe("a missing player at launch", () => {
  test("a computer that can play is never stopped", async () => {
    expect(await askForMissingPlayer(container({ snapshot: READY_MACHINE }).value)).toBe("ready");
    expect(getRootContentSession()).toBeNull();
  });

  test("the session learns about the player it just found", async () => {
    const { value } = container({ snapshot: WITHOUT_MPV });
    const done = askForMissingPlayer(value, probeOf(READY_MACHINE));
    await (await page()).press("\r");
    expect(await done).toBe("found");
    expect(value.capabilitySnapshot).toBe(READY_MACHINE);
  });

  test("Escape goes on without one", async () => {
    const { value } = container({ snapshot: WITHOUT_MPV });
    const done = askForMissingPlayer(value, probeOf(WITHOUT_MPV));
    await (await page()).press(ESC);
    expect(await done).toBe("browse");
  });
});

test("the machine check replaces what the session believed", async () => {
  const { value } = container({ snapshot: WITHOUT_MPV });
  const done = openMachineCheck(value, probeOf(READY_MACHINE));
  const shown = await page();
  expect(shown.frame).toContain("Everything is here");
  await shown.press(ESC);
  await done;
  expect(value.capabilitySnapshot).toBe(READY_MACHINE);
});
