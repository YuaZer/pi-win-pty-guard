// Only the disposable test profile loads this fixture. The model is local;
// the command tool, Windows PowerShell, PTYs, Pi renderer and editor are real.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import registerCommands from "./node_modules/pi-openai-codex-compat/extensions/openai-codex-compat/command-tools.ts";

export default function (pi: ExtensionAPI) {
  if (process.env.PI_PTY_PROBE !== "isolated" || process.cwd() !== process.env.PI_CODING_AGENT_DIR) return;
  const mark = (message: string) => appendFileSync(join(process.cwd(), "trace"), message + "\n");
  registerCommands(pi);
  let first = true;
  pi.registerProvider("pty-probe", {
    name: "Local TUI test",
    api: "pty-probe",
    baseUrl: "http://127.0.0.1:1",
    apiKey: "offline",
    models: [{
      id: "mock", name: "mock", input: ["text"], reasoning: false, contextWindow: 65536,
      maxTokens: 1024, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }],
    streamSimple(model) {
      const stream = createAssistantMessageEventStream();
      const call = first;
      first = false;
      const msg: AssistantMessage = {
        role: "assistant", api: model.api, model: model.id, provider: model.provider,
        timestamp: Date.now(), stopReason: call ? "toolUse" : "stop",
        content: call ? [{
          type: "toolCall", name: "exec_command", id: "test001",
          arguments: {
            cmd: "Write-Output ('PTY' + 'PAYLOAD'); Start-Sleep -Milliseconds 550",
            shell: "powershell.exe", workdir: process.cwd(), tty: true, login: false,
          },
        }] : [{ type: "text", text: "finished" }],
        usage: {
          input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      stream.push({ type: "start", partial: msg });
      stream.push({ type: "done", reason: call ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });
  pi.on("session_start", (event, ctx) => {
    mark(event.reason);
    ctx.ui.onTerminalInput(key => {
      if (/^\x1b\[8;[\d;]+_$/.test(key)) mark("win32-BS");
      if (/^\x1b\[13;[\d;]+_$/.test(key)) mark("win32-CR");
      if (key === "\r") mark("CR");
      if (key === "\x7f" || key === "\b") mark("BS");
    });
  });
  pi.registerCommand("probe-mode", {
    handler: async (_args, ctx) => {
      ctx.ui.setEditorText("ab");
      ctx.ui.setTitle("test-foreign-title");
      process.stdout.write("\x1b[?9001h");
      mark("foreign-mode");
    },
  });
  pi.on("input", event => {
    if (event.text === "start-test") return;
    mark(event.text === "ac" ? "submitted-ac" : "unexpected-submit");
    return { action: "handled" };
  });
  pi.on("tool_execution_update", event => {
    const block = event.partialResult.content[0];
    if (block?.type === "text" && block.text.includes("\x1b[?9001h")) mark("raw-pty-update");
  });
  pi.on("tool_execution_end", event => {
    const block = event.result.content[0];
    mark(block?.type === "text" && block.text.includes("PTYPAYLOAD") ? "command-ok" : "command-error");
  });
  pi.on("agent_settled", () => mark("settled"));
}
