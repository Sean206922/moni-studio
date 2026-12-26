import assert from 'node:assert/strict'
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { more, nameSong, openDemo, openSettings } from './browser.mjs'
import { fakeClaudeCode } from './fake-claude-code.mjs'

/** What a new user meets: the first start, the settings, new songs and the menu of a conversation, in both languages. */
const claude = await fakeClaudeCode()
const home = claude.dir
const program = async (name, code) => {
  await writeFile(path.join(home, name), `#!/usr/bin/env node\n${code}\n`)
  await chmod(path.join(home, name), 0o755)
}
await program(
  'codex',
  `if (process.argv[2] === 'login') console.log('Logged in using ChatGPT')
else console.log(JSON.stringify({ models: [{ slug: 'gpt-test', display_name: 'GPT-Test', visibility: 'list', priority: 1 }] }))`,
)
const { page, url, song, errors, close } = await openDemo({
  settings: { language: 'en' },
  // Only the stand-ins can be found, whatever is installed here.
  env: { ...process.env, HOME: home, USERPROFILE: home, PATH: home + path.delimiter + path.dirname(process.execPath) },
})
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const settings = async () => JSON.parse(await readFile(path.join(home, '.music-ide/settings.json'), 'utf8'))
const title = (name) => page.locator('h1', { hasText: name }).waitFor()
const chosen = async (test) => {
  for (let i = 0; i < 40 && !test(await settings()); i++) await page.waitForTimeout(100)
  assert.ok(test(await settings()), JSON.stringify(await settings()))
}

