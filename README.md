<p align="center"><img src="docs/images/icon.png" width="96" alt=""></p>

<h1 align="center">Moni</h1>

<p align="center"><b>The music coding IDE, open source.</b><br>Write code, hear it, arrange it on a timeline, finish the song.</p>

<p align="center">English · <a href="README.zh-CN.md">中文</a></p>

![Moni with a song open: tracks and clips above, the code of the selected clip and its knobs below](docs/images/moni.png)

Moni is a music coding IDE: a code editor and a music studio in one window. You write music in [Strudel](https://strudel.cc), and every block of code is a clip on the timeline.

- **Code is the source.** Sounds, notes, track effects and automation are all code. Turn a knob and the number in the code changes; change the number and the knob follows.
- **You see the code play.** The notes that sound light up in the editor, on every track at once in the live view.
- **Coding agents work in it.** Claude Code, Codex or Grok Build writes drafts into the song. You compare them with the original by ear, then accept or reject, as in a code editor.
- **You finish the song here.** Arrange, record, mix and export, without moving to another program.

## Download

**[Download the latest version](https://github.com/Sean206922/moni-studio/releases/latest)**

| Your computer | File | The first time you open it |
| --- | --- | --- |
| Windows 10 or 11, 64-bit | `Moni-…-setup.exe` | At "Windows protected your PC", choose **More info**, then **Run anyway** |
| Mac with Apple silicon (beta) | `Moni-…-mac-arm64.dmg` | See below |
| Mac with Intel (beta) | `Moni-…-mac-x64.dmg` | See below |

**On a Mac:** drag Moni to Applications and open it. macOS refuses, because the app is not registered with Apple. Open **System Settings > Privacy & Security**, scroll down and choose **Open Anyway**. You need macOS 13 or newer. The Mac version is new and has only been tested automatically, so please [report](https://github.com/Sean206922/moni-studio/issues) what does not work.

Writing, arranging, playing, recording and exporting work offline and need no account. On Linux, run the browser version [from source](#run-from-source).

## What it does

- **Timeline:** clips, loops, markers, automation, fades, groups of clips edited together
- **Code and knobs:** envelope, filter, distortion, space and output of each sound, as code or as knobs
- **Notes:** piano roll and drum steps that edit the notes inside the code, MIDI in and out
- **Audio:** import or record, change pitch and tempo separately, reverse, fade. The original file is never changed
- **Mixing:** effects and sidechain on each track, EQ, compressor and limiter on the master
- **Live view:** all sounding tracks as code, with the notes that play lit up
- **Export:** WAV or MP3, whole song or stems. A clip exported as WAV carries its code and opens as code again
- **Languages:** English and Chinese

![Live view: every track as code, the notes that sound are lit up](docs/images/live.png)

## Agents

Moni starts a command line program that you installed and signed in to yourself. It uses your own plan.

| Agent | You need |
| --- | --- |
| [Claude Code](https://code.claude.com/docs) | a paid Claude plan |
| [Codex](https://learn.chatgpt.com/docs/codex/cli) | a ChatGPT plan |
| [Grok Build](https://docs.grok.com/build/overview) | a plan that includes it |

Moni shows the steps on first start, and you can skip them. The agent only gets tools for the open song: no other files, no commands. You can also work from your own terminal through MCP.

Moni is an independent project. It is not made or endorsed by the companies behind these programs.

## Privacy

- Moni has no account, no statistics and no server of its own. Songs, conversations and crash records stay on your computer.
- When you ask an agent, your request, the arrangement and the code it needs go to the company of that agent. Audio files are not sent.

More in [PRIVACY.md](PRIVACY.md).

## Known limits

- Early version: keep copies of songs you care about
- No automatic updates
- One time signature, 4/4
- A code block is at most 8 bars long; a clip can loop it
- No VST or AU plugins, no MIDI keyboard input

## Run from source

You need [Node.js](https://nodejs.org) 20 or newer, and Chrome or Edge.

```
npm install
npm run build
npm start
```

`npm run desktop` opens the desktop window instead. `npm run package` builds the Windows installer on Windows, `npm run package:mac` the Mac app on a Mac.

The full [manual](docs/manual.zh-CN.md) is in Chinese for now.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/Sean206922/moni-studio/issues). See [CONTRIBUTING.md](CONTRIBUTING.md) before you send code.

## License

[AGPL-3.0-or-later](LICENSE). The sound comes from [Strudel](https://codeberg.org/uzu/strudel) and superdough, under the same license. The name Moni and its icon are not part of that license.
