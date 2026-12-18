import { Check } from "lucide-react";
import { useState } from "react";
import { ApiRequestError, useClusterAction, useReopenReport, useSetStatus } from "@sahm/api-client-react";
import { useI18n } from "../i18n";
import { subsetPartialFailureMessage } from "../lib/subsetActionError";
import { Button, ErrorBanner, Textarea } from "./ui";

export type StatusActionKind = "resolve-cluster" | "reopen-cluster" | "reopen-report";

/**
 * Button + inline confirmation for resolving / reopening a cluster or reopening one report.
 * When `reportIds` is set, only those reports are changed (each via its own API call / audit row).
 * Otherwise the whole-cluster endpoints are used, as before.
 */
export function StatusActionForm({
  kind,
  clusterId,
  reportId,
  count,
  skipped = 0,
  reportIds,
}: {
  kind: StatusActionKind;
  clusterId: string;
  reportId: string;
  /** Reports the action will change. */
  count: number;
  /** Reports in the cluster that the action leaves alone. */
  skipped?: number;
  /** Subset of report ids to change. When omitted, cluster-wide endpoints run. */
  reportIds?: readonly string[];
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [changedCount, setChangedCount] = useState<number | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [subsetError, setSubsetError] = useState<string | null>(null);
  const resolveCluster = useClusterAction("resolve");
  const reopenCluster = useClusterAction("reopen");
  const reopenReport = useReopenReport();
  const setStatus = useSetStatus();
  const mutation = kind === "resolve-cluster" ? resolveCluster : kind === "reopen-cluster" ? reopenCluster : reopenReport;

  const valid = reason.trim().length >= 3;
  const isResolve = kind === "resolve-cluster";
  const openLabel = t(isResolve ? "cl.resolve" : kind === "reopen-cluster" ? "cl.reopen" : "cl.reopenReport");
  const subset = reportIds && reportIds.length > 0 ? [...reportIds] : null;

  const close = () => {
    setOpen(false);
    setReason("");
    setChangedCount(null);
    setBusy(false);
    setSubsetError(null);
    mutation.reset();
  };

  const submit = async () => {
    if (!valid || mutation.isPending || busy) return;
    const trimmed = reason.trim();
    const options = {
      onSuccess: (r: { changedCount: number }) => {
        setDone(r.changedCount);
        close();
      },
      onError: (error: unknown) => {
        const current = error instanceof ApiRequestError && error.status === 409 ? (error.data as { currentCount?: number } | null)?.currentCount : undefined;
        setChangedCount(typeof current === "number" ? current : null);
      },
    };
    if (subset && kind !== "reopen-report") {
      setBusy(true);
      setSubsetError(null);
      let changed = 0;
      try {
        for (const id of subset) {
          if (isResolve) {
            await setStatus.mutateAsync({ id, status: "resolved", reason: trimmed });
            changed += 1;
          } else {
            const result = await reopenReport.mutateAsync({ id, reason: trimmed });
            changed += result.changedCount;
          }
        }
        setDone(changed);
        close();
      } catch (error) {
        const failedId = subset[changed] ?? subset[subset.length - 1]!;
        const message = error instanceof ApiRequestError ? error.message : "Unable to update";
        setSubsetError(subsetPartialFailureMessage(changed, subset.length, failedId.slice(0, 8), message));
        setBusy(false);
      }
      return;
    }
    if (kind === "reopen-report") reopenReport.mutate({ id: reportId, reason: trimmed }, options);
    else (isResolve ? resolveCluster : reopenCluster).mutate({ clusterId, reason: trimmed, expectedCount: count }, options);
  };

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant={isResolve ? "default" : "outline"}
          className="h-auto shrink-0 gap-2.5 px-3.5"
          disabled={count < 1}
          onClick={() => { setDone(null); setSubsetError(null); setOpen(true); }}
        >
          <span>{openLabel}</span>
          {kind !== "reopen-report" ? (
            <span className={`inline-flex min-h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${isResolve ? "bg-black/25 text-white" : "bg-primary/15 text-primary"}`}>
              {count}
            </span>
          ) : null}
        </Button>
        {done !== null && (
          <span className="inline-flex items-center gap-1 text-sm text-ink-2" role="status">
            <Check size={16} className="text-tile-green" aria-hidden /> {t("cl.done", { n: done })}
          </span>
        )}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
      className="space-y-4 rounded-xl border border-border bg-surface-2 p-4"
      aria-label={openLabel}
    >
      <div className="space-y-1.5 text-sm leading-7" role="alert">
        {kind === "reopen-report" ? (
          <p className="font-semibold">{t("cl.confirmReopenOne")}</p>
        ) : (
          <>
            <p className="font-semibold">{t(isResolve ? "cl.confirmResolve" : "cl.confirmReopen", { n: count })}</p>
            {isResolve && skipped > 0 ? <p className="text-ink-2">{t("cl.confirmResolveSkip", { m: skipped })}</p> : null}
            {!isResolve ? <p className="text-ink-2">{t("cl.confirmReopenNote")}</p> : null}
          </>
        )}
      </div>
      <label className="block text-sm">
        <span className="mb-2 block">
          <span className="block font-medium">{t("cl.reason")}</span>
          <span className="mt-1 block text-xs font-normal leading-5 text-ink-2">{t("cl.reasonNote")}</span>
        </span>
        <Textarea
          value={reason}
          maxLength={500}
          required
          autoFocus
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("cl.reasonPlaceholder")}
        />
      </label>
      {changedCount !== null && <ErrorBanner message={t("cl.changed", { n: changedCount })} />}
      {subsetError ? <ErrorBanner message={subsetError} /> : null}
      {!subsetError && (mutation.isError || setStatus.isError) && changedCount === null && <ErrorBanner message={t("cl.error")} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" className="h-auto shrink-0 gap-2.5 px-3.5" disabled={!valid || mutation.isPending || busy || changedCount !== null}>
          {mutation.isPending || busy ? t("cl.working") : kind === "reopen-report" ? openLabel : (
            <>
              <span>{t(isResolve ? "cl.confirmResolveBtn" : "cl.confirmReopenBtn")}</span>
              <span className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full bg-black/25 px-1.5 text-xs font-bold tabular-nums text-white">{count}</span>
            </>
          )}
        </Button>
        <Button type="button" variant="outline" onClick={close}>{t("common.cancel")}</Button>
        {!valid && reason.length > 0 && <span className="text-xs text-ink-2">{t("ovr.reasonShort")}</span>}
      </div>
    </form>
  );
}
