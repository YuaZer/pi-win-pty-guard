/**
 * A ConPTY transcript is data, not instructions for Pi's terminal.
 * Replaying CSI ? 9001 h turns normal keys into Win32 input records.
 */
import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext, ToolRendererResolver } from "@earendil-works/pi-coding-agent";

const commands = new Set(["exec_command", "write_stdin", "shell_command"]);
// OSC (including titles), DCS, SOS, PM and APC. A snapshot may end mid-sequence.
const controlStrings = /(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c\r\n]*(?:\x07|\x1b\\|\x9c)?/g;
// CSI, other ESC sequences, then remaining C0/C1 except TAB, LF and CR.
const controls = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?|\x1b[ -/]*[0-~]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;
const style = /^\x1b\[[\d;:]*m$/;

function displayText(text: string): string {
  return text.replace(controlStrings, "").replace(controls, code => style.test(code) ? code : "");
}

// Guard rendering, not tool_result: the first live update can switch the mode
// before a final result exists. Re-rendering history needs the same protection.
export const guardRenderer: ToolRendererResolver = (name, next) => {
  const renderer = next();
  if (!commands.has(name) || !renderer?.renderResult) return renderer;

  const { renderResult, renderCall } = renderer;
  const guarded = { ...renderer };
  if (renderCall) {
    guarded.renderCall = (args, theme, ctx) => {
      if (!args || typeof args !== "object" || Array.isArray(args)) return renderCall(args, theme, ctx);
      const copy: Record<string, unknown> = { ...args };
      for (const field of ["cmd", "command", "chars", "workdir"]) {
        if (typeof copy[field] === "string") copy[field] = displayText(copy[field]);
      }
      return renderCall(copy, theme, { ...ctx, args: copy });
    };
  }
  guarded.renderResult = (result, options, theme, ctx) => {
    // Never change the PTY input, model-facing output, raw logs or session data.
    const content = result.content.map(block =>
      block.type === "text" ? { ...block, text: displayText(block.text) } : block
    );
    return renderResult({ ...result, content }, options, theme, ctx);
  };
  return guarded;
};

// Win32-input-mode: CSI VirtualKey;ScanCode;UnicodeChar;KeyDown;ControlState;RepeatCount _
const win32Key = /^\x1b\[\d+;\d+;\d+;[01];\d+;\d+_$/;
const disableWin32Input = "\x1b[?9001l";

function interactive(ctx: ExtensionContext) {
  return ctx.mode === "tui" && process.stdout.isTTY && process.stdin.isTTY;
}

function restore(ctx: ExtensionContext) {
  process.stdout.write(disableWin32Input);
  ctx.ui.setTitle(["π", ctx.sessionManager.getSessionName(), basename(ctx.cwd)].filter(Boolean).join(" - "));
}

export default function (pi: ExtensionAPI) {
  if (process.platform !== "win32") return;
  pi.registerToolRenderer(guardRenderer);

  let unsubscribe: (() => void) | undefined;
  pi.on("session_start", (_event, ctx) => {
    if (!interactive(ctx)) return;
    process.stdout.write(disableWin32Input);
    let lastReset = -Infinity;
    unsubscribe = ctx.ui.onTerminalInput(data => {
      if (!win32Key.test(data)) return;
      // Another renderer may have enabled Win32 mode. Never replay a guessed
      // Enter or key release: it could submit an unfinished draft.
      const now = performance.now();
      if (now - lastReset > 500) {
        lastReset = now;
        restore(ctx);
        ctx.ui.notify("已恢复终端输入。请检查草稿，重新按刚才的键。", "warning");
      }
      return { consume: true };
    });
  });
  pi.on("session_shutdown", () => {
    unsubscribe?.();
    unsubscribe = undefined;
  });
  pi.registerCommand("fix-terminal", {
    description: "恢复 Windows 终端键盘输入和 Pi 标题",
    handler: async (_args, ctx) => {
      if (!interactive(ctx)) return;
      restore(ctx);
      ctx.ui.notify("已重置 Windows 键盘输入模式和 Pi 标题。", "info");
    },
  });
}
