<p align="center"><img src="docs/images/icon.png" width="96" alt=""></p>

<h1 align="center">Moni</h1>

<p align="center"><b>Music Coding IDE，写代码做音乐的开源 IDE</b><br>写代码，听声音，在时间线上编排，做完一整首歌。</p>

<p align="center"><a href="README.md">English</a> · 中文</p>

![Moni 打开一首歌：上面是轨道和片段，下面是选中片段的代码和旋钮](docs/images/moni.zh-CN.png)

Moni 是一个 Music Coding IDE，把代码编辑器和音乐制作软件放进了同一个窗口。你用 [Strudel](https://strudel.cc) 写音乐，每段代码就是时间线上的一个片段。

- **代码是源头。** 音色、音符、轨道效果和自动化都是代码。拧旋钮，代码里的数字跟着变；改数字，旋钮也跟着动。
- **看得见代码在响。** 播放时，正在响的音符在编辑器里亮起来，“现场”里能同时看到所有轨道。
- **编程 Agent 直接写歌。** Claude Code、Codex 或 Grok Build 把草稿写进歌里，你用耳朵对比，再接受或拒绝，和在代码编辑器里一样。
- **在这里做完一首歌。** 编排、录音、混音、导出，不用换软件。

## 下载

**[下载最新版](https://github.com/Sean206922/moni-studio/releases/latest)**

| 你的电脑 | 文件 | 第一次打开 |
| --- | --- | --- |
| Windows 10 或 11，64 位 | `Moni-…-setup.exe` | 提示“已保护你的电脑”时，点**更多信息**，再点**仍要运行** |
| Apple 芯片的 Mac（测试版） | `Moni-…-mac-arm64.dmg` | 见下方 |
| Intel 芯片的 Mac（测试版） | `Moni-…-mac-x64.dmg` | 见下方 |

**Mac 上：** 把 Moni 拖进“应用程序”再打开。因为没有在苹果登记，系统会拦住它。打开**系统设置 > 隐私与安全性**，拉到下面，点**仍要打开**。需要 macOS 13 或更新的版本。Mac 版刚做出来，只通过了自动测试，有问题请[告诉我们](https://github.com/Sean206922/moni-studio/issues)。

写代码、编排、播放、录音和导出都不用联网，也不用账号。Linux 可以[从源码运行](#从源码运行)浏览器版。

## 功能

- **时间线：** 片段、循环、标记、自动化、淡入淡出，多个片段一起改
- **代码和旋钮：** 每个声音的包络、滤波、失真、空间和输出，写代码或者拧旋钮
- **音符：** 钢琴卷帘和鼓的步进，改的就是代码里的音符，支持导入和导出 MIDI
- **音频：** 导入或录音，音高和速度分开调，倒放，淡入淡出，不改动原文件
- **混音：** 每条轨道有效果和侧链，主输出有均衡、压缩和限制器
- **现场：** 用代码显示所有轨道，正在响的音符会亮
- **导出：** WAV 或 MP3，整首或分轨。片段导出的 WAV 里带着代码，拖回来还能接着改
- **语言：** 中文和英文

![现场：每条轨道一格代码，正在响的音符亮着](docs/images/live.zh-CN.png)

## Agent

Moni 启动的是你自己安装并登录的命令行程序，用你自己的套餐。

| Agent | 需要 |
| --- | --- |
| [Claude Code](https://code.claude.com/docs) | Claude 付费套餐 |
| [Codex](https://learn.chatgpt.com/docs/codex/cli) | ChatGPT 套餐 |
| [Grok Build](https://docs.grok.com/build/overview) | 包含它的套餐 |

第一次打开时有安装步骤，可以跳过。Agent 只有修改当前这首歌的工具，不能碰别的文件，也不能运行命令。习惯用终端的话，可以通过 MCP 连接。

Moni 是独立项目，和这些程序背后的公司没有关系，也没有得到它们的认可。

## 隐私

- Moni 没有账号，不做统计，也没有自己的服务器。歌曲、对话和崩溃记录都留在你的电脑上。
- 用 Agent 时，你的要求、编排和它需要的代码会发给那个 Agent 的公司。音频文件不会发出去。

详见 [PRIVACY.md](PRIVACY.md)。

## 目前的限制

- 早期版本，重要的歌请自己留备份
- 不会自动更新
- 只有 4/4 拍
- 代码块最长 8 小节，片段可以循环它
- 不支持 VST、AU 插件和 MIDI 键盘输入

## 从源码运行

需要 [Node.js](https://nodejs.org) 20 或更新的版本，以及 Chrome 或 Edge。

```
npm install
npm run build
npm start
```

`npm run desktop` 打开桌面窗口。`npm run package` 在 Windows 上打包 Windows 版，`npm run package:mac` 在 Mac 上打包 Mac 版。

全部功能见[使用手册](docs/manual.zh-CN.md)。

## 参与

问题和想法请发到 [Issues](https://github.com/Sean206922/moni-studio/issues)。提交代码前先看 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[AGPL-3.0-or-later](LICENSE)。声音由 [Strudel](https://codeberg.org/uzu/strudel) 和 superdough 生成，它们用同一个许可证。Moni 这个名字和图标不在许可范围内。
