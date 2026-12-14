// Drive a disposable Pi, never the terminal running this test.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node-pty";

assert.equal(process.platform, "win32", "This integration test requires Windows ConPTY");
const baseline = process.argv.includes("--baseline");
const bare = process.argv.includes("--bare");
const recover = process.argv.includes("--recover");
assert(!recover || (bare && !baseline), "Use --recover with --bare and without --baseline");
const mode = process.argv.includes("--regular") ? "regular" : "fullscreen";
const cli = join(import.meta.dirname, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
const extension = resolve(import.meta.dirname, "../../win-pty-guard.ts");
const profile = mkdtempSync(join(tmpdir(), "pi-pty-regression-"));
const read = name => existsSync(join(profile, name)) ? readFileSync(join(profile, name), "utf8") : "";
const events = () => read("trace").trim().split("\n");
const countSubmits = () => events().filter(s => s === "submitted-ac").length;
const flags = ["--offline", "--no-session", "--no-approve", "-ne", "--no-context-files",
  "--no-themes", "--no-skills", "--no-prompt-templates", "--tui-mode", mode, "--use-theme", "dark"];
const toolArgs = [cli, ...flags, "-e", join(import.meta.dirname, "probe.ts"),
  ...(baseline ? [] : ["-e", extension]), "--model", "pty-probe/mock", "start-test"];
// A second control runs stock `pi -ne` with no fixture. Simulate a parent that
// left Win32 input mode active, without ever sending that mode to the user's terminal.
const setup = baseline || recover ? "[Console]::Write(([string][char]27) + '[?9001h'); " : "";
const loadGuard = recover ? " -e $env:PROBE_GUARD" : "";
const bareArgs = ["-NoProfile", "-NoLogo", "-Command",
  `${setup}& $env:PROBE_NODE $env:PROBE_PI ${flags.join(" ")}${loadGuard}; exit $LASTEXITCODE`];
const term = spawn(bare ? "powershell.exe" : process.execPath, bare ? bareArgs : toolArgs, {
  cols: 120, rows: 40, cwd: profile,
  env: {
    ...process.env, PI_OFFLINE: "1", PI_CODING_AGENT_DIR: profile, PI_PTY_PROBE: "isolated",
    PI_TUI_WRITE_LOG: join(profile, "render"), TERM: "xterm-256color",
    PROBE_NODE: process.execPath, PROBE_PI: cli, PROBE_GUARD: extension,
  },
});
let exited = false;
let status;
term.onData(() => {}); // Drain, never replay the child's output.
const exit = new Promise(done => term.onExit(({ exitCode }) => {
  status = exitCode;
  exited = true;
  done();
}));

async function until(check, what, ms = 15000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (exited || Date.now() > end) throw new Error(`Missing ${what}: ${JSON.stringify(events())}`);
    await delay(40);
  }
}

async function edit() {
  for (const key of ["ab", "\x7f", "c", "\r"]) {
    term.write(key);
    await delay(70);
  }
}

async function checkBare() {
  await until(() => read("render").length > 0, "stock Pi TUI");
  await delay(900);
  term.write("/quix");
  await delay(100);
  assert(!exited, "Pi exited before the test");
  term.write("\x7ft\r"); // Backspace + t + Enter should invoke /quit.
  await Promise.race([exit, delay(3000)]);
  assert.equal(exited, !baseline, "unexpected /quit behavior in bare Pi");
  if (exited) assert.equal(status, 0);
  console.log(`pi -ne (${mode}): inherited Win32 input=${Boolean(setup)}, guard=${recover}, edited /quit worked=${exited}`);
}

async function checkTool() {
  await until(() => events().includes("settled"), "test turn");
  await delay(180);
  await edit();
  await delay(300);
  const hasMode = () => read("render").includes("\x1b[?9001h");
  const hasTitle = () => /\x1b\]0;[^\x07]*powershell\.exe/i.test(read("render"));
  console.log({ mode, baseline, win32: hasMode(), title: hasTitle(), events: events() });
  assert(events().includes("command-ok") && events().includes("raw-pty-update"));
  assert.equal(hasMode(), baseline);
  assert.equal(hasTitle(), baseline);
  assert(read("render").includes("PTYPAYLOAD"));
  if (baseline) {
    assert(events().includes("win32-BS") && events().includes("win32-CR"));
    assert.equal(countSubmits(), 0);
    console.log("REPRODUCED: Windows records instead of Backspace and Enter");
    return;
  }
  assert(events().includes("BS") && events().includes("CR"));
  assert.equal(countSubmits(), 1);
  term.write("\x0f"); // expand: render the original result again
  await delay(200);
  term.write("/reload\r");
  await until(() => events().includes("reload"), "/reload");
  await delay(300);
  await edit();
  await until(() => countSubmits() === 2, "post-reload edit", 3000);
  assert(!hasMode() && !hasTitle());
  term.write("/fix-terminal\r");
  await until(() => read("render").includes("已重置 Windows"), "manual reset");
  term.write("/probe-mode\r");
  await until(() => events().includes("foreign-mode"), "simulated external mode change");
  await delay(120);
  term.write("\r");
  await until(() => read("render").includes("已恢复终端输入"), "automatic recovery", 3000);
  await delay(180);
  assert(!events().includes("unexpected-submit"), "recovery must not submit the draft");
  term.write("\x7fc\r");
  await until(() => countSubmits() === 3, "post-recovery edit", 3000);
  console.log("PASS: streaming, editing, expand, /reload, /fix-terminal, recovery with unsent draft");
}

try {
  if (bare) await checkBare();
  else await checkTool();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (!exited) term.kill();
  await Promise.race([exit, delay(2500)]);
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  // Some node-pty versions retain a Windows I/O worker after the PTY exits.
  process.exit(process.exitCode ?? 0);
}
