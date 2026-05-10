"use client";

import { AuthProvider } from "@/contexts/AuthContext";
import { ThemeProvider } from "@/lib/theme";

// Single client wrapper around the providers the whole tree needs. Lets the
// root layout stay a server component while still mounting client context.
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <AuthProvider>{children}</AuthProvider>
    </ThemeProvider>
  );
}
