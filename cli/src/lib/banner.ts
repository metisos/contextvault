import chalk from "chalk";

const VERSION = "0.6.1";

// ASCII wordmark rendered with Unicode block glyphs. Two-color: copper accent
// on the letters, muted gray on the rules. Designed for ~80-column terminals.
const LINES = [
  "  ██████╗   ██████╗ ███╗   ██╗████████╗███████╗██╗  ██╗████████╗",
  " ██╔════╝  ██╔═══██╗████╗  ██║╚══██╔══╝██╔════╝╚██╗██╔╝╚══██╔══╝",
  " ██║       ██║   ██║██╔██╗ ██║   ██║   █████╗   ╚███╔╝    ██║   ",
  " ██║       ██║   ██║██║╚██╗██║   ██║   ██╔══╝   ██╔██╗    ██║   ",
  " ╚██████╗  ╚██████╔╝██║ ╚████║   ██║   ███████╗██╔╝ ██╗   ██║   ",
  "  ╚═════╝   ╚═════╝ ╚═╝  ╚═══╝   ╚═╝   ╚══════╝╚═╝  ╚═╝   ╚═╝   ",
  "                                                                ",
  "          ██╗   ██╗ █████╗ ██╗   ██╗██╗  ████████╗              ",
  "          ██║   ██║██╔══██╗██║   ██║██║  ╚══██╔══╝              ",
  "          ██║   ██║███████║██║   ██║██║     ██║                 ",
  "          ╚██╗ ██╔╝██╔══██║██║   ██║██║     ██║                 ",
  "           ╚████╔╝ ██║  ██║╚██████╔╝███████╗██║                 ",
  "            ╚═══╝  ╚═╝  ╚═╝ ╚═════╝ ╚══════╝╚═╝                 ",
];

export function printBanner(): void {
  const rule = chalk.gray("─".repeat(64));
  console.log("");
  console.log(rule);
  for (const l of LINES) {
    console.log(chalk.hex("#c89b6a")(l));
  }
  console.log(rule);
  const subtitle = chalk.gray("  the context platform for the agent-native enterprise");
  const version = chalk.gray(`  cli v${VERSION}`);
  console.log(subtitle);
  console.log(version);
  console.log("");
}
