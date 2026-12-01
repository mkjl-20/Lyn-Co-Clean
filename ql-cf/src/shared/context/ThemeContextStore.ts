import { createContext } from "react";

export type Theme = "rose" | "ocean" | "sage" | "lavender" | "amber" | "midnight" | "monochrome";

export interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);
