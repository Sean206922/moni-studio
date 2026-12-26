import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import electron from 'electron'
import { _electron } from 'playwright-core'

/** The program in its own window: opens, saves before it closes, and opens the same song again. `APP` tests a packaged one. */
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-desktop-'))
const { CLAUDECODE: _, MUSIC_IDE_SONGS: __, ...env } = process.env
await mkdir(path.join(home, '.music-ide'))
await writeFile(path.join(home, '.music-ide', 'settings.json'), '{"language":"zh","isWelcomed":true}')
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

  const factor = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor())
  await page.keyboard.press('Control+,')
  await page.getByLabel('界面大小').selectOption('125')
  await page.waitForTimeout(500)
  assert.equal(await factor(), 1.25)
  await page.getByLabel('启动时').selectOption('last')
  await page.getByRole('button', { name: '完成' }).click()
  step('everything can be made larger')

  const url = page.url()
  await page.locator('.status').getByText('已保存').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer())
  await new Promise((done) => setTimeout(done, 1500))
  // A page that crashed stays lost for Playwright, so this asks the window itself.
  const seen = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("document.querySelectorAll('.clip').length + document.querySelector('.status').innerText"))
  assert.match(await seen(), /^1[^]*已保存/)
  step('after a crash the window opens the same song again')

  assert.equal(await isThere(url), true)
  // Closed right after a change: it must still arrive.
  // Typed inside the page: without a window manager, keys sent to the window are sometimes lost after a crash.
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`{
      const status = document.querySelector('.status')
      const changed = new Promise((done) => new MutationObserver(() => status.innerText.includes('已保存') || done()).observe(status, { subtree: true, childList: true, characterData: true }))
      const tempo = document.querySelector('.tempo input')
      tempo.focus()
      tempo.select()
      document.execCommand('insertText', false, '137')
      tempo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      tempo.blur()
      changed
    }`),
  )
  const gone = app.waitForEvent('close')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await gone
  assert.equal(JSON.parse(await readFile(song, 'utf8')).bpm, 137)
  assert.equal(await isThere(url), false)
  step('closing right after a change saves it, and stops the service')

  page = await start()
  assert.equal(page.url(), url)
  await page.locator('.clip').waitFor()
  assert.equal(await factor(), 1.25)
  await access(path.join(home, 'data', 'window.json'))
  step('the program starts with the last song, in the same size, at the same address')
  await app.close()
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await app?.close().catch(() => {})
  await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
}
