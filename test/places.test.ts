import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { Library } from '../server/library'
import { chosenHome, songsIn } from '../server/places'

test('songs are in the chosen folder, and a broken choice is not passed over', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'places-'))
  expect(chosenHome(dir)).toBe(undefined)
  expect(songsIn(undefined, dir)).toBe(path.join(dir, 'Moni'))
  await writeFile(path.join(dir, 'places.json'), `\uFEFF${JSON.stringify({ home: dir })}`)
  expect(songsIn(chosenHome(dir))).toBe(path.join(dir, 'songs'))
  await writeFile(path.join(dir, 'places.json'), '{ "home": "music" }')
  expect(() => chosenHome(dir)).toThrow('places.json')
  // The folder from before the program had its name.
  await mkdir(path.join(dir, 'music-ide'))
  expect(songsIn(undefined, dir)).toBe(path.join(dir, 'music-ide'))
})

test('without the folder for songs and without a sample, nothing is made elsewhere', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'places-'))
  await writeFile(path.join(dir, 'file'), '')
  await expect(Library.open({ sample: path.join(dir, 'none'), songsDir: path.join(dir, 'file', 'songs'), settingsDir: dir })).rejects.toThrow()
})
