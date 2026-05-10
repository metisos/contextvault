"use client";

import { createContext, useContext, useEffect, useState, useCallback, useMemo } from "react";

// Theme tokens map 1:1 onto data-* attributes on <html>. globals.css consumes them.
export type ThemeMode = "light" | "dark";
export type Accent = "metis" | "emerald" | "blue" | "violet" | "amber";
export type Density = "compact" | "regular" | "comfy";
export type FontKey = "dm" | "plex";

export interface ThemeState {
  mode: ThemeMode;
  accent: Accent;
  density: Density;
  font: FontKey;
}

const DEFAULTS: ThemeState = { mode: "light", accent: "metis", density: "regular", font: "dm" };
const STORAGE_KEY = "cv-theme-v1";

interface ThemeContextValue extends ThemeState {
  set: <K extends keyof ThemeState>(key: K, value: ThemeState[K]) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function applyToDocument(s: ThemeState): void {
  const root = document.documentElement;
  root.setAttribute("data-theme", s.mode);
  root.setAttribute("data-accent", s.accent);
  root.setAttribute("data-density", s.density);
  if (s.font === "plex") root.setAttribute("data-font", "plex");
  else root.removeAttribute("data-font");
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ThemeState>(DEFAULTS);

  // Load from localStorage on mount. SSR-safe — only runs in the browser.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ThemeState>;
        // Hydrating from localStorage on mount — legitimate effect.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setState({ ...DEFAULTS, ...parsed });
      }
    } catch {
      /* ignore corrupted storage */
    }
  }, []);

  // Mirror state → <html> attributes whenever it changes.
  useEffect(() => {
    applyToDocument(state);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* private mode etc. — silently fail */
    }
  }, [state]);

  const set = useCallback(<K extends keyof ThemeState>(key: K, value: ThemeState[K]) => {
    setState((prev) => ({ ...prev, [key]: value }));
  }, []);

  const value = useMemo<ThemeContextValue>(() => ({ ...state, set }), [state, set]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}

export const ACCENT_LIST: Array<{ id: Accent; hex: string; label: string }> = [
  { id: "metis", hex: "#c89b6a", label: "Metis" },
  { id: "emerald", hex: "#3ecf8e", label: "Emerald" },
  { id: "blue", hex: "#1f6feb", label: "Blue" },
  { id: "violet", hex: "#7c3aed", label: "Violet" },
  { id: "amber", hex: "#d97706", label: "Amber" },
];
