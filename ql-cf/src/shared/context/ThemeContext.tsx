import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "./useAuth";
import { ThemeContext, type Theme } from "./ThemeContextStore";

const THEME_STORAGE_PREFIX = "lynq-theme:v2";
const GLOBAL_THEME_STORAGE_KEY = `${THEME_STORAGE_PREFIX}:global`;
const THEMES: Theme[] = ["rose", "ocean", "sage", "lavender", "amber", "midnight", "monochrome"];

function readTheme(storageKey: string, legacyStorageKey: string): Theme {
  try {
    const savedTheme = window.localStorage.getItem(storageKey)
      ?? window.localStorage.getItem(legacyStorageKey);
    return THEMES.includes(savedTheme as Theme) ? savedTheme as Theme : "monochrome";
  } catch (error) {
    console.error("Unable to read the saved theme preference.", error);
    return "monochrome";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const storageKey = GLOBAL_THEME_STORAGE_KEY;
  const legacyStorageKey = `${THEME_STORAGE_PREFIX}:customer:${user?.id ?? "guest"}`;
  const [sessionThemes, setSessionThemes] = useState<Partial<Record<string, Theme>>>({});
  const theme = sessionThemes[storageKey] ?? readTheme(storageKey, legacyStorageKey);

  useEffect(() => {
    document.body.removeAttribute("data-lynq-theme");
    if (loading) return;
    try {
      if (!window.localStorage.getItem(storageKey)) {
        window.localStorage.setItem(storageKey, theme);
      }
    } catch (error) {
      console.error("Unable to migrate the saved theme preference.", error);
    }
  }, [loading, storageKey, theme]);

  useEffect(() => {
    function handleStorageChange(event: StorageEvent) {
      if (event.key === storageKey && event.newValue && THEMES.includes(event.newValue as Theme)) {
        setSessionThemes((current) => ({ ...current, [storageKey]: event.newValue as Theme }));
      }
    }

    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, [storageKey]);

  function setTheme(nextTheme: Theme) {
    try {
      window.localStorage.setItem(storageKey, nextTheme);
    } catch (error) {
      console.error("Unable to save the theme preference.", error);
    }
    setSessionThemes((current) => ({ ...current, [storageKey]: nextTheme }));
  }

  function toggleTheme() {
    const currentIndex = THEMES.indexOf(theme);
    setTheme(THEMES[(currentIndex + 1) % THEMES.length]);
  }

  return (
    <div className="lynq-app">
      <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
        {children}
      </ThemeContext.Provider>
    </div>
  );
}
