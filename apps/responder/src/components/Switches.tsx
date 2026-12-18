import { Focus, Moon, Sun } from "lucide-react";
import { useI18n } from "../i18n";

const seg = "grid h-full place-items-center text-sm font-semibold";
const on = "bg-tile-navy text-white";
const off = "text-ink-2 hover:bg-surface-2 hover:text-ink";

/** Language only. Each button is named after the language it selects and shows which one is active. */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div role="group" aria-label={t("lang.label")} className="inline-flex h-9 overflow-hidden rounded-lg border border-line" style={{ direction: "ltr" }}>
      <button type="button" lang="en" aria-label="English" aria-pressed={lang === "en"} onClick={() => setLang("en")} className={`${seg} w-24 ${lang === "en" ? on : off}`}>
        English
      </button>
      <button type="button" lang="ar" aria-label="العربية" aria-pressed={lang === "ar"} onClick={() => setLang("ar")} className={`${seg} w-24 border-s border-line ${lang === "ar" ? on : off}`}>
        العربية
      </button>
    </div>
  );
}

/** Theme only: light or dark. Does not touch the language. */
export function ThemeSwitch({ dark, setDark }: { dark: boolean; setDark: (dark: boolean) => void }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("theme.label")} className="inline-flex h-9 overflow-hidden rounded-lg border border-line" style={{ direction: "ltr" }}>
      <button type="button" aria-label={t("theme.light")} title={t("theme.light")} aria-pressed={!dark} onClick={() => setDark(false)} className={`${seg} w-9 ${!dark ? on : off}`}>
        <Sun size={16} aria-hidden />
      </button>
      <button type="button" aria-label={t("theme.dark")} title={t("theme.dark")} aria-pressed={dark} onClick={() => setDark(true)} className={`${seg} w-9 border-s border-line ${dark ? on : off}`}>
        <Moon size={16} aria-hidden />
      </button>
    </div>
  );
}

/** Field Focus: low-bandwidth / high-contrast mode for field ops rooms. */
export function FieldFocusSwitch({ on: active, setOn }: { on: boolean; setOn: (on: boolean) => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={t("field.label")}
      title={t("field.hint")}
      onClick={() => setOn(!active)}
      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-semibold transition-colors ${
        active
          ? "border-[var(--accent-scarlet)] bg-[var(--accent-scarlet)] text-white shadow-sm hover:brightness-110"
          : "border-[color-mix(in_srgb,var(--accent-scarlet)_55%,var(--line))] text-[var(--accent-scarlet)] hover:bg-[color-mix(in_srgb,var(--accent-scarlet)_12%,transparent)] hover:text-[var(--accent-scarlet)]"
      }`}
    >
      <Focus size={16} aria-hidden />
      <span className="hidden sm:inline">{t("field.short")}</span>
    </button>
  );
}
