import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSendGuard } from "../src/core/sendGuard";
import {
  hapticError,
  hapticLight,
  hapticSuccess,
  setHapticEngine,
  type HapticEngine,
} from "../src/core/haptics";
import { runGuardedSend } from "../src/core/sendWithFeedback";

afterEach(() => setHapticEngine(null));

function recordingEngine(log: string[], failOn?: Partial<Record<"light" | "success" | "error", boolean>>): HapticEngine {
  return {
    impactLight: async () => {
      if (failOn?.light) throw new Error("no vibrator");
      log.push("light");
    },
    notifySuccess: async () => {
      if (failOn?.success) throw new Error("no vibrator");
      log.push("success");
    },
    notifyError: async () => {
      if (failOn?.error) throw new Error("no vibrator");
      log.push("error");
    },
  };
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("haptics are fire-and-forget and never throw to the caller", () => {
  it("records light / success / error when the engine works", async () => {
    const log: string[] = [];
    const engine = recordingEngine(log);
    hapticLight(engine);
    hapticSuccess(engine);
    hapticError(engine);
    await flush();
    assert.deepEqual(log, ["light", "success", "error"]);
  });

  it("swallows a rejecting engine without throwing", async () => {
    const engine = recordingEngine([], { light: true, success: true, error: true });
    assert.doesNotThrow(() => {
      hapticLight(engine);
      hapticSuccess(engine);
      hapticError(engine);
    });
    await flush();
  });
});

describe("runGuardedSend", () => {
  it("takes the send guard before save, and skips a second call in the same tick", async () => {
    const guard = createSendGuard();
    let saves = 0;
    const save = async () => {
      await new Promise((r) => setTimeout(r, 5));
      saves += 1;
    };
    const [a, b] = await Promise.all([
      runGuardedSend({ guard, canSubmit: true, save }),
      runGuardedSend({ guard, canSubmit: true, save }),
    ]);
    assert.equal(saves, 1);
    assert.deepEqual([a, b].sort(), ["saved", "skipped"]);
  });

  it("fires error haptic when send is blocked for missing coordinates", async () => {
    const log: string[] = [];
    let saved = false;
    const outcome = await runGuardedSend({
      guard: createSendGuard(),
      canSubmit: false,
      save: async () => {
        saved = true;
      },
      haptics: recordingEngine(log),
    });
    await flush();
    assert.equal(outcome, "blocked");
    assert.equal(saved, false);
    assert.deepEqual(log, ["error"]);
  });

  it("a haptic failure does not stop submit", async () => {
    let saved = false;
    const outcome = await runGuardedSend({
      guard: createSendGuard(),
      canSubmit: true,
      save: async () => {
        saved = true;
      },
      haptics: recordingEngine([], { success: true }),
    });
    await flush();
    assert.equal(outcome, "saved");
    assert.equal(saved, true);
  });

  it("fires error haptic when save throws, without rethrowing", async () => {
    const log: string[] = [];
    const outcome = await runGuardedSend({
      guard: createSendGuard(),
      canSubmit: true,
      save: async () => {
        throw new Error("offline");
      },
      haptics: recordingEngine(log),
    });
    await flush();
    assert.equal(outcome, "failed");
    assert.deepEqual(log, ["error"]);
  });

  it("fires success haptic after a saved report", async () => {
    const log: string[] = [];
    const outcome = await runGuardedSend({
      guard: createSendGuard(),
      canSubmit: true,
      save: async () => {},
      haptics: recordingEngine(log),
    });
    await flush();
    assert.equal(outcome, "saved");
    assert.deepEqual(log, ["success"]);
  });
});
