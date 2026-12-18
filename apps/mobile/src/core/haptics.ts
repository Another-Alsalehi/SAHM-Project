/**
 * Fire-and-forget haptics. A missing vibrator or a rejected native call must
 * never throw into UI handlers or delay submit/save.
 */

export type HapticKind = "light" | "success" | "error";

export type HapticEngine = {
  impactLight: () => void | Promise<void>;
  notifySuccess: () => void | Promise<void>;
  notifyError: () => void | Promise<void>;
};

let engine: HapticEngine | null = null;

/** Test seam — production code leaves this unset and uses expo-haptics lazily. */
export function setHapticEngine(next: HapticEngine | null) {
  engine = next;
}

async function loadDefaultEngine(): Promise<HapticEngine> {
  const Haptics = await import("expo-haptics");
  return {
    impactLight: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
    notifySuccess: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
    notifyError: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
  };
}

function run(kind: HapticKind, override?: HapticEngine): void {
  void (async () => {
    try {
      const active = override ?? engine ?? (await loadDefaultEngine());
      const task =
        kind === "light"
          ? active.impactLight()
          : kind === "success"
            ? active.notifySuccess()
            : active.notifyError();
      await task;
    } catch {
      // No vibrator / Expo Go quirk / mock throw — ignore.
    }
  })();
}

/** Light impact — hazard tile selection. Never awaited by callers. */
export function hapticLight(override?: HapticEngine): void {
  run("light", override);
}

/** Success notification — report saved and queued. Never awaited by callers. */
export function hapticSuccess(override?: HapticEngine): void {
  run("success", override);
}

/** Error notification — send blocked or failed. Never awaited by callers. */
export function hapticError(override?: HapticEngine): void {
  run("error", override);
}
