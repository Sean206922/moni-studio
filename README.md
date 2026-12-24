# music-ide（暂名）

给音乐制作用的 IDE：每段 Strudel 代码是时间线上的一个音频块。

现在做到第一步“能响”：打开工程文件夹，改一块代码，在时间线上听到变化。拖动、拖入 WAV、导出和 AI 还没做。

## 运行

需要 [Node.js](https://nodejs.org) 20 或更新的版本，以及 Chrome 或 Edge。

- **Windows：** 双击 `start.bat`，会打开示例歌。把自己的工程文件夹拖到 `start.bat` 上，就打开那个工程。拖一个空文件夹上去，会新建一首歌。
- **macOS / Linux：** `./start.sh [工程文件夹]`

## 使用

- 点一个音频块，在下面改代码，按 `Ctrl Enter` 应用。只有这一块会重新渲染。
- 空格键播放和暂停，点上方的小节数字跳转。
- 现在只有合成音色：`sbd`、`white`、`pink`、`brown`、`sine`、`triangle`、`sawtooth`、`square`、`supersaw` 等。`bd`、`hh` 这类采样音色还不能用。
- 一块最长 8 小节。要让一个声音压低另一个（`duckorbit`），两者必须写在同一块。

## 工程文件夹

```
song.json          编排：速度、轨道、每块放在哪
blocks/groove.js   一块的代码
renders/groove.wav 这一块的声音，文件里也带着代码
```

代码、速度和长度都没变时，直接用存好的 WAV，不重新渲染。

## 代码结构

| 目录 | 作用 |
| --- | --- |
| `shared/` | `song.json` 的格式和检查，带代码的 WAV |
| `server/` | 本机小服务：读写工程文件，只有这台电脑能访问 |
| `room/` | 渲染间：隔离的隐藏页面，代码进，WAV 出 |
| `src/` | 界面和播放器，播放器只播 WAV |

## 开发

```
npm install
npm run build
npm test            单元测试
npm run test:e2e    在真实的 Chrome 里跑一遍（用 CHROME 指定浏览器路径）
```

## 许可证

AGPL-3.0-or-later。声音由 [Strudel](https://codeberg.org/uzu/strudel) 和 superdough 生成，它们使用同一个许可证。
