import { spawn } from 'node:child_process'
import { cp, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '..')

/**
 * Starts the built app on a private copy of the demo song and opens it in Chrome.
 * With `record`, the page keeps in `recorded` what goes to the speakers.
 */
export async function openDemo({ env = process.env, record = false } = {}) {
  const song = path.join(await mkdtemp(path.join(tmpdir(), 'music-ide-')), 'demo-song')
  await cp(path.join(root, 'demo-song'), song, { recursive: true, filter: (f) => !f.endsWith('.wav') })
  const service = spawn('node', [path.join(root, 'dist/server/main.js'), song, '--no-open'], {
    env: { ...env, PORT: String(5000 + Math.floor(Math.random() * 1000)) },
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
  const page = await browser.newPage({ viewport: { width: 1660, height: 820 }, bypassCSP: record })
  if (record) await page.addInitScript(recordPlayback)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && errors.push(m.text()))
  const close = async () => {
    await browser.close()
    service.kill()
  }
  return { page, url, song, errors, close }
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
