# Pi Win PTY Guard

[English](README.en.md) · [扩展源码](win-pty-guard.ts) · [回归测试](test/windows/verify.mjs) · [MIT](LICENSE)

在 Windows 上使用 [Pi](https://github.com/earendil-works/pi) 时，执行一条命令后，终端标签突然变成 `powershell.exe`，**Backspace 删不掉字，Enter 也发不出消息**？如果命令是通过 Windows 伪终端（ConPTY）运行的，可能是子终端的控制指令被外层终端再次执行了。

这个扩展在 Pi 显示命令输出前过滤这些指令。它不禁用 PowerShell，不关闭交互式命令，也不重新绑定按键。

## 安装

在 PowerShell 中运行（不是在 Pi 对话框里）：

```powershell
pi install git:github.com/YuaZer/pi-win-pty-guard
```

新开的 Pi 会自动加载。已有会话等本轮任务结束后输入 `/reload`。如果已手动安装过 `~/.pi/agent/extensions/win-pty-guard.ts`，请只保留一种安装方式，避免重复注册。

| 场景 | 操作 |
| --- | --- |
| 临时试用，不改配置 | `pi -e git:github.com/YuaZer/pi-win-pty-guard` |
| 已加载扩展，想手动恢复输入和标题 | 在 Pi 中输入 `/fix-terminal` |
| 旧终端已无法回车，尚未加载扩展 | 在新终端安装，在原项目目录运行 `pi -r`，选择原会话。先确认旧任务已结束，避免两个实例同时操作同一会话 |
| 卸载 | `pi remove git:github.com/YuaZer/pi-win-pty-guard`，然后重启 Pi 或 `/reload` |

**适用范围：** 原生 Windows、支持 `pi.registerToolRenderer` 的 Pi。已验证 Pi `1.10.0`、Node.js `24.18.0`、Windows PowerShell `5.1`。扩展无额外运行时依赖，在 WSL、Linux 和 macOS 中不启用。它不处理 IDE 截获快捷键、窗口失焦、进程退出或输入法冲突。

## 为什么标题和按键会一起出问题？

最初的现象出现在 JetBrains 内置终端。问题并不是 Pi 退出了，也不是改标题本身导致了键盘故障。**同一段输出里有两条不同的指令。**

| 子终端输出（转义写法） | 外层终端执行后 |
| --- | --- |
| `\x1b]0;…powershell.exe\x07`（OSC 0） | 标签标题被改成子进程的标题 |
| `\x1b[?9001h`（CSI 私有模式 9001） | 启用 Win32 输入模式，按键变成包含虚拟键码、扫描码、按下或释放状态等字段的记录 |

例如，编辑器通常收到 `\r` 表示回车。切换后，测试中收到的是 `\x1b[13;28;13;1;0;1_`，后面还跟着一条释放记录。Pi 仍能刷新 `Working`，但无法按原来的格式识别回车和退格。重命名标签并不能恢复输入。

在可复现的路径中，[pi-openai-codex-compat 的命令渲染器](https://github.com/2h2d-co/pi-openai-codex-compat/blob/v0.0.44/extensions/openai-codex-compat/command-render.ts) 将 `exec_command`（`tty: true`）捕获的文本直接用于显示。即使最终结果折叠了第一行，**第一次流式刷新就可能已经改变了外层终端**。普通的非 PTY 命令不一定会触发。原生 Pi 在正常模式启动时也不会无故切换输入协议；但如果启动时已经继承了这种模式，禁用扩展的 `pi -ne` 同样会受影响。

上游跟踪：[earendil-works/pi#13115](https://github.com/earendil-works/pi/issues/13115)。这个报告用禁用所有扩展的 Pi 验证了**继承错误输入模式**的问题，和第三方渲染器**触发模式切换**是两个不同环节。

## 扩展做了什么？

1. **预防。** 包装 `exec_command`、`write_stdin`、`shell_command` 的现有渲染器。过滤显示副本里的改标题、切换模式、移动光标和清屏等指令，保留常见的数字 SGR 颜色、中文、制表符和换行。流式输出、展开结果、重载历史都经过同一处理。
2. **恢复。** 在 Windows 交互式会话启动或重载时关闭 Win32 输入模式。如果其他组件再次开启该模式，检测到完整的 Win32 键盘记录后会尝试恢复输入与 Pi 标题，并提示检查草稿。**触发恢复的按键不会自动重放**，避免误发消息；请重新按一次。
3. **不改变命令。** 不修改实际执行参数、发送给子进程的按键、模型收到的结果或原始日志。扩展不保存按键，不发起网络请求，也不修改 Pi 或其他扩展的安装文件。

这是一项针对特定输出路径的兼容修复，不是通用终端模拟器，也不会过滤其他扩展直接写入标准输出的所有内容。

## 验证与复现

快速检查：在 Pi 中输入 `ab`，按退格，再输入 `c`，编辑框应为 `ac`。要验证回车且不向模型发送消息，可以输入 `/quix`，按退格，输入 `t` 并回车，Pi 应正常执行 `/quit`。这会退出当前会话，请先等任务结束。

克隆仓库后，Node.js 22.19+ 可直接运行渲染测试，无需安装依赖：

```powershell
npm test
```

Windows 集成测试使用临时配置、独立 ConPTY、本地模拟模型和真实 PowerShell。依赖仅安装到 `test/windows`，不会读取正常会话或调用付费模型：

```powershell
npm ci --prefix test/windows --ignore-scripts
node test/windows/verify.mjs --baseline
node test/windows/verify.mjs
```

| 参数 | 测试条件 | 预期结果 |
| --- | --- | --- |
| `--baseline` | 真实 Codex 命令工具，未加载修复 | 复现标题和输入模式泄漏，未提交 `ac` |
| 无 | 同一命令，已加载修复 | 成功提交 `ac`，并验证展开、重载、手动恢复和草稿保护 |
| `--bare` | 禁用全部扩展的 Pi，正常启动 | 编辑后的 `/quit` 生效 |
| `--bare --baseline` | 禁用全部扩展，父终端预先开启模式 9001 | 编辑后的 `/quit` 不生效 |
| `--bare --recover` | 同样的初始模式，仅加载本扩展 | 编辑后的 `/quit` 生效 |

每种测试都可附加 `--regular`，默认使用全屏模式。`--baseline` **成功复现故障时**测试才通过。固定依赖为 Pi `1.10.0`、`pi-openai-codex-compat` `0.0.44`、`node-pty` `1.2.0-beta.19`。测试在独立的 Windows 伪终端中运行，不需要打开 JetBrains IDE。

## 反馈

请在 [Issues](https://github.com/YuaZer/pi-win-pty-guard/issues) 提供 Pi 版本、终端名称、使用的命令工具、是否启用 `tty`，以及安装前后的按键表现。不要直接上传完整会话、含凭据的命令或未脱敏日志。
