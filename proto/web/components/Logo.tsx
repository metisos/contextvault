// The "CV" mark from the design handoff. SVG so it inherits the accent color.
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-label="Context Vault">
      <rect
        x="0.5"
        y="0.5"
        width="21"
        height="21"
        rx="4"
        fill="var(--bg-2)"
        stroke="var(--accent)"
        strokeWidth="1.2"
      />
      <text
        x="11"
        y="14.5"
        textAnchor="middle"
        fontFamily="var(--font-mono)"
        fontSize="10.5"
        fontWeight="700"
        fill="var(--accent)"
        letterSpacing="-0.5"
      >
        CV
      </text>
    </svg>
  );
}
