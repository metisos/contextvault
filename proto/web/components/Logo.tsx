// Context Vault wordmark logo — a dark ink-gradient tile with a serif "cv".
// Same mark on the landing page nav, dashboard header, OrgSwitcher avatar,
// auth cards, and accept-invite page. Sized per context via the `size` prop.

interface LogoProps {
  size?: number;
}

export function Logo({ size = 30 }: LogoProps) {
  // The two display sizes that show up across the app — 30 in the header /
  // landing nav, ~22 in tight contexts (chat bubble, lobby card avatars).
  // Font size scales proportionally so the serif "cv" stays well-centered.
  const fontSize = Math.round(size * 0.6);
  const radius = Math.round(size * 0.27);
  return (
    <div
      aria-label="Context Vault"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: "linear-gradient(140deg, #1a1612, #3d3531)",
        color: "#f6f3ec",
        display: "grid",
        placeItems: "center",
        fontFamily: "var(--font-instrument-serif), 'Instrument Serif', Georgia, serif",
        fontWeight: 400,
        fontSize,
        lineHeight: 1,
        flexShrink: 0,
        userSelect: "none",
      }}
    >
      cv
    </div>
  );
}
