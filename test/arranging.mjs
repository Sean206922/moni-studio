import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { exportSong, openDemo, parseFile } from './browser.mjs'

/** Fades, reverse, bounce, markers, time and the order of tracks. */
const { page, url, song, errors, close } = await openDemo()
page.setDefaultTimeout(10_000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const clip = (track, index) => page.locator('.track').nth(track).locator('.clip').nth(index)
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const read = async () => {
  await saved()
  return parseFile(await readFile(path.join(song, 'song.json'), 'utf8'))
}
const at = (place) => page.waitForFunction((p) => document.querySelector('.position').textContent === p, place)
const BAR = (4 * 60 * 44100) / 132
/** The third track without effects. */
const raw = async () => {
  const file = await exportSong(page, '分轨，无效果')
  const folder = await mkdtemp(path.join(tmpdir(), 'raw-'))
  execFileSync('unzip', ['-q', await file.path(), '-d', folder])
  const wav = await readFile(path.join(folder, (await readdir(folder)).sort().at(-1)))
  return Float32Array.from({ length: (wav.length - 44) / 6 }, (_, i) => wav.readIntLE(44 + i * 6, 3) / 0x7fffff)
}
const level = (x, from, to) => Math.sqrt(x.subarray(Math.round(from * BAR), Math.round(to * BAR)).reduce((sum, v) => sum + v * v, 0) / ((to - from) * BAR))
const drag = async (from, dx, dy = 0) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 3 })
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 3 })
  await page.mouse.up()
}
const choose = async (target, name, position) => {
  await target.click({ button: 'right', position })
  await page.getByRole('menuitem', { name, exact: false }).click()
}

