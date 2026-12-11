// Headless Chrome for the review checks: a preflight that says, as a typed problem, why Chrome cannot start here, and
// a browser session for any number of pages (app/check.ts loads every run of a page in one), whose closes cannot hang.
//
//   const chrome = await openChrome();               // throws ChromeUnavailable (problem.kind says why)
//   const { page, close } = await chrome.page({ dark: true });
//   ...
//   await chrome.close();
import { release } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright-core";

const skill = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Why Chrome cannot run the checks: the sandbox stops it, playwright-core is not installed, or Chrome failed to start. */
export interface ChromeProblem {
  kind: "sandbox" | "playwright-missing" | "launch-failed";
  message: string;
}

export class ChromeUnavailable extends Error {
  readonly problem: ChromeProblem;
  constructor(problem: ChromeProblem) {
    super(problem.message);
    this.name = "ChromeUnavailable";
    this.problem = problem;
  }
}

/** What stops Chrome from starting here, known before trying it, or null. macOS 26 (Darwin 25) and later abort Chrome,
 *  headless too, when it cannot reach LaunchServices, as inside the Codex sandbox. */
export function chromePreflight(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, osRelease = release()): ChromeProblem | null {
  if (platform === "darwin" && env.CODEX_SANDBOX === "seatbelt" && Number.parseInt(osRelease, 10) >= 25) {
    return {
      kind: "sandbox",
      message: "Chrome cannot start inside the Codex sandbox on this version of macOS. Run this command with per-command approval outside the sandbox or from macOS Terminal.",
    };
  }
  return null;
}

/** Waits for Chrome to finish closing something, at most `ms`. Chrome that does not close in time is left running for
 *  Playwright to kill when this process exits, so a stuck close cannot hang a check. */
async function closeWithin(closing: Promise<unknown>, what: string, ms = 30000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((done) => (timer = setTimeout(() => done(true), ms)));
  const isLate = await Promise.race([closing.then(() => false, () => false), late]);
  clearTimeout(timer);
  if (isLate) console.error(`Chrome did not close ${what} within ${ms / 1000} s; it is closed when this process exits`);
}

export interface ChromeSession {
  /** A page in a fresh browser context (1440×900, light, by default); `close` closes both. */
  page(opts?: { width?: number; height?: number; dark?: boolean }): Promise<{ page: Page; close(): Promise<void> }>;
  close(): Promise<void>;
}

/** Starts headless Chrome once for any number of pages. */
export async function openChrome(): Promise<ChromeSession> {
  const pre = chromePreflight();
  if (pre) throw new ChromeUnavailable(pre);
  let chromium: typeof import("playwright-core").chromium;
  try {
    ({ chromium } = await import("playwright-core"));
  } catch {
    throw new ChromeUnavailable({ kind: "playwright-missing", message: `playwright-core is missing: run \`npm ci\` in ${skill}` });
  }
  let browser: Browser;
  try {
    browser = await chromium.launch({ channel: "chrome" });
  } catch (e) {
    const first = String((e as Error)?.message ?? e).split("\n")[0];
    throw new ChromeUnavailable({ kind: "launch-failed", message: `Chrome did not start: ${first}` });
  }
  return {
    async page({ width = 1440, height = 900, dark = false } = {}) {
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? "dark" : "light" });
      return { page: await ctx.newPage(), close: () => closeWithin(ctx.close(), "a page") };
    },
    close: () => closeWithin(browser.close(), "the browser"),
  };
}

/** For command-line tools: the session, or the reason Chrome is unavailable printed and exit code 2. */
export async function openChromeOrExit(): Promise<ChromeSession> {
  try {
    return await openChrome();
  } catch (e) {
    if (!(e instanceof ChromeUnavailable)) throw e;
    console.error(e.message);
    process.exit(2);
  }
}
