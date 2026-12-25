import assert from 'node:assert/strict'
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import electron from 'electron'
import { _electron } from 'playwright-core'

/** The program in its own window: opens, saves before it closes, and opens the same song again. `APP` tests a packaged one. */
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-desktop-'))
const { CLAUDECODE: _, MUSIC_IDE_SONGS: __, ...env } = process.env
const options = {
  executablePath: process.env.APP ?? electron,
  args: [...(process.env.APP ? [] : [path.join(import.meta.dirname, '..')]), ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), `--user-data-dir=${path.join(home, 'data')}`],
  env: { ...env, HOME: home, USERPROFILE: home },
}
const song = path.join(home, 'Music', 'music-ide', '未命名', 'song.json')
const step = (name) => console.log(`ok  ${name}`)
const isThere = (url) => fetch(url).then(() => true, () => false)
let app
const start = async () => {
  app = await _electron.launch(options)
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  await page.locator('.status').getByText('已保存').waitFor()
  return page
}

try {
  let page = await start()
  const { version } = JSON.parse(await readFile(path.join(import.meta.dirname, '../package.json'), 'utf8'))
  await page.locator('.status').getByText(`v${version}`, { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => typeof window.require + typeof window.process), 'undefinedundefined')
  assert.equal(await page.evaluate(() => fetch('https://example.com').then(() => 'reached', () => 'refused')), 'refused')
  step('the window opens with a blank song, without Node and without a network')

  await page.getByRole('button', { name: '创建', exact: true }).click()
  await page.getByRole('menuitem', { name: /新建鼓组/ }).click()
  await page.locator('.clip').waitFor()
  const renders = path.join(path.dirname(song), 'renders')
  for (let i = 0; !(await readdir(renders).catch(() => [])).some((name) => name.endsWith('.wav')); i++) {
    assert.ok(i < 100, 'nothing was rendered')
    await new Promise((done) => setTimeout(done, 200))
  }
  step('a block is rendered in the window')

  await page.keyboard.press('Space')
  await page.waitForTimeout(700)
  await page.screenshot({ path: '/tmp/desktop.png' })
  await page.keyboard.press('Space')

  const url = page.url()
  assert.equal(await isThere(url), true)
  // Closed right after a change: it must still arrive.
  await page.getByLabel(/速度/).first().fill('137')
  await page.keyboard.press('Enter')
  const gone = app.waitForEvent('close')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await gone
  assert.equal(JSON.parse(await readFile(song, 'utf8')).bpm, 137)
  assert.equal(await isThere(url), false)
  step('closing right after a change saves it, and stops the service')

  page = await start()
  assert.equal(page.url(), url)
  await access(path.join(home, 'data', 'window.json'))
  await page.locator('.browser').getByText('未命名', { exact: true }).first().click()
  await page.locator('.clip').waitFor()
  step('the song is there again, at the same address')
  await app.close()
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await app?.close().catch(() => {})
  await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
}
