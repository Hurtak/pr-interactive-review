import { release } from "node:os";

export function requireChromeLaunchAccess(): void {
  // macOS 26 (Darwin 25) and later abort when Chrome cannot reach LaunchServices.
  if (process.platform === "darwin" && process.env.CODEX_SANDBOX === "seatbelt" && Number.parseInt(release(), 10) >= 25) {
    console.error("Chrome cannot start inside the Codex sandbox on this version of macOS. Run this command with per-command approval outside the sandbox or from macOS Terminal.");
    process.exit(2);
  }
}
