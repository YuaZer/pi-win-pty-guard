import assert from "node:assert/strict";
import test from "node:test";
import { guardRenderer } from "../win-pty-guard.ts";

const renderer = {
  renderShell: "self",
  renderCall: (args, theme, context) => ({ args, theme, context }),
  renderResult: (result, options, theme, context) => ({ result, options, theme, context }),
};
const prefix = "\x1b[?9001h\x1b[?1004h\x1b[?25l\x1b[2J\x1b[m\x1b[H\x1b]0;PowerShell.exe\x07\x1b[?25h";

for (const name of ["exec_command", "write_stdin", "shell_command"]) {
  test(`${name}: filter only the display copies of calls and results`, () => {
    const guarded = guardRenderer(name, () => renderer);
    assert.equal(guarded.renderShell, "self");
    const args = Object.freeze({ cmd: "\x1b[?9001hhello", chars: "\x1b[A", tty: true });
    const ctx = { args, state: {} };
    const call = guarded.renderCall(args, {}, ctx);
    assert.deepEqual(call.args, { cmd: "hello", chars: "", tty: true });
    assert.equal(call.context.args, call.args);
    assert.equal(call.context.state, ctx.state);
    assert.equal(args.chars, "\x1b[A");

    const text = Object.freeze({ type: "text", text: prefix + "OK\r\n中文\t✓" });
    const image = { type: "image", data: "opaque" };
    const result = { content: [text, image], details: { sessionId: 42 } };
    for (const options of [{ isPartial: true, expanded: false }, { isPartial: false, expanded: true }]) {
      const output = guarded.renderResult(result, options, {}, ctx);
      assert.equal(output.result.content[0].text, "\x1b[mOK\r\n中文\t✓");
      assert.equal(output.result.content[1], image);
      assert.equal(output.result.details, result.details);
      assert.equal(output.options, options);
      assert.equal(output.context, ctx);
      assert.equal(result.content[0].text, prefix + "OK\r\n中文\t✓");
    }
  });
}

test("partial snapshots cannot send an unterminated control to the parent terminal", () => {
  const guarded = guardRenderer("exec_command", () => renderer);
  const render = text => guarded.renderResult({ content: [{ type: "text", text }] }).result.content[0].text;
  for (let i = 0; i <= prefix.length; i++) {
    assert.doesNotMatch(render(prefix.slice(0, i)).replaceAll("\x1b[m", ""), /[\x00-\x1f\x7f-\x9f]/);
  }
  assert.equal(render("\x1b]2;标题\x1b\\OK\x9b?9001h\x9d0;title\x9c!"), "OK!");
  assert.equal(render("\x1b[?25hHello\x1b[?9001hOK\x1b[>4;2m"), "HelloOK");
  assert.equal(render("\x1b[38;2;1;2;3mred\x1b[0m"), "\x1b[38;2;1;2;3mred\x1b[0m");
  assert.equal(render("x\x1bPpayload\x1b\\y\x1b_more\x1b\\z\x07"), "xyz");
});

test("unrelated or absent renderers are passed through", () => {
  assert.equal(guardRenderer("read", () => renderer), renderer);
  assert.equal(guardRenderer("exec_command", () => undefined), undefined);
  const callOnly = { renderCall: renderer.renderCall };
  assert.equal(guardRenderer("exec_command", () => callOnly), callOnly);
});
