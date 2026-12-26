import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from './browser.mjs'

/** The code lights up with what is heard: in the editor, and on the stage. The song is as long as a real one. */
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const dir = path.join(home, 'Music', 'music-ide', '长歌')
await mkdir(path.join(dir, 'blocks'), { recursive: true })
const SOUNDS = [
  (i) => `s("bd*4, ~ sd ~ sd").gain(${0.5 + i / 100})`,
  (i) => `s("hh*16")\n  .gain("0.${3 + (i % 4)} 0.2")\n  .hpf(6000)`,
  (i) => `note("a1 [a1 c2] e2 <g2 d2>")\n  .s("sawtooth")\n  .lpf(${300 + i * 10})\n  .decay(0.2).sustain(0.3)`,
  (i) => `note("<[a3,c4,e4] [f3,a3,c4] [g3,b3,d4] [e3,g3,b3]>")\n  .s("triangle").attack(0.05).release(0.${1 + (i % 5)})`,
  // Longer than its place on the stage.
  (i) => `// 旋律 ${i}\n// 说明\n${'// 一行\n'.repeat(30)}note("e4 g4 a4 b4 a4 g4 e4 d4").s("square").gain(0.${2 + (i % 3)})\n  .lpf(sine.range(400, 2400).slow(4))`,
]
/** Tracks that come and go. */
const isIn = (t, c) => t < 3 || (t === 3 ? c !== 1 : c > 1)
const song = { version: 1, bpm: 240, blocks: {}, tracks: [] }
for (let t = 0; t < 5; t++) {
  const clips = []
  for (let c = 0; c < 15; c++) {
    const id = `t${t}-c${c}`
    song.blocks[id] = { bars: 4 }
    await writeFile(path.join(dir, 'blocks', `${id}.js`), SOUNDS[t](c))
    if (isIn(t, c)) clips.push({ id: `clip-${id}`, src: `blocks/${id}.js`, startBar: 1 + c * 4, bars: 4 })
  }
  song.tracks.push({ id: `track${t}`, name: ['鼓', '踩镲', '贝斯', '和弦', '旋律'][t], volume: 0.5, pan: 0, mute: false, solo: false, clips })
}
await writeFile(path.join(dir, 'song.json'), JSON.stringify(song))
const { MUSIC_IDE_SONGS: _, CLAUDECODE: __, ...env } = process.env
const { page, url, errors, close: quit } = await openDemo({ blank: true, env: { ...env, HOME: home, USERPROFILE: home } })
page.setDefaultTimeout(15_000)
const step = (name) => console.log(`ok  ${name}`)
const lit = (where) => page.locator(`${where} .lit`).allInnerTexts()
/** What has been lit within a while, because every moment looks different. */
const seen = async (where, ms) => {
  const all = new Set()
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(30)) for (const text of await lit(where)) all.add(text)
  return [...all].sort()
}

