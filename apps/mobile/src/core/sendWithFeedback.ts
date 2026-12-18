import type { createSendGuard } from "./sendGuard";
import { hapticError, hapticSuccess, type HapticEngine } from "./haptics";

export type SendOutcome = "skipped" | "blocked" | "saved" | "failed";

type Guard = ReturnType<typeof createSendGuard>;

/**
 * Single-flight send with haptic side effects. The guard is entered first.
 * Haptics are scheduled without awaiting so a broken vibrator cannot delay or
 * abort the real save.
 */
export async function runGuardedSend(options: {
  guard: Guard;
  canSubmit: boolean;
  /** The real work (build + SQLite insert). Must not depend on haptics. */
  save: () => Promise<void>;
  haptics?: HapticEngine;
}): Promise<SendOutcome> {
  const result = await options.guard.run(async (): Promise<"blocked" | "saved" | "failed"> => {
    if (!options.canSubmit) {
      hapticError(options.haptics);
      return "blocked";
    }
    try {
      await options.save();
    } catch {
      hapticError(options.haptics);
      return "failed";
    }
    hapticSuccess(options.haptics);
    return "saved";
  });
  return result.ran ? result.value : "skipped";
}
