# Contributing / 参与

## English

Bug reports are the most useful thing right now. Say what you did, what happened, and paste the result of **Settings > General > Copy diagnostics**. Song files help, but remove the `chats` folder first if your conversations are private.

For a new feature, open an issue before you write code.

To change code:

```
npm install
npm run build
npm test              unit tests
node test/edit.mjs    one of the browser tests, after a build
```

- Run the tests that your change touches.
- Text in the interface is written as `t('中文')`, with the English in `shared/en.ts`. A missing translation fails the build.
- Do not add sounds, fonts or samples unless their license allows it. Say where they come from.
- Contributions are published under AGPL-3.0-or-later.

[How the code is organised](docs/manual.zh-CN.md#代码结构) (Chinese).

## 中文

现在最有用的是反馈问题。写清楚你做了什么、出现了什么，再贴上**设置 > 通用 > 复制诊断信息**的内容。附上歌曲文件会更好查，不想公开对话的话，先删掉里面的 `chats` 文件夹。

想加新功能，请先开 Issue 说一下，再写代码。

改代码：

- 命令同上，只跑和改动有关的测试就行。
- 界面文字写成 `t('中文')`，英文放在 `shared/en.ts`，缺一条就编译不过。
- 不要加入许可不明的声音、字体或采样，并写明来源。
- 提交的内容按 AGPL-3.0-or-later 发布。

[代码结构](docs/manual.zh-CN.md#代码结构)