try {
  await page.goto(url)
  const welcome = page.locator('.welcome')
  await welcome.getByText('Signed in').first().waitFor()
  await page.evaluate(() => (navigator.clipboard.writeText = async (text) => void (window.copied = text)))
  assert.equal(await page.locator('html').getAttribute('lang'), 'en')
  assert.equal(await welcome.getByRole('radio', { name: /Claude Code/ }).isChecked(), true)
  await welcome.getByRole('radio', { name: /Grok/ }).check()
  await welcome.getByRole('button', { name: 'Next' }).click()
  await welcome.getByRole('heading', { name: 'Connect Grok Build' }).waitFor()
  assert.equal(await welcome.getByRole('button', { name: 'Sign in to Grok Build' }).count(), 0)
  await welcome.getByRole('button', { name: 'Copy command' }).click()
  assert.equal(await page.evaluate(() => window.copied), 'curl -fsSL https://x.ai/cli/unified/install.sh | bash')
  await program('grok', `const { existsSync, writeFileSync } = require('node:fs')
const file = __dirname + '/grok-signed-in'
if (process.argv[2] === 'login') writeFileSync(file, '')
else console.log(existsSync(file) ? 'Models:\\n  * grok-test' : 'Not signed in')`)
  await welcome.getByText('Installed').waitFor()
  assert.equal(await welcome.getByRole('button', { name: 'Start' }).count(), 0)
  await welcome.getByRole('button', { name: 'Sign in to Grok Build' }).click()
  await welcome.getByText('Signed in').waitFor()
  await welcome.getByRole('button', { name: 'Start' }).waitFor()
  await welcome.getByRole('button', { name: 'Back' }).click()
  step('the first start leads through installing and signing in, and notices when each is done')

  await welcome.getByRole('radio', { name: /Codex/ }).check()
  await welcome.getByLabel('Language').selectOption('zh')
  await welcome.getByRole('button', { name: '开始' }).click()
  await welcome.waitFor({ state: 'detached' })
  await chosen(({ language, isWelcomed }) => language === 'zh' && isWelcomed)
  await page.reload()
  await button('模型：GPT-Test 中').waitFor()
  assert.equal(await welcome.count(), 0)
  step('the first start asks for a language and an agent, once')

  await openSettings(page, 'Agent')
  const box = page.getByRole('dialog', { name: '设置' })
  await box.getByRole('radio', { name: /Claude Code/ }).check()
  await box.getByLabel('个人要求').fill('鼓不要太满')
  await box.getByText('从终端连接').click()
  for (const [name, start] of [['Codex', /^codex mcp add/], ['Grok Build', /^grok mcp add/], ['Claude Code', /^claude mcp add/]]) {
    await box.getByRole('combobox').selectOption({ label: name })
    assert.match(await box.locator('code').innerText(), start)
  }
  await box.getByRole('button', { name: '通用' }).click()
  assert.equal(await box.getByLabel('界面大小').count(), 0)
  await box.getByLabel('启动时').selectOption('last')
  await chosen(({ startWith }) => startWith === 'last')
  await page.evaluate(() => (navigator.clipboard.writeText = async (text) => void (window.copied = text)))
  await box.getByRole('button', { name: '复制诊断信息' }).click()
  await page.waitForFunction(() => window.copied)
  const report = await page.evaluate(() => window.copied)
  assert.match(report, /^Moni [\d.]+[^]*codex: ready, 1 models[^]*crashes: none\naudio: 44100 Hz/)
  assert.ok(!report.includes(home))
  await chosen(({ wishes }) => wishes === '鼓不要太满')
  const [licenses] = await Promise.all([page.waitForEvent('popup'), box.getByRole('link', { name: '开源许可' }).click()])
  await licenses.getByText(/lamejs/).waitFor()
  await licenses.close()
  await box.getByRole('button', { name: '音频', exact: true }).click()
  await box.getByRole('group', { name: '预备拍' }).waitFor()
  await box.getByRole('button', { name: '测试输出' }).click()
  await box.getByLabel('节拍器音量').fill('0.8')
  await box.getByText('80%').waitFor()
  await Promise.all([page.waitForEvent('load'), box.getByRole('radio', { name: '稳定' }).check()])
  await box.getByRole('radio', { name: '稳定', checked: true }).waitFor()
  assert.equal(await box.getByLabel('节拍器音量').inputValue(), '0.8')
  await box.getByRole('button', { name: '快捷键' }).click()
  await box.getByText('节拍器').waitFor()
  await box.getByRole('button', { name: '完成' }).click()
  await box.waitFor({ state: 'detached' })
  step('the settings hold agents, wishes, audio and keys')

  await claude.plan(['好的。'])
  await page.getByLabel('对 Agent 说').fill('你好')
  await page.keyboard.press('Enter')
  await page.getByText('好的。').waitFor()
  const [run] = await claude.runs()
  assert.ok((run.args.join('\n') + run.prompt).includes('鼓不要太满'))
  await more(page, '重命名')
  await page.getByLabel('对话名称').fill('打招呼')
  await page.keyboard.press('Enter')
  await button('对话：打招呼').waitFor()
  await more(page, '新对话')
  await button('对话：新对话').waitFor()
  await page.getByRole('region', { name: '最近' }).getByText('打招呼').click()
  await button('对话：打招呼').waitFor()
  await more(page, '删除对话')
  await page.getByRole('dialog').getByRole('button', { name: '删除' }).click()
  await button('对话：新对话').waitFor()
  assert.deepEqual(await page.locator('.row.chat').allInnerTexts(), [])
  step('a request carries the wishes, and the menu names, starts and deletes conversations')

  await button(`歌曲文件夹：${song}`).click()
  await page.getByRole('menuitem', { name: '复制路径' }).waitFor()
  await page.keyboard.press('Escape')
  await button('新建歌曲').click()
  await nameSong(page, '第一首')
  const usual = path.dirname(await page.locator('.ai-place .path').getAttribute('title'))
  assert.deepEqual(await readdir(usual), ['第一首'])
  const other = path.join(home, 'elsewhere')
  await mkdir(other)
  await button('新建歌曲').click()
  const dialog = page.getByRole('dialog', { name: '新建歌曲' })
  await dialog.getByLabel('文件夹').fill(path.join(home, 'nowhere'))
  await dialog.getByLabel('歌曲名称').fill('第二首')
  await page.keyboard.press('Enter')
  await dialog.getByRole('alert').waitFor()
  await dialog.getByLabel('文件夹').fill(other)
  await dialog.getByLabel('歌曲名称').press('Enter')
  await title('第二首')
  await button(`歌曲文件夹：${path.join(other, '第二首')}`).waitFor()
  assert.deepEqual(await readdir(other), ['第二首'])
  await page.locator('.song', { hasText: '第一首' }).waitFor()
  step('a new song gets a name and a folder, and the panel shows where it is')

  await openSettings(page, '通用')
  await box.getByLabel('语言').selectOption('en')
  await page.locator('html[lang=en]').waitFor()
  await title('第二首')
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Done' }).click()
  await page.getByRole('navigation', { name: 'Menu' }).getByRole('button', { name: 'File', exact: true }).click()
  await page.getByRole('menuitem', { name: /New song/ }).waitFor()
  await page.keyboard.press('Escape')
  const chinese = await page.evaluate(() => {
    const left = []
    for (const one of document.querySelectorAll('body *'))
      for (const name of ['aria-label', 'data-hint', 'placeholder', 'title']) if (/[\u4e00-\u9fff]/.test(one.getAttribute(name) ?? '')) left.push(one.getAttribute(name))
    return left.concat(document.body.innerText.split('\n').filter((line) => /[\u4e00-\u9fff]/.test(line)))
  })
  // Names in the song stay as they are.
  assert.deepEqual(chinese.filter((words) => !/第[一二]首|轨道 \d/.test(words)), [])
  step('the language changes at once, and nothing Chinese is left but names')

  assert.deepEqual(errors.filter((e) => !/400/.test(e)), [])
  step('no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'settings-failure.png') })
  console.error(e, errors, await page.locator('body').innerText().then((t) => t.slice(0, 1500)).catch(() => ''))
  process.exitCode = 1
} finally {
  await close()
}
