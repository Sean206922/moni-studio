import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from './browser.mjs'
import { fakeClaude } from './fake-claude.mjs'

/** The whole way from a request to a decision, with a stand-in for Claude. */
const KEY = 'sk-ant-test'
const BROKEN = 'note("a4*4").nope()'
const LOUD = 'note("a4*8").s("square").decay(.1).sustain(.3).gain(1)'
const draft = (code) => [
  { type: 'thinking', thinking: '', signature: 'sig' },
  { type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name: 'try_draft', input: { code } },
]
let script = []
const claude = await fakeClaude(KEY, async () => script.shift()())
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const { ANTHROPIC_API_KEY: _, ANTHROPIC_AUTH_TOKEN: __, ...env } = process.env
const { page, url, song, errors, close } = await openDemo({
  env: { ...env, HOME: home, USERPROFILE: home, ANTHROPIC_BASE_URL: claude.url },
  record: true,
})
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)

/** One fingerprint for every file name and every byte in the song folder. */
const fingerprint = async () => {
  const names = (await readdir(song, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort()
  const hash = createHash('sha256')
  for (const name of names) hash.update(name).update(await readFile(name))
  return hash.digest('hex')
}
const code = () => readFile(path.join(song, 'blocks/pluck.js'), 'utf8')
const settled = () =>
  page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
const ask = async (text) => {
  await page.getByLabel('对 AI 说').fill(text)
  await page.keyboard.press('Enter')
}
const button = (name) => page.getByRole('button', { name, exact: true })
const heardPeak = () =>
  page.evaluate(async () => {
    recorded.length = 0
    await new Promise((r) => setTimeout(r, 1500))
    return Math.max(...recorded.map((block) => Math.max(...block)))
  })

try {
  await page.goto(url)
  await settled()
  await page.waitForTimeout(500)
  await page.locator('.clip', { hasText: 'pluck' }).last().click()
  const original = await code()
  const untouched = await fingerprint()

  script = [() => draft(BROKEN), () => draft(LOUD), () => [{ type: 'text', text: '改成了方波。' }]]
  await ask('更有冲劲')
  await page.getByText('还没有填 Claude 的密钥').waitFor()
  await page.getByLabel('Claude API 密钥').fill('sk-ant-wrong')
  await button('保存并发送').click()
  await page.getByText('Claude 不认这个密钥').waitFor()
  await page.getByLabel('Claude API 密钥').fill(KEY)
  await button('保存并发送').click()
  await button('接受').waitFor()
  assert.equal(await page.locator('.ai-user').count(), 1)
  assert.equal(await readFile(path.join(home, '.music-ide/claude-key'), 'utf8'), KEY)
  step('asks for a key, notices a wrong one, then sends the waiting request')

  assert.equal(claude.requests.length, 3)
  const [first, second, third] = claude.requests.map((r) => r.body)
  assert.equal(first.model, 'claude-opus-5-6')
  assert.match(first.messages[0].content, /<selected_block id="pluck"[\s\S]*更有冲劲/)
  assert.match(first.messages[0].content, /<block id="groove"/)
  assert.deepEqual(second.messages[2].content[0].content, '没有 .nope() 这个方法')
  assert.deepEqual(third.messages.slice(0, 3), second.messages)
  assert.equal(third.messages[1].content[0].signature, 'sig')
  assert.match(third.messages[4].content[0].content, /渲染成功。响度 -\d/)
  step('sends the block and its neighbours, and lets Claude fix a broken draft')

  await page.locator('.cm-deletedChunk').first().waitFor()
  assert.match(await page.locator('.cm-changedLine').first().textContent(), /square/)
  await page.screenshot({ path: path.join(tmpdir(), 'ai.png') })
  assert.equal(await fingerprint(), untouched)
  step('shows the changes, with nothing written yet')

  await button('旋律：独奏').click()
  await page.waitForTimeout(400)
  const withSolo = await fingerprint()
  await page.locator('.ruler').click({ position: { x: 8 * 56 + 1, y: 5 } })
  await page.locator('.play').click()
  const after = await heardPeak()
  await button('原版').click()
  await page.waitForTimeout(300)
  const before = await heardPeak()
  assert.ok(after > 0.02 && before > 0.02 && Math.abs(after - before) > 0.005, `peaks ${after} and ${before}`)
  step(`both versions can be heard in the running song (peaks ${after.toFixed(3)} and ${before.toFixed(3)})`)

  await button('拒绝').click()
  await page.waitForTimeout(500)
  assert.equal(await fingerprint(), withSolo)
  assert.equal(await code(), original)
  assert.equal(await page.locator('.cm-content').innerText().then((t) => t.includes('square')), false)
  step('after a rejection every byte in the song folder is the same')

  script = [() => draft(LOUD), () => [{ type: 'text', text: '再来一版。' }]]
  await ask('再试一次')
  await button('接受').click()
  assert.match(JSON.stringify(claude.requests.at(-1).body.messages), /上一份草稿，用户拒绝了/)
  for (let i = 0; i < 40 && (await code()) !== LOUD; i++) await page.waitForTimeout(50)
  assert.equal(await code(), LOUD)
  for (let i = 0; i < 40 && !(await readFile(path.join(song, 'renders/pluck.wav'))).includes(JSON.stringify(LOUD)); i++) await page.waitForTimeout(50)
  assert.ok((await readFile(path.join(song, 'renders/pluck.wav'))).includes(JSON.stringify(LOUD)))
  assert.match(await page.locator('.cm-content').innerText(), /square/)
  await button('还原').click()
  await settled()
  await page.waitForTimeout(300)
  assert.equal(await code(), original)
  assert.equal((await page.locator('.cm-content').innerText()).trim(), original.trim())
  step('accepting writes the draft, and it can be taken back')

  let release
  script = [() => new Promise((done) => (release = () => done([{ type: 'text', text: '太晚了' }])))]
  await ask('慢慢想')
  await button('停止').click()
  await page.getByText('已停止，工程没有变').waitFor()
  release()
  script = [() => draft(LOUD), () => [{ type: 'text', text: '好了。' }]]
  await ask('那就简单点')
  await button('接受').waitFor()
  assert.equal(JSON.stringify(claude.requests.at(-1).body.messages).includes('慢慢想'), false)
  await page.getByRole('spinbutton').fill('100')
  await page.keyboard.press('Enter')
  await page.getByText('速度或长度变了').waitFor()
  assert.equal(await button('接受').count(), 0)
  step('a request can be stopped, and a draft that no longer fits is dropped')

  const wrongKey = errors.filter((e) => !e.includes('502'))
  assert.deepEqual(wrongKey, [])
  step('no unexpected page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'ai-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
  claude.close()
}
