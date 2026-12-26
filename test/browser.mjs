import { spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { fakeClaudeCode } from './fake-claude-code.mjs'

const root = path.resolve(import.meta.dirname, '..')

/**
 * Starts the built app on a private copy of the demo song and opens it in Chrome.
 * With `blank`, it starts as it does for a user, without a song.
 * A stand-in for Claude Code, signed in, answers in the panel, unless PATH leads to something else.
 * `settings` is what the user has chosen before. Without a choice, it speaks Chinese and the first start is over.
 * With `plain`, the browser slows down what is out of sight, as it does for a user.
 * With `record`, the page keeps in `recorded` what goes to the speakers.
 */
export async function openDemo({ env = process.env, record = false, plain = false, blank = false, settings = { language: 'zh', isWelcomed: true } } = {}) {
  const song = path.join(await mkdtemp(path.join(tmpdir(), 'music-ide-')), 'demo-song')
  await cp(path.join(root, 'demo-song'), song, { recursive: true, filter: (f) => !f.endsWith('.wav') })
  const port = String(5100 + Math.floor(Math.random() * 900))
  // The settings of whoever runs this stay as they are.
  if (env === process.env) {
    const home = path.dirname(song)
    env = { ...env, HOME: home, USERPROFILE: home }
  }
  const claude = env.PATH === process.env.PATH ? await fakeClaudeCode() : null
  if (claude) env = { ...env, PATH: claude.dir + path.delimiter + env.PATH }
  await mkdir(path.join(env.HOME, '.music-ide'), { recursive: true })
  await writeFile(path.join(env.HOME, '.music-ide', 'settings.json'), JSON.stringify(settings), { flag: 'wx' }).catch(() => {})
  let service
  const start = () => {
    service = spawn('node', [path.join(root, 'dist/server/main.js'), ...(blank ? [] : [song]), '--no-open'], {
      env: { ...env, PORT: port },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    return new Promise((resolve, reject) => {
      service.stdout.on('data', (d) => {
        const found = /http:\S+/.exec(String(d))
        if (found) resolve(found[0])
      })
      service.on('exit', (code) => reject(new Error(`service stopped: ${code}`)))
    })
  }
  const stop = () => new Promise((done) => service.once('exit', done) && service.kill())
  const url = await start()
  const browser = await chromium.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    ignoreDefaultArgs: plain ? ['--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'] : undefined,
    // Without a UTF-8 locale, Chrome drops file names that are not ASCII.
    env: { ...process.env, LC_ALL: 'C.UTF-8' },
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  })
  const context = await browser.newContext({ viewport: { width: 1900, height: 820 }, bypassCSP: record })
  const page = await context.newPage()
  if (record) await page.addInitScript(recordPlayback)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && errors.push(m.text()))
  const close = async () => {
    await browser.close()
    service.kill()
  }
  return { page, url, song, errors, close, stop, restart: start, claude }
}

/** song.json as a test wants to see it: the code of tracks and clips taken apart into what it sets. */
export function parseFile(text) {
  const song = JSON.parse(text)
  const calls = (code) => [...code.matchAll(/\.(\w+)\((?:"([^"]*)"|([^)]*))\)/g)].map(([, name, words, number]) => [name, words ?? (number === '' ? true : Number(number)), words !== undefined])
  for (const owner of [...song.tracks, ...(song.master ? [song.master] : [])]) {
    for (const [name, value, isText] of calls(owner.fx ?? '')) {
      if (name === 'sidechain') owner.sidechain = value
      else if (isText) (owner.automation ??= {})[name] = value.split(' ').map((p) => ({ bar: Number(p.split(':')[0]), value: Number(p.split(':')[1]) }))
    }
    for (const clip of owner.clips ?? []) for (const [name, value] of calls(clip.fx ?? '')) clip[name === 'transpose' ? 'pitch' : name] = value
  }
  return song
}

/** Fills in the dialog for a new song. */
export async function nameSong(page, name) {
  await page.getByRole('dialog', { name: '新建歌曲' }).getByLabel('歌曲名称').fill(name)
  await page.keyboard.press('Enter')
  await page.locator('h1', { hasText: name }).waitFor()
}

/** An item of the menu bar. */
export async function choose(page, menu, item) {
  await page.getByRole('navigation', { name: '菜单' }).getByRole('button', { name: menu, exact: true }).click()
  await page.getByRole('menu').getByRole('menuitem').getByText(item, { exact: true }).click()
}

/** Goes through the export dialog. Each option is the text beside its button. */
export async function exportSong(page, ...options) {
  await choose(page, '文件', '导出')
  const dialog = page.getByRole('dialog', { name: '导出' })
  for (const option of options) await dialog.getByLabel(option, { exact: false }).first().check()
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: '导出' }).click()])
  await dialog.waitFor({ state: 'detached' })
  return file
}

/** Left channel only. Works on the audio thread, because recording on the page loses samples when the computer is busy. */
function recordPlayback() {
  globalThis.recorded = []
  const processor = `registerProcessor('recorder', class extends AudioWorkletProcessor {
    process([input]) {
      this.port.postMessage(input[0]?.slice() ?? new Float32Array(128))
      return true
    }
  })`
  const connect = AudioNode.prototype.connect
  let recorder
  AudioNode.prototype.connect = function (to, ...rest) {
    const { context } = this
    if (to === context.destination && context instanceof AudioContext) {
      recorder ??= context.audioWorklet.addModule(`data:text/javascript,${encodeURIComponent(processor)}`).then(() => {
        const node = new AudioWorkletNode(context, 'recorder')
        node.port.onmessage = (e) => recorded.push(e.data)
        connect.call(node, to)
        return node
      })
      recorder.then((node) => connect.call(this, node))
    }
    return connect.call(this, to, ...rest)
  }
}

/** Chooses from one of the lists under the request. */
export async function pick(page, label, choice) {
  await page.getByRole('button', { name: `${label}：` }).click()
  await page.getByRole('menuitemradio', { name: choice, exact: true }).click()
}

/** The menu of the conversation. */
export async function more(page, item) {
  await page.getByRole('button', { name: '对话选项' }).click()
  await page.getByRole('menu').getByRole('menuitem').getByText(item, { exact: true }).click()
}

export async function openSettings(page, name) {
  await page.keyboard.press('Control+,')
  await page.getByRole('dialog', { name: '设置' }).getByRole('button', { name, exact: true }).click()
}
