import { useState } from "react";
import { ApiRequestError } from "@sahm/api-client-react";
import { useAuth } from "../auth";
import { LanguageSwitch } from "../components/Switches";
import { Button, Card, ErrorBanner, Input, Label } from "../components/ui";
import { useI18n } from "../i18n";

function Cloud({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 640 200" fill="currentColor">
      <ellipse cx="150" cy="128" rx="120" ry="52" />
      <ellipse cx="280" cy="104" rx="110" ry="64" />
      <ellipse cx="410" cy="122" rx="130" ry="54" />
      <ellipse cx="520" cy="136" rx="90" ry="40" />
    </svg>
  );
}

export function Login() {
  const { t } = useI18n();
  const { signIn, expired } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err instanceof ApiRequestError && err.status !== 0 ? err.message : t("login.unreachable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-sky relative grid min-h-full place-items-center overflow-hidden p-4">
      <div className="login-weather" aria-hidden>
        <Cloud className="login-cloud login-cloud-a" />
        <Cloud className="login-cloud login-cloud-b" />
        <Cloud className="login-cloud login-cloud-c login-cloud-storm" />
        <div className="login-rain" />
        <div className="login-flash" />
      </div>
      <div className="relative z-10 w-full max-w-sm">
        <div className="mb-4 flex justify-end">
          <div className="rounded-lg bg-white/80 shadow-sm backdrop-blur dark:bg-surface/80">
            <LanguageSwitch />
          </div>
        </div>
        <div className="mb-5 w-full">
          <div className="flex w-full min-w-0 items-center justify-center rounded-2xl bg-white px-6 py-5 text-center shadow-[0_12px_32px_rgb(19_32_44/0.10)] ring-1 ring-black/5">
            <img
              src="/sahm-logo.png"
              alt={t("login.logoAlt")}
              width={1114}
              height={537}
              className="mx-auto block h-auto w-full min-w-0 max-w-[15.5rem] object-contain"
            />
          </div>
        </div>
        <Card className="overflow-hidden rounded-3xl border-white/90 bg-white/92 shadow-[0_24px_60px_rgb(19_32_44/0.12),inset_0_1px_0_rgb(255_255_255/0.95)] backdrop-blur-xl dark:border-white/10 dark:bg-surface/92">
          <form onSubmit={submit} className="space-y-5 px-7 py-7">
            <div>
              <span className="mb-3 block h-0.5 w-10 rounded-full bg-[var(--accent-scarlet)]" aria-hidden />
              <h1 className="text-[1.35rem] font-bold leading-tight tracking-tight">{t("login.title")}</h1>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{t("login.lead")}</p>
            </div>
            {expired && !error && <p role="status" className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm">{t("login.expired")}</p>}
            {error && <ErrorBanner message={error} />}
            <Label className="block text-[13px] font-semibold text-ink-2">
              {t("login.email")}
              <Input className="mt-1.5 h-11 rounded-xl border-line bg-white px-3.5 shadow-none dark:bg-surface" type="email" autoComplete="username" required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Label>
            <Label className="block text-[13px] font-semibold text-ink-2">
              {t("login.password")}
              <Input className="mt-1.5 h-11 rounded-xl border-line bg-white px-3.5 shadow-none dark:bg-surface" type="password" autoComplete="current-password" required dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Label>
            <Button type="submit" disabled={busy} className="mt-1 h-11 w-full rounded-xl text-[15px] shadow-[0_8px_18px_rgb(33_80_126/0.28)]">
              {busy ? t("login.busy") : t("login.submit")}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
