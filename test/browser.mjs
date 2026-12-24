import { spawn } from 'node:child_process'
import { cp, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '..')

/** Starts the built app on a private copy of the demo song and opens it in Chrome. */
export async function openDemo() {
  const song = path.join(await mkdtemp(path.join(tmpdir(), 'music-ide-')), 'demo-song')
  await cp(path.join(root, 'demo-song'), song, { recursive: true, filter: (f) => !f.endsWith('.wav') })
  const service = spawn('node', [path.join(root, 'dist/server/main.js'), song, '--no-open'], {
    env: { ...process.env, PORT: String(5000 + Math.floor(Math.random() * 1000)) },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = await new Promise((resolve, reject) => {
    service.stdout.on('data', (d) => {
      const found = /http:\S+/.exec(String(d))
      if (found) resolve(found[0])
    })
    service.on('exit', (code) => reject(new Error(`service stopped: ${code}`)))
  })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  })
  const page = await browser.newPage({ viewport: { width: 1360, height: 820 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  const close = async () => {
    await browser.close()
    service.kill()
  }
  return { page, url, song, errors, close }
}
