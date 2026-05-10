// Department palette + helpers. The dashboard treats the first URI segment
// after the workspace as the "department"; colors are derived deterministically
// from the dept name so the same dept always renders the same color.

export const DEPT_PALETTE = [
  "#3ecf8e", // emerald
  "#1f6feb", // blue
  "#7c3aed", // violet
  "#d97706", // amber
  "#c89b6a", // metis
  "#dc2626", // red
  "#0891b2", // cyan
  "#db2777", // pink
  "#65a30d", // lime
];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h * 16777619) >>> 0;
  }
  return h;
}

export function deptColor(dept: string): string {
  return DEPT_PALETTE[hashStr(dept) % DEPT_PALETTE.length];
}

export function deptLabel(dept: string): string {
  return dept.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

// Stable colors for the standard typed-edge types from the spec; falls back to gray.
export const EDGE_COLORS: Record<string, string> = {
  cites: "#1f6feb",
  derives: "#7c3aed",
  supersedes: "#dc2626",
  contains: "#65a30d",
  implements: "#0891b2",
  "informed-by": "#d97706",
  "flagged-for-review": "#db2777",
};

export function edgeColor(type: string): string {
  return EDGE_COLORS[type] || "#78716c";
}

export const EDGE_DASHED = new Set(["informed-by"]);
