import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from '../browser.mjs'
import { fakeClaude } from '../fake-claude.mjs'
import { cases } from './cases.mjs'

/**
 * Sends every request in cases.mjs through the real interface and writes what the song sounded like
 * before and after, at the same loudness: node test/listen/run.mjs <folder> [--live] [case ...]
 * Needs ffmpeg. --live asks Claude, with the key that is stored on this computer, and costs money.
 */
const args = process.argv.slice(2)
const isLive = args.includes('--live')
const [out, ...only] = args.filter((a) => !a.startsWith('--'))
if (!out) throw new Error('usage: node test/listen/run.mjs <folder> [--live] [case ...]')
await mkdir(out, { recursive: true })
const BAR = 240 / 132
const TARGET = -18

const loudness = (file) => {
  const log = execFileSync('sh', ['-c', 'ffmpeg -hide_banner -nostats -i "$1" -af ebur128 -f null - 2>&1', 'sh', file]).toString()
  return Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold/.exec(log.slice(log.lastIndexOf('Summary')))[1])
}

async function run(c) {
  let script = []
  const claude = isLive ? null : await fakeClaude('k', async () => script.shift())
  const { ANTHROPIC_API_KEY, ...env } = process.env
  const home = isLive ? homedir() : await mkdtemp(path.join(tmpdir(), 'listen-'))
  const { page, url, song, close } = await openDemo({
    env: isLive ? process.env : { ...env, HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: claude.url },
  })
  page.setDefaultTimeout(isLive ? 300_000 : 20_000)
  const exportSong = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出 WAV' }).click()])
    return file.path()
  }
  const answer = (code, text, name) => [
    [{ type: 'tool_use', id: `t${Math.random()}`, name: 'try_draft', input: { code, name } }],
    [{ type: 'text', text }],
  ]
  const ask = async (text) => {
    await page.getByLabel('对 Agent 说').fill(text)
    await page.keyboard.press('Enter')
    await page.locator('.ai-step').waitFor()
    await page.waitForFunction(() => !document.querySelector('.ai-step'))
    const error = await page.locator('.ai-error').allInnerTexts()
    if (error.length > 0) throw new Error(error.join())
  }
  const accept = page.locator('.draft-bar .apply')
  try {
    await page.goto(url)
    await page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
    const { clip, lines, onlyThis, newTrackAt } = c.open
    if (clip) await page.locator('.clip', { hasText: clip }).first().click()
    if (onlyThis) await page.getByLabel('改哪几处').selectOption('one')
    if (lines) {
      await page.locator('.cm-line').nth(lines[0] - 1).click({ position: { x: 8, y: 8 } })
      await page.keyboard.press('Home')
      await page.keyboard.down('Shift')
      for (let i = lines[0]; i < lines[1]; i++) await page.keyboard.press('ArrowDown')
      await page.keyboard.press('End')
      await page.keyboard.up('Shift')
      await page.keyboard.press('ControlOrMeta+l')
    }
    if (newTrackAt) {
      await page.getByRole('button', { name: '添加轨道' }).click()
      await page.locator('.lane').last().click({ position: { x: 56 * (newTrackAt - 1) + 3, y: 5 } })
    }
    const before = await exportSong()
    if (c.first) {
      script = answer(c.first.code, '好了。')
      await ask(c.first.request)
    }
    script = answer(c.code, c.reply, c.name)
    await ask(c.request)
    await page.screenshot({ path: path.join(out, `${c.id}.png`) })
    const reply = await page.locator('.ai-ai p').last().innerText()
    const code = await page.locator('.cm-content').innerText()
    const report = isLive ? '' : /渲染成功。[^"]*/.exec(JSON.stringify(claude.requests.at(-1).body.messages.at(-1)))[0]
    await accept.click()
    await page.getByText(/^已写入/).waitFor()
    const after = await exportSong()

    const [first, bars] = c.hear
    const result = { id: c.id, entry: c.entry, request: c.request, reply, report, code: isLive ? code : c.code }
    for (const [name, file] of Object.entries({ before, after })) {
      const cut = path.join(out, `${c.id}-${name}.wav`)
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-ss', String((first - 1) * BAR), '-t', String(bars * BAR), '-c:a', 'pcm_s24le', cut])
      result[name] = loudness(cut)
      const fade = `volume=${TARGET - result[name]}dB,alimiter=limit=0.97:level=0,afade=t=out:st=${bars * BAR - 0.05}:d=0.05`
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', cut, '-af', fade, '-c:a', 'libmp3lame', '-b:a', '160k', cut.replace('.wav', '.mp3')])
    }
    return result
  } catch (e) {
    await page.screenshot({ path: path.join(out, `${c.id}-failure.png`) })
    return { id: c.id, error: e.message }
  } finally {
    await close()
    claude?.close()
  }
}

const wanted = cases.filter((c) => only.length === 0 || only.includes(c.id))
const results = []
for (let i = 0; i < wanted.length; i += 3) results.push(...(await Promise.all(wanted.slice(i, i + 3).map(run))))
await writeFile(path.join(out, 'results.json'), JSON.stringify(results, null, 2))
for (const { id, error, before, after, report } of results) console.log(error ? `FAILED ${id}: ${error}` : `${id}: ${before} -> ${after} LUFS. ${report}`)
if (results.some((r) => r.error)) process.exitCode = 1
