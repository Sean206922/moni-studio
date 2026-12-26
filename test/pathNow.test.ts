import { expect, it } from 'vitest'
import { foldersIn, shellPath } from '../server/pathNow'

it('reads the folders of PATH from what the registry prints', () => {
  const printed = '\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\.local\\bin;"D:\\工具 箱";;%NOTHING%\\x\r\n\r\n'
  expect(foldersIn(printed, { UserProfile: 'C:\\Users\\小明' })).toEqual(['C:\\Users\\小明\\.local\\bin', 'D:\\工具 箱', '%NOTHING%\\x'])
  expect(foldersIn('', {})).toEqual([])
})

it.skipIf(process.platform === 'win32')('asks the shell for PATH, whatever else the shell prints', async () => {
  expect(await shellPath({ SHELL: '/bin/sh', PATH: '/opt/homebrew/bin:/usr/bin:/bin' })).toEqual(expect.arrayContaining(['/usr/bin', '/bin']))
  expect(await shellPath({ SHELL: '/nowhere/sh', PATH: '/usr/bin' })).toEqual([])
})