try {
  await page.goto(url)
  await page.locator('.browser').getByText('长歌', { exact: true }).click()
  await page.locator('.clip').nth(71).waitFor()
  await page.locator('.status [role=status]').getByText('渲染中').waitFor({ state: 'detached', timeout: 60_000 }).catch(() => {})
  await page.waitForFunction(() => !document.querySelector('.status [role=status]').textContent, null, { timeout: 60_000 })

  await page.locator('.clip', { hasText: 't2-c0' }).click()
  await page.locator('.cm-content', { hasText: 'a1 [a1 c2]' }).waitFor()
  assert.deepEqual(await lit('.editor'), [])
  await page.keyboard.press('Home')
  await page.keyboard.press('Space')
  assert.deepEqual(await seen('.editor', 2600), ['a1', 'c2', 'd2', 'e2', 'g2', 'sawtooth'])
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-code.png') })
  step('the notes that are heard have a frame in the editor')

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('.gain(0.5)')
  await page.waitForTimeout(100)
  assert.deepEqual(await seen('.editor', 400), [])
  await page.keyboard.press('Control+z')
  step('code that is not applied yet is not lit, because other code is heard')

  await page.locator('.timeline .corner').click({ position: { x: 3, y: 3 } })
  await page.keyboard.press('Home')
  await page.keyboard.press('l')
  await page.locator('.voice').nth(4).waitFor()
  assert.equal(await page.locator('.voice').count(), 5)
  const on = await seen('.stage', 1500)
  for (const word of ['bd', 'sd', 'hh', 'a1', 'c4']) assert.ok(on.includes(word), `${word} was never lit: ${on}`)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  step('the stage shows the code of every track that is heard')

  const places = () => page.locator('.voice').evaluateAll((all) => all.map((lane) => [lane.getAttribute('aria-label'), ...['x', 'y', 'width', 'height'].map((k) => Math.round(lane.getBoundingClientRect()[k])), getComputedStyle(lane.querySelector('.voice-code pre')).fontSize]))
  const lane = (name) => page.locator('.voice', { hasText: name })
  await page.keyboard.press('Home')
  await page.locator('.voice.waits', { hasText: '旋律' }).locator('pre.folded').getByText('note(').waitFor()
  assert.ok(!(await lane('旋律').locator('pre').innerText()).includes('说明'), 'lines that never light up take room')
  const before = await places()
  const rowsOf = (all) => Object.values(Object.groupBy(all, ([, , y]) => y)).map((row) => row.length)
  assert.deepEqual(rowsOf(before), [3, 2])
  assert.equal(await lane('旋律').locator('.lit').count(), 0)
  await page.locator('.voice.waits', { hasText: '和弦' }).waitFor()
  assert.equal(await page.getByText('小节后').count(), 0)
  assert.deepEqual(await places(), before)
  await page.locator('.voice:not(.waits)', { hasText: '旋律' }).locator('.lit').first().waitFor()
  assert.deepEqual(await places(), before)
  step('every track keeps its place and its size of letters while others come and go')

  await lane('贝斯').getByRole('button', { name: /^贝斯/ }).click()
  await page.locator('.voice.large', { hasText: '贝斯' }).waitFor()
  assert.equal(await page.locator('.voice.thin').count(), 4)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-large.png') })
  await lane('贝斯').getByRole('button', { name: /^贝斯/ }).click()
  assert.deepEqual(await places(), before)
  step('a click on the name makes one track large, and another one takes it back')

  const drag = async (grip, x, y) => {
    const box = await grip.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + x, box.y + box.height / 2 + y, { steps: 5 })
    await page.mouse.up()
  }
  const close = (a, b) => assert.ok(Math.abs(a - b) <= 2, `${a} is not ${b}`)
  await drag(page.locator('.grip.x').first(), 80, 0)
  await drag(page.locator('.grip.y').first(), 0, -60)
  const dragged = await places()
  close(dragged[0][3], before[0][3] + 80)
  close(dragged[1][3], before[1][3] - 80)
  close(dragged[2][3], before[2][3])
  close(dragged[0][4], before[0][4] - 60)
  close(dragged[4][4], before[4][4] + 60)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-dragged.png') })
  await page.keyboard.press('l')
  await page.keyboard.press('l')
  await page.locator('.voice').nth(4).waitFor()
  assert.deepEqual(await places(), dragged)
  await page.getByRole('button', { name: '还原大小' }).click()
  await page.waitForTimeout(100)
  assert.deepEqual(await places(), before)
  step('dragged lines change the sizes, which are kept until they are taken back')

  await page.getByLabel('列数').selectOption('5')
  await page.waitForFunction(() => document.querySelectorAll('.voice-row').length === 1)
  await page.getByLabel('列数').selectOption('0')
  await page.mouse.move(800, 300)
  await page.keyboard.down('Control')
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  await page.waitForTimeout(100)
  const letters = parseInt((await places())[0][5])
  assert.ok(letters > 18, `the letters are ${letters}`)
  while (parseInt((await places())[0][5]) > 14) await page.getByRole('button', { name: '缩小字号' }).click()
  step('the user chooses the columns and the size of the letters')

  await page.locator('.stage-bar select').blur()
  await page.keyboard.press('v')
  await page.locator('.stage.rows').waitFor()
  assert.deepEqual(rowsOf(await places()), [1, 1, 1, 1, 1])
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-rows.png') })
  step('V changes to one track per row')

  const { width, height } = page.viewportSize()
  await page.setViewportSize({ width, height: 440 })
  const scroll = await page.locator('.voices').evaluate((e) => [e.scrollHeight > e.clientHeight, e.querySelector('.voice').clientHeight])
  assert.deepEqual(scroll, [true, 96])
  await page.locator('.voice').nth(4).scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: '关闭现场' }).click({ trial: true })
  await page.setViewportSize({ width, height })
  await page.keyboard.press('v')
  await page.locator('.stage.tiles').waitFor()
  step('tracks that do not fit are reached by scrolling')

  const load = (ms) =>
    page.evaluate(
      (ms) =>
        new Promise((done) => {
          let [frames, worst, last] = [0, 0, performance.now()]
          const begin = last
          requestAnimationFrame(function tick(now) {
            frames++
            worst = Math.max(worst, now - last)
            last = now
            if (now - begin < ms) requestAnimationFrame(tick)
            else done({ perSecond: Math.round((frames / (now - begin)) * 1000), worst: Math.round(worst) })
          })
        }),
      ms,
    )
  const [stage] = [await load(5000)]
  await page.keyboard.press('Escape')
  await page.locator('.stage').waitFor({ state: 'detached' })
  console.log('    frames on the stage', stage, 'on the timeline', await load(3000))
  assert.ok(stage.perSecond > 25, 'the stage is too slow')

  await page.getByRole('button', { name: '现场', exact: true }).click()
  const name = await lane('贝斯').locator('small').first().innerText()
  await lane('贝斯').locator('.voice-code').click()
  await page.locator('.stage').waitFor({ state: 'detached' })
  await page.locator(`.clip[aria-pressed=true]`, { hasText: name }).waitFor()
  step('a click on the code goes to its clip on the timeline')

  await page.keyboard.press('Space')
  await page.waitForTimeout(100)
  assert.deepEqual(await lit('.editor'), [])
  assert.deepEqual(errors, [])
  step('nothing is lit while the song stands still, and no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'stage-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await quit()
}
