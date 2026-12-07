import { describe, expect, test } from "bun:test";
import { buildBundle, participantUrl } from "../src/bundle";
import type { Json } from "../src/py";

const projectBase = {
  id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "22222222-2222-4222-8222-222222222222",
  name: "Neighbourhood voices",
  language: "en",
  is_conversation_allowed: true,
};

describe("popcorn share gate", () => {
  test("participantUrl returns null when is_share_gate_pending is true", () => {
    expect(
      participantUrl({ ...projectBase, is_share_gate_pending: true }, "https://echo.dembrane.com"),
    ).toBeNull();
    expect(
      participantUrl({ ...projectBase, is_share_gate_pending: false }, "https://echo.dembrane.com"),
    ).toBe(
      "https://echo.dembrane.com/en-US/11111111-1111-4111-8111-111111111111/start?utm_source=popcorn_qr",
    );
  });

  test("buildBundle omits the take-part QR, host guide QR, and qrAvailable while pending, and restores them once unlocked", () => {
    const common = {
      report: { date_created: "2026-11-30T10:00:00Z" },
      state: { conversations: {}, order: [], analysis: {} },
      settings: {
        title: "Session",
        show_qr: true,
        guide: { enabled: true, title: "How to join", steps: "Scan the code\\nRecord" },
      },
      participantBaseUrl: "https://echo.dembrane.com",
      adminBaseUrl: "https://app.dembrane.com",
      host: true,
      now: new Date("2026-11-30T10:00:00Z"),
    };

    const locked = buildBundle({
      ...common,
      project: { ...projectBase, is_share_gate_pending: true },
    });
    const lockedSession = (locked.files as Json)["session.json"] as Json;
    expect(lockedSession.qr).toBeUndefined();
    expect(lockedSession.guide).toBeUndefined();
    expect((lockedSession.host as Json).qrAvailable).toBe(false);

    const unlocked = buildBundle({
      ...common,
      project: { ...projectBase, is_share_gate_pending: false },
    });
    const unlockedSession = (unlocked.files as Json)["session.json"] as Json;
    expect(unlockedSession.qr).toBeDefined();
    expect(unlockedSession.guide).toBeDefined();
    expect((unlockedSession.host as Json).qrAvailable).toBe(true);
  });
});
