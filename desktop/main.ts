import { app, BrowserWindow, crashReporter, dialog, Menu, nativeTheme, screen, session, shell, systemPreferences, utilityProcess, type UtilityProcess } from 'electron'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { AGENT_FILE } from '../server/agentFile'
import { chosenHome, SETTINGS_DIR } from '../server/places'
import { SettingsFile } from '../server/settings'
import type { FromService, ToService } from '../shared/client'
import { t } from '../shared/text'

/** The program as a window of its own. The same service and the same pages as in the browser, so there is one kind of song. */
const here = path.dirname(fileURLToPath(import.meta.url))
/** The page keeps its panel sizes and the chosen model per address, so the port should stay the same. The browser version starts at 4600. */
const PORT = 4650
/** In milliseconds, how long closing waits for the disk before it asks or gives up. */
const SAVE_TIME = 3000

let service: UtilityProcess | null = null
let window: BrowserWindow | null = null
let isQuitting = false

if (!app.commandLine.hasSwitch('user-data-dir')) keepDataWithSongs()

// What crashed, in a file on this computer. Nothing is sent anywhere.
crashReporter.start({ uploadToServer: false })

// Songs, sizes and the last saved state belong to one running program.
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', (e) => {
    if (!service) return
    e.preventDefault()
    void stopService().then(() => app.quit())
  })
  void app.whenReady().then(start)
}

/** What Chromium stores can get large. A choice that cannot be read is reported by the service. */
function keepDataWithSongs() {
  try {
    const home = chosenHome()
    // Named as before the program was called Moni, so that nothing is lost.
    app.setPath('userData', home ? path.join(home, 'data') : path.join(app.getPath('appData'), 'music-ide'))
  } catch {
    // The usual place does for the message.
  }
}

async function start() {
  nativeTheme.themeSource = 'dark'
  speak()
  // The page has its own menus and keys. Those of Electron would take Ctrl+R, Ctrl+M and Ctrl+W away from it.
  // A Mac always shows a menu, and copying in text fields goes through it. A key that the page uses stays with the page.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { label: t('编辑'), submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }]) : null)
  if ((await isOpenInBrowser()) && !goesOnAnyway()) return app.quit()
  try {
    const url = await startService(PORT)
    guard(new URL(url).origin)
    open(url)
  } catch (e) {
    dialog.showErrorBox(t('Moni 没有启动'), (e as Error).message)
    app.quit()
  }
}

/** Resolves with the address of the page. */
function startService(port: number) {
  return new Promise<string>((resolve, reject) => {
    const child = utilityProcess.fork(path.join(here, 'main.js'), ['--no-open'], { stdio: 'pipe', serviceName: 'music-ide', env: { ...process.env, PORT: String(port), MUSIC_IDE_LOCALE: locale(), MUSIC_IDE_CRASHES: crashFile() } })
    let problems = ''
    child.stderr?.on('data', (text) => (problems = `${problems}${text}`.slice(-2000)))
    child.stdout?.resume()
    let started = 0
    child.on('message', (message: FromService) => {
      if ('pickFrom' in message) return void pickFolder(message.pickFrom).then((folder) => child.postMessage({ folder } satisfies ToService))
      if ('scale' in message) return void (window && setScale(window, message.scale))
      started = Date.now()
      resolve(message.url)
    })
    child.on('exit', () => {
      service = null
      if (!started) return reject(new Error(problems.trim() || t('本地服务没有启动')))
      if (isQuitting) return
      speak()
      // The page goes on trying to save, and its token is still good after a restart.
      if (Date.now() - started > 10_000) void startService(Number(new URL(window!.webContents.getURL()).port)).catch(() => {})
      else dialog.showErrorBox(t('Moni 的本地服务停止了'), t('{0}\n\n请重新打开软件。', problems.trim()))
    })
    service = child
  })
}

/** The languages that the person has set in the system, best first. */
const locale = () => app.getPreferredSystemLanguages()[0] ?? app.getLocale()

/** The person can change the language at any time, so this looks before every message. */
const speak = () => new SettingsFile(SETTINGS_DIR).speak(locale())

async function pickFolder(from: string) {
  const { canceled, filePaths } = await dialog.showOpenDialog(window!, { defaultPath: from, properties: ['openDirectory', 'createDirectory'] })
  return canceled ? null : (filePaths[0] ?? null)
}

/** The service finishes what it is writing first. */
async function stopService() {
  isQuitting = true
  const child = service!
  const gone = new Promise<void>((done) => child.once('exit', () => done()))
  child.postMessage('stop' satisfies ToService)
  await Promise.race([gone, setTimeout(SAVE_TIME)])
  child.kill()
  service = null
}

/** The page runs in the sandbox of the browser and gets nothing of Node. Only it may use the microphone. */
function guard(origin: string) {
  const isOurs = (url: string | undefined) => !!url && URL.canParse(url) && new URL(url).origin === origin
  const allowed = ['media', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen']
  session.defaultSession.setPermissionRequestHandler((_, permission, answer, details) => {
    const isAllowed = allowed.includes(permission) && isOurs(details.requestingUrl)
    // A Mac asks the person itself, once.
    if (isAllowed && permission === 'media' && process.platform === 'darwin') return void systemPreferences.askForMediaAccess('microphone').then(answer, () => answer(false))
    answer(isAllowed)
  })
  session.defaultSession.setPermissionCheckHandler((_, permission, requestingOrigin) => allowed.includes(permission) && isOurs(requestingOrigin))
  app.on('web-contents-created', (_, contents) => {
    contents.on('will-navigate', (e) => !isOurs(e.url) && e.preventDefault())
    contents.on('will-attach-webview', (e) => e.preventDefault())
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://') || (isOurs(url) && new URL(url).pathname === '/licenses.md')) void shell.openExternal(url)
      return { action: 'deny' }
    })
  })
}

