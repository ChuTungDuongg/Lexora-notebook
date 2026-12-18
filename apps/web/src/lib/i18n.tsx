"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type Locale = "vi" | "en";

const STORAGE_KEY = "lexora_locale";

interface LocaleContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: "vi",
  setLocale: () => {},
  toggleLocale: () => {},
});

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("vi");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "vi" || saved === "en") {
        // Hydrate persisted preference on client mount without SSR mismatch.
        queueMicrotask(() => setLocaleState(saved));
      }
    } catch {
      // Ignore storage access errors in restricted browsers.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === "vi" ? "en" : "vi");
  }, [locale, setLocale]);

  return (
    <LocaleContext.Provider value={{ locale, setLocale, toggleLocale }}>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}

export function LanguageToggle({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale } = useLocale();
  return (
    <div
      role="group"
      aria-label={locale === "vi" ? "Chuyển ngôn ngữ giao diện" : "Switch interface language"}
      className={`inline-flex shrink-0 items-center rounded-full border border-border-strong bg-surface/90 p-0.5 text-xs font-medium ${
        compact ? "gap-0.5" : "gap-0.5 shadow-xs"
      }`}
    >
      <button
        type="button"
        onClick={() => setLocale("vi")}
        aria-pressed={locale === "vi"}
        className={`w-9 shrink-0 rounded-full py-1 text-center transition-colors ${
          locale === "vi"
            ? "bg-primary text-on-primary"
            : "text-ink-secondary hover:text-ink"
        }`}
      >
        VI
      </button>
      <button
        type="button"
        onClick={() => setLocale("en")}
        aria-pressed={locale === "en"}
        className={`w-9 shrink-0 rounded-full py-1 text-center transition-colors ${
          locale === "en"
            ? "bg-primary text-on-primary"
            : "text-ink-secondary hover:text-ink"
        }`}
      >
        EN
      </button>
    </div>
  );
}
