# music-ide（暂名）

给音乐制作用的 IDE：每段 Strudel 代码是时间线上的一个音频块。

改代码、拖动编排、拖入 WAV、让 AI 改一块、导出整首歌，都在自己的电脑上完成。

## 运行

需要 [Node.js](https://nodejs.org) 20 或更新的版本，以及 Chrome 或 Edge。

- **Windows：** 双击 `start.bat`，会打开示例歌。把自己的工程文件夹拖到 `start.bat` 上，就打开那个工程。拖一个空文件夹上去，会新建一首歌。
- **macOS / Linux：** `./start.sh [工程文件夹]`

## 使用

写声音：

- 双击时间线空白处，写一个新块。点一个音频块，在下面改代码，按 `Ctrl Enter` 应用。只有这一块会重新渲染。
- 同一块代码可以用在很多处，改一次全都变。想单独改其中一处，按“把这一处拆成新块”。
- 现在只有合成音色：`sbd`、`white`、`pink`、`brown`、`sine`、`triangle`、`sawtooth`、`square`、`supersaw` 等。`bd`、`hh` 这类采样音色还不能用。
- 一块最长 8 小节。要让一个声音压低另一个（`duckorbit`），两者必须写在同一块。

编排：

| 操作 | 方法 |
| --- | --- |
| 移动，换轨道 | 拖动音频块。默认对齐到拍，按住 `Shift` 对齐到十六分音符 |
| 复制 | 拖动时按住 `Ctrl` 或 `Alt`；或者按 `Ctrl D`，接在后面再来一遍 |
| 裁剪，循环 | 拖音频块的左右边缘。代码块拉长就会循环 |
| 删除 | `Delete` |
| 撤销，重做 | `Ctrl Z`，`Ctrl Shift Z`。撤销管编排，不管代码 |
| 取消正在拖的动作 | `Esc` |
| 播放，暂停 | 空格。点上方的小节数字跳转 |

让 AI 改一块：

1. 选中一个代码块，在右边说想要什么，例如“更亮一点，节奏留空一些”。
2. AI 写出草稿并试渲染，报错会自己改。下面显示它改了哪些代码。
3. 播放歌曲，用“听改前”和“听改后”来回切换。两版会调到一样响，免得响的那版显得更好听。
4. 点“接受”才写进工程。点“拒绝”，工程文件一个字节都不变。接受以后还可以“恢复改前的代码”。

第一次用时，在右边填 Claude API 密钥，在 [platform.claude.com](https://platform.claude.com) 创建，按用量付费。密钥存在用户文件夹的 `.music-ide/claude-key`，不进工程文件夹。如果设过环境变量 `ANTHROPIC_API_KEY`，或者用 `ant auth login` 登录过（[ant 的安装方法](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)），就不用填。

每次请求会把你说的话、`song.json`、选中的块和同一时段其他块的代码发给 Anthropic，AI 需要时还会读别的块。声音文件不会发出去。现在用的模型 Claude Opus 5.6 要求账号允许保留数据 30 天。

WAV 进出：

- 把 WAV 拖到时间线上。文件原样存进工程，只能移动和裁剪，声音本身不会被改动。改速度时它不会跟着变快变慢。
- “导出这一块”得到的 WAV 里带着代码，再拖回来就还是代码块，可以接着改。别的软件会把它当成普通 WAV；用别的软件重新保存以后，里面的代码可能会丢。
- “导出整首 WAV”是 24 位立体声，和播放时听到的一样。

## 工程文件夹

```
song.json          编排：速度、轨道、每块放在哪
blocks/groove.js   一块的代码
renders/groove.wav 这一块的声音，文件里也带着代码
audio/vocal.wav    拖进来的 WAV，原样保存
```

代码、速度和长度都没变时，直接用存好的 WAV，不重新渲染。

## 代码结构

| 目录 | 作用 |
| --- | --- |
| `shared/` | `song.json` 的格式和检查，带代码的 WAV |
| `server/` | 本机小服务：读写工程文件，保管密钥，把请求转给 AI。只有这台电脑能访问。换一家模型只要改 `ai.ts` |
| `room/` | 渲染间：隔离的隐藏页面，代码进，WAV 出 |
| `src/` | 界面、播放器和 AI 的草稿流程，播放器只播 WAV |

## 开发

```
npm install
npm run build
npm test            单元测试
npm run test:e2e    在真实的 Chrome 里跑一遍（用 CHROME 指定浏览器路径）
```

## 许可证

AGPL-3.0-or-later。声音由 [Strudel](https://codeberg.org/uzu/strudel) 和 superdough 生成，它们使用同一个许可证。
