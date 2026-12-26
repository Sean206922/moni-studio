import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'

/**
 * What somebody goes through who has just installed the program: chooses an agent, runs the command that is shown, signs in.
 * It really installs the agents and changes PATH, so it is only for a computer that is thrown away: node test/first-start.mjs <folder for pictures>
 */
if (process.platform !== 'win32' || !process.env.CI) throw new Error('only for a Windows computer that is thrown away')
const [shots = 'shots'] = process.argv.slice(2)
await mkdir(shots, { recursive: true })
const { SystemRoot, CI: _, PATH: __, Path: ___, ...rest } = process.env
// As the program finds it when it is started right after its installation: nothing but Windows.
const bare = [`${SystemRoot}\\System32`, SystemRoot, `${SystemRoot}\\System32\\Wbem`, `${SystemRoot}\\System32\\WindowsPowerShell\\v1.0`].join(';')
const env = { ...rest, SystemRoot, Path: bare }
const step = (name) => console.log(`ok  ${name}`)
const problems = []
/** Types a command into the command prompt, so to speak. */
const run = (command, { limit = 240_000 } = {}) =>
  new Promise((resolve) => {
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `"${command}"`], { env, windowsVerbatimArguments: true })
    let out = ''
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (out += text))
    const timer = setTimeout(() => child.kill(), limit)
    child.stdin.end()
    child.on('close', (code) => (clearTimeout(timer), resolve({ code, out: out.trim() })))
  })

const app = await _electron.launch({ executablePath: process.env.APP, env })
const page = await app.firstWindow()
page.setDefaultTimeout(20_000)
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) })
const welcome = page.locator('.welcome')
const button = (name) => welcome.getByRole('button', { name, exact: true })

try {
  await welcome.waitFor()
  const language = welcome.locator('select')
  if ((await language.inputValue()) !== 'zh') {
    await language.selectOption('zh')
    await welcome.getByText('选择 Agent').waitFor()
  }
  await welcome.getByText('检查中').first().waitFor({ state: 'detached' })
  assert.equal(await welcome.getByText('未安装').count(), 3)
  await shot('1-choose')
  step('the first start asks which agent, and none is there')

  for (const [name, id] of [['Claude Code', 'claude'], ['Codex', 'codex'], ['Grok Build', 'grok']]) {
    try {
      await welcome.getByRole('radio', { name: new RegExp(name) }).check()
      await button('下一步').click()
      await button('复制命令').click()
      const command = await welcome.locator('code').first().innerText()
      assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), command)
      await shot(`2-${id}-guide`)
      const start = Date.now()
      const { code, out } = await run(command)
      console.log(`--- ${command}\n${out.slice(-1500)}\n--- exit ${code}, ${Math.round((Date.now() - start) / 1000)} s`)
      await welcome.getByText('已安装').waitFor()
      await button(`登录 ${name}`).waitFor()
      await shot(`3-${id}-installed`)
      step(`${name}: the command that is shown installs it, and the window notices without a restart`)
    } catch (e) {
      problems.push(name)
      console.error(name, e)
      await shot(`failed-${id}`)
    }
    if (await button('上一步').count()) await button('上一步').click()
  }

  const paths = await run('reg query HKCU\\Environment /v Path')
  console.log(paths.out)
  const home = process.env.USERPROFILE
  for (const command of [
    `"${home}\\.local\\bin\\claude.exe" --version`,
    `"${process.env.LOCALAPPDATA}\\Programs\\OpenAI\\Codex\\bin\\codex.exe" --version`,
    `"${home}\\.grok\\bin\\grok.exe" --version`,
    `"${home}\\.grok\\bin\\grok.exe" models`,
    `"${home}\\.grok\\bin\\grok.exe" --help`,
    `dir "${home}\\.grok\\bin" "${home}\\.local\\bin"`,
  ])
    console.log(`--- ${command}\n${(await run(command, { limit: 30_000 })).out.slice(0, 9000)}`)

  await button('下一步').click()
  await button('以后再说').click()
  await welcome.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '创建', exact: true }).click()
  await page.getByRole('menuitem', { name: /新建鼓组/ }).click()
  await page.locator('.clip').waitFor()
  await page.waitForFunction(() => !document.querySelector('.clip.waiting, .clip.rendering, .clip.failed'))
  await page.locator('.ai-needs').getByText(/未登录/).waitFor()
  await page.getByLabel('对 Agent 说').fill('写一段鼓')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(8000)
  await shot('4-without-sign-in')
  assert.ok(await page.locator('.ai-needs').getByText(/未登录/).count(), await page.locator('.ai').innerText())
  step('without a sign-in, music can be made, and a request says what is missing')
  assert.deepEqual(problems, [])
} catch (e) {
  await shot('failed').catch(() => {})
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
}
