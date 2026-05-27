import type { Metadata } from "next";
import {
  DM_Sans,
  IBM_Plex_Sans,
  Inter,
  Instrument_Serif,
  JetBrains_Mono,
} from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const ibmPlexSans = IBM_Plex_Sans({
  variable: "--font-ibm-plex-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

// Landing-page fonts — Inter for body, Instrument Serif for the editorial
// headline + display numerals. Loaded once at the root so the landing,
// auth pages, and lobby can all reach them.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://contextvault.metisos.co"),
  title: {
    default: "Context Vault — The context layer for agent-native teams",
    template: "%s · Context Vault",
  },
  description:
    "An open, self-hostable context platform for agent-native teams. Content-addressed artifacts, typed edges, full provenance, agent-scoped tokens. Apache-2.0. Built on the ContextSync open spec.",
  applicationName: "Context Vault",
  keywords: [
    "context platform",
    "AI agents",
    "RCOM",
    "context filesystem",
    "agent infrastructure",
    "knowledge graph",
    "Vertex AI",
    "Gemini",
    "ContextSync",
    "MetisOS",
  ],
  authors: [{ name: "Metis Analytics", url: "https://metisos.co" }],
  openGraph: {
    type: "website",
    siteName: "Context Vault",
    title: "Context Vault — The context layer for agent-native teams",
    description:
      "Content-addressed artifacts, typed edges, full provenance, agent-scoped tokens. Open, self-hostable, built on the ContextSync spec.",
    url: "https://contextvault.metisos.co",
  },
  twitter: {
    card: "summary",
    title: "Context Vault",
    description: "The context layer for the agent-native enterprise.",
  },
};

// Inline script that runs SYNCHRONOUSLY in the <head>, before React hydrates,
// so dark-mode users don't see a flash of light theme on first paint. Mirrors
// what ThemeProvider does on mount; if both run, applyToDocument's set is
// idempotent. Keep this in sync with STORAGE_KEY in lib/theme.tsx.
const THEME_BOOT_SCRIPT = `
(function() {
  try {
    var raw = localStorage.getItem("cv-theme-v1");
    if (!raw) return;
    var p = JSON.parse(raw);
    var root = document.documentElement;
    if (p && p.mode) root.setAttribute("data-theme", p.mode);
    if (p && p.accent) root.setAttribute("data-accent", p.accent);
    if (p && p.density) root.setAttribute("data-density", p.density);
    if (p && p.font === "plex") root.setAttribute("data-font", "plex");
  } catch (_) { /* ignore */ }
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      // The pre-hydration boot script + ThemeProvider both write data-theme /
      // data-accent / data-density onto <html>. The server can't know the
      // user's stored preference, so its rendered <html> has no such attrs.
      // suppressHydrationWarning tells React this element's attrs are
      // intentionally client-controlled — no diff warning.
      suppressHydrationWarning
      className={`${dmSans.variable} ${jetbrainsMono.variable} ${ibmPlexSans.variable} ${inter.variable} ${instrumentSerif.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
