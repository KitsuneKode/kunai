import { afterEach, describe, expect, it } from "bun:test";

import { createAgentSession, type AgentSession } from "./agent-driver";
import { onPlaying } from "./frame-match";

describe("agent driver boot", () => {
  let session: AgentSession | null = null;
  afterEach(async () => {
    await session?.dispose();
    session = null;
  });

  it("mounts the real root shell on a seeded profile", async () => {
    session = await createAgentSession({ label: "boot-probe" });
    await session.waitSettled();
    const frame = session.frame();
    console.log("=== FRAME ===\n" + frame + "\n=== END ===");
    expect(frame.length).toBeGreaterThan(0);
    session.assertPrivacyClean();
  });
});

it("L2 shell uses the seeded movie subtitle profile, matching main startup", async () => {
  const s = await createAgentSession({ label: "boot-profile", mpv: "fake", fakeMpvMode: "hold" });
  try {
    await s.waitSettled();
    s.press("smoke", "\r");
    await s.waitForFrame((frame) => frame.includes("Smoke Movie"), "fixture results");
    s.press("\r");
    await s.waitForFrame(
      (frame) => onPlaying(frame) && /Subtitles\s+Off/.test(frame),
      "playing surface",
    );
    expect(s.inspect().config().movieLanguageProfile).toMatchObject({ subtitle: "none" });
  } finally {
    await s.dispose();
  }
});