try {
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
  const before = await raw()
  await clip(2, 0).click()
  await page.keyboard.press('r')
  const { startBar, bars } = (await read()).tracks[2].clips[0]
  const after = await raw()
  const [from, to] = [Math.round((startBar - 1) * BAR), Math.round((startBar - 1 + bars) * BAR)]
  let off = 0
  for (let i = 2000; i < to - from - 2000; i++) off = Math.max(off, Math.abs(after[from + i] - before[to - 1 - i]))
  assert.ok(off < 0.02, `${off}`)
  await page.keyboard.press('r')
  assert.equal((await read()).tracks[2].clips[0].reverse, undefined)
  step('a clip plays backwards, sample by sample')

  const box = await clip(2, 0).boundingBox()
  await drag({ x: box.x + 5, y: box.y + 22 }, 56)
  assert.equal((await read()).tracks[2].clips[0].fadeIn, 1)
  const faded = await raw()
  assert.ok(level(faded, startBar - 1, startBar - 0.75) < level(before, startBar - 1, startBar - 0.75) * 0.45)
  await page.keyboard.press('0')
  assert.equal(level(await raw(), startBar - 1, startBar), 0)
  await page.keyboard.press('0')
  const gain = page.getByRole('slider', { name: '增益', exact: true })
  await page.getByRole('button', { name: '片段', exact: true }).click()
  await gain.focus()
  await page.keyboard.press('PageDown')
  assert.ok((await read()).tracks[2].clips[0].gain < 0.8)
  await gain.dblclick()
  assert.equal((await read()).tracks[2].clips[0].gain, undefined)
  step('fades, gain and switching off a clip')

  const whole = await raw()
  await clip(2, 0).click()
  await page.keyboard.press('Control+j')
  await page.locator('.clip.outside').waitFor()
  const [, bounced] = (await read()).tracks[2].clips
  assert.match(bounced.src, /^audio\/pluck/)
  const same = await raw()
  for (const at of [0, 0.5, 1, 1.5]) assert.ok(Math.abs(level(same, startBar - 1 + at, startBar - 0.5 + at) - level(whole, startBar - 1 + at, startBar - 0.5 + at)) < 1e-4)
  await page.screenshot({ path: path.join(tmpdir(), 'arranging-audio.png') })
  await page.keyboard.press('Control+z')
  assert.equal((await read()).tracks[2].clips.length, 2)
  step('clips become audio that sounds the same')

  const strip = page.locator('.marker-strip')
  await strip.dblclick({ position: { x: 1, y: 8 } })
  await strip.dblclick({ position: { x: 56 * 4 + 1, y: 8 } })
  await page.locator('.marker').nth(1).dblclick()
  await page.getByLabel('标记名称').fill('副歌')
  await page.keyboard.press('Enter')
  assert.deepEqual((await read()).markers.map((m) => [m.bar, m.name]), [[1, '标记 1'], [5, '副歌']])
  await page.keyboard.press('Home')
  await page.keyboard.press('.')
  await at('5.1.1')
  await page.keyboard.press(',')
  await at('1.1.1')
  await choose(page.locator('.marker').first(), '循环这一段')
  const range = await page.locator('.loop-range').evaluate((e) => [e.style.left, e.style.width])
  assert.deepEqual(range, ['0px', `${4 * 56}px`])
  step('markers have names, can be reached with keys and loop their section')

  const starts = async () => (await read()).tracks.map((t) => t.clips.map((c) => c.startBar).sort((a, b) => a - b))
  const original = await starts()
  await choose(page.locator('.ruler'), '删除循环区域', { x: 10, y: 10 })
  assert.equal((await starts())[0][0], original[0][0] - 4)
  assert.deepEqual((await read()).markers.map((m) => [m.bar, m.name]), [[1, '副歌']])
  await page.keyboard.press('Control+z')
  await choose(page.locator('.ruler'), '插入空白', { x: 10, y: 10 })
  assert.deepEqual(await starts(), original.map((bars) => bars.map((bar) => bar + 4)))
  await page.keyboard.press('Control+z')
  await choose(page.locator('.ruler'), '复制循环区域', { x: 10, y: 10 })
  assert.equal((await starts())[0][0], original[0][0] + 4)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await starts(), original)
  step('time goes in and out on all tracks at once')

  const names = async () => (await read()).tracks.map((t) => t.name)
  const head = await page.locator('.head').first().boundingBox()
  await drag({ x: head.x + 7, y: head.y + 70 }, 0, 80)
  assert.deepEqual(await names(), ['和弦', '鼓和贝斯', '旋律'])
  assert.match(await page.locator('.track').nth(1).getAttribute('class'), /hue-0/)
  await choose(page.locator('.head').first(), '复制轨道', { x: 7, y: 70 })
  assert.deepEqual(await names(), ['和弦', '和弦', '鼓和贝斯', '旋律'])
  await page.locator('.head').nth(2).getByRole('button', { name: '鼓和贝斯：独奏' }).click({ modifiers: ['Control'] })
  assert.deepEqual((await read()).tracks.map((t) => t.solo), [false, false, true, false])
  await page.locator('.head').nth(3).getByRole('button', { name: '旋律：独奏' }).click({ modifiers: ['Control'] })
  assert.deepEqual((await read()).tracks.map((t) => t.solo), [false, false, false, true])
  step('tracks change places, are copied, and one of them plays alone')

  await page.locator('.grid-choice').click()
  await page.getByRole('menuitemradio', { name: '1/16' }).click()
  await page.locator('.grid-choice').click()
  await page.getByRole('menuitemradio', { name: '三连音' }).click()
  await page.getByText('网格 1/16 三连音').waitFor()
  await page.getByText('网格 1/16 三连音').click()
  await page.getByRole('menuitemradio', { name: '三连音' }).click()
  await page.locator('.grid-choice').click()
  await page.getByRole('menuitemradio', { name: '自动' }).click()
  for (let i = 0; i < 5; i++) {
    await button('打拍测速').click()
    await page.waitForTimeout(500)
  }
  await page.waitForFunction(() => document.querySelector('.tempo input').value !== '132')
  await page.waitForTimeout(1300)
  await page.waitForFunction(() => !/waiting|rendering/.test([...document.querySelectorAll('.clip')].map((c) => c.className).join()), null, { timeout: 30_000 })
  const { bpm } = await read()
  assert.ok(bpm >= 100 && bpm <= 122, String(bpm))
  step('the grid can be set, and the tempo tapped')

  await page.locator('.browser .source', { hasText: 'pluck' }).first().hover()
  const listen = button('试听 pluck').first()
  await listen.click()
  assert.equal(await listen.getAttribute('aria-pressed'), 'true')
  await listen.click()
  await page.waitForFunction(() => !document.querySelector('.listen[aria-pressed="true"]'))
  step('sounds can be heard from the browser')

  assert.deepEqual(errors, [])
} finally {
  await close()
}
