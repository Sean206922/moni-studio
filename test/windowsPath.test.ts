import { expect, it } from 'vitest'
import { foldersIn } from '../server/windowsPath'

it('reads the folders of PATH from what the registry prints', () => {
  const printed = '\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\.local\\bin;"D:\\工具 箱";;%NOTHING%\\x\r\n\r\n'
  expect(foldersIn(printed, { UserProfile: 'C:\\Users\\小明' })).toEqual(['C:\\Users\\小明\\.local\\bin', 'D:\\工具 箱', '%NOTHING%\\x'])
  expect(foldersIn('', {})).toEqual([])
})
