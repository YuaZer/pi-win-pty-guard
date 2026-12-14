# Pi Win PTY Guard

[中文](README.md) · [Source](win-pty-guard.ts) · [Windows tests](test/windows/verify.mjs) · [MIT](LICENSE)

After a command runs, the tab title switches to `powershell.exe`. [Pi](https://github.com/earendil-works/pi) still shows progress, but Backspace no longer deletes text and Enter no longer submits. This Windows extension prevents captured ConPTY output from changing Pi's own terminal mode.

## Install

Run in PowerShell, outside Pi:

```powershell
pi install git:github.com/YuaZer/pi-win-pty-guard
```

Restart Pi or run `/reload` after the current turn. Use only one copy: do not install the package alongside a manually copied `win-pty-guard.ts`.

- **Try once:** `pi -e git:github.com/YuaZer/pi-win-pty-guard`
- **Reset input and title manually:** `/fix-terminal` inside Pi.
- **Already stuck before installing?** Install from a new tab, then run `pi -r` in the original project directory. Wait for the previous task to stop before resuming the same session.
- **Uninstall:** `pi remove git:github.com/YuaZer/pi-win-pty-guard`, then restart or `/reload`.

Requires native Windows and a Pi version with `pi.registerToolRenderer`. Tested with Pi 1.10.0, Node.js 24.18.0 and Windows PowerShell 5.1. No extra runtime dependencies. Inactive on Linux, WSL and macOS. Recovery notifications are in Chinese.

## What actually broke?

The tab title and the keyboard are two separate effects of replaying the same child terminal transcript. In the [Codex compatibility extension's command renderer](https://github.com/2h2d-co/pi-openai-codex-compat/blob/v0.0.44/extensions/openai-codex-compat/command-render.ts), a live `exec_command` result with `tty: true` can include:

| Escaped output | Effect if replayed in the parent |
| --- | --- |
| `\x1b]0;…powershell.exe\x07` | OSC 0 overwrites the tab title. |
| `\x1b[?9001h` | Switches on Win32 input mode. Instead of `\r`, Enter can arrive as `\x1b[13;28;13;1;0;1_` followed by a release event. |

Pi's editor does not treat those records as normal keys. Renaming the tab does not change the input protocol. A single partial update is enough to cause this, even when the final preview no longer contains the first line. This was first observed in a JetBrains terminal, not on every PowerShell invocation. Stock Pi starts normally in a clean terminal but can also inherit the wrong mode from its parent.

Upstream report: [earendil-works/pi#13115](https://github.com/earendil-works/pi/issues/13115) isolates the inherited-mode problem in `pi -ne`, separately from the third-party renderer that triggered the original switch.

## Behavior and limits

- Wraps the existing renderers for `exec_command`, `write_stdin` and `shell_command`. Removes terminal controls from display copies of calls, streamed results and restored history. Preserves common numeric SGR colors, Unicode, tabs and line breaks.
- Disables Win32 input mode when the interactive session starts or reloads. If another component enables it again, the first recognized Win32 key record triggers recovery. **Check the draft and press the key again.** The extension never synthesizes an Enter or replays key releases.
- Leaves the actual command, PTY input, model-visible result and raw logs intact. No keystroke logging, network calls or patches to installed packages.

This is not a terminal emulator or a general filter on stdout. It cannot fix IDE shortcut interception, lost focus or an exited process.

## Reproduce without using a real session

Run `npm test` from the clone with Node.js 22.19+ for the dependency-free renderer tests. The optional Windows suite uses disposable PTYs, an offline model stub, real PowerShell and the published command tool. It installs dependencies only under `test/windows`.

```powershell
npm ci --prefix test/windows --ignore-scripts
node test/windows/verify.mjs --baseline
node test/windows/verify.mjs
```

| Arguments | Expected result |
| --- | --- |
| `--baseline` | Reproduces the leak: Win32 records, no submission after `ab`, Backspace, `c`, Enter. |
| None | Submits `ac`. Also checks expansion, reload, manual reset and draft preservation. |
| `--bare` | Stock `pi -ne` accepts `/quix`, Backspace, `t`, Enter and exits. |
| `--bare --baseline` | Same stock Pi, but the parent enables mode 9001 first. Edited `/quit` does not work. |
| `--bare --recover` | Same inherited mode, only this guard loaded. Edited `/quit` works. |

Append `--regular` for regular mode instead of fullscreen. The baseline checks pass **when the failure is reproduced**. The fixture pins Pi 1.10.0, `pi-openai-codex-compat` 0.0.44 and `node-pty` 1.2.0-beta.19. It does not automate an IDE or use paid model calls.

When [reporting a problem](https://github.com/YuaZer/pi-win-pty-guard/issues), include the Pi version, terminal, command tool, `tty` setting and whether the issue persists with the guard. Do not post private transcripts or credentials.