/** Everything gets larger or smaller, and so does the least room that it needs. */
function setScale(own: BrowserWindow, percent: number) {
  const factor = percent / 100
  const { width, height } = screen.getDisplayMatching(own.getBounds()).workAreaSize
  own.setMinimumSize(Math.min(width, Math.round(1100 * factor)), Math.min(height, Math.round(600 * factor)))
  own.webContents.setZoomFactor(factor)
}

function open(url: string) {
  const { isMaximized, ...bounds } = lastWindow()
  const own = (window = new BrowserWindow({
    ...bounds,
    show: false,
    title: 'Moni',
    backgroundColor: '#16181c',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // It renders and plays on while another window is in front.
      backgroundThrottling: false,
    },
  }))
  const { scale = 100 } = new SettingsFile(SETTINGS_DIR).now
  setScale(own, scale)
  // Chromium remembers the size for the address, and may have another one.
  own.webContents.on('did-navigate', () => setScale(own, new SettingsFile(SETTINGS_DIR).now.scale ?? 100))
  own.once('ready-to-show', () => {
    if (isMaximized) own.maximize()
    own.show()
  })
  own.webContents.on('before-input-event', (e, { type, key }) => {
    if (type !== 'keyDown' || key !== 'F11') return
    own.setFullScreen(!own.isFullScreen())
    e.preventDefault()
  })
  own.on('close', () => rememberWindow(own))
  own.on('closed', () => (window = null))
  waitForSaving(own)
  comeBack(own)
  void own.loadURL(url)
}

/** The page holds on while something is not saved. In a browser that asks right away. Here it first gets the time that saving takes. */
function waitForSaving(own: BrowserWindow) {
  let since = 0
  own.webContents.on('will-prevent-unload', (e) => {
    since ||= Date.now()
    if (Date.now() - since < SAVE_TIME) return void setTimeout(200).then(() => !own.isDestroyed() && own.close())
    since = 0
    speak()
    const answer = dialog.showMessageBoxSync(own, { type: 'warning', message: t('还有没完成的内容'), detail: t('可能是没保存的修改、没应用的代码、正在录的音，或正在工作的 Agent。现在关闭会丢失它们。'), buttons: [t('取消'), t('仍然关闭')], defaultId: 0, cancelId: 0, noLink: true })
    if (answer === 1) e.preventDefault()
    else isQuitting = false
  })
}

/** If the page crashes, it opens again with the same song and conversation: all of that is on the disk as soon as it happens. */
function comeBack(own: BrowserWindow) {
  let last = 0
  own.webContents.on('render-process-gone', (_, { reason, exitCode }) => {
    if (reason === 'clean-exit' || isQuitting) return
    try {
      appendFileSync(crashFile(), `${new Date().toISOString()} ${app.getVersion()} ${reason} ${exitCode}\n`)
    } catch {
      // Coming back matters more.
    }
    const isAgain = Date.now() - last < 30_000
    last = Date.now()
    speak()
    if (isAgain && dialog.showMessageBoxSync(own, { type: 'error', message: t('页面又停止了'), detail: t('歌曲已保存。'), buttons: [t('重新打开'), t('退出')], defaultId: 0, cancelId: 1, noLink: true }) === 1) return own.destroy()
    own.webContents.reload()
  })
}

/** Two programs with the same song open would write over each other. */
async function isOpenInBrowser() {
  try {
    const { port } = JSON.parse(await readFile(AGENT_FILE, 'utf8')) as { port: number }
    const page = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) })
    // The second name is the one from before 1.0.0.
    return /<title>(Moni|music-ide)<\/title>/.test(await page.text())
  } catch {
    return false
  }
}

function goesOnAnyway() {
  return dialog.showMessageBoxSync({ type: 'warning', message: t('浏览器版还在运行'), detail: t('两边同时打开同一首歌，后保存的会覆盖先保存的。请先关掉浏览器版。'), buttons: [t('退出'), t('仍然打开')], defaultId: 0, cancelId: 0, noLink: true }) === 1
}

const crashFile = () => path.join(app.getPath('userData'), 'crashes.log')
const windowFile = () => path.join(app.getPath('userData'), 'window.json')

function lastWindow(): { width: number; height: number; x?: number; y?: number; isMaximized: boolean } {
  try {
    const last = JSON.parse(readFileSync(windowFile(), 'utf8'))
    const { x, y, width, height } = screen.getDisplayMatching(last).workArea
    // The screen it was on may be gone.
    if (last.x < x + width - 100 && last.x + last.width > x + 100 && last.y >= y - 10 && last.y < y + height - 100) return last
  } catch {
    // The first start.
  }
  return { width: 1440, height: 900, isMaximized: true }
}

function rememberWindow(own: BrowserWindow) {
  try {
    writeFileSync(windowFile(), JSON.stringify({ ...own.getNormalBounds(), isMaximized: own.isMaximized() }))
  } catch {
    // Then it opens in the usual size.
  }
}
