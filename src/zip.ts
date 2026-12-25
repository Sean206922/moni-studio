/** A plain ZIP without compression: audio hardly gets smaller, and this way it needs no library. */
export function zip(files: { name: string; bytes: Uint8Array<ArrayBuffer> }[]): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = []
  const index: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  for (const { name, bytes } of files) {
    const title = new TextEncoder().encode(name)
    const sum = crc32(bytes)
    // The same facts stand before each file and again in the index at the end.
    const facts = (view: DataView, from: number) => {
      view.setUint16(from, 20, true)
      view.setUint16(from + 2, 0x0800, true) // names are UTF-8
      view.setUint16(from + 4, 0, true)
      view.setUint32(from + 6, 0x00210000, true) // 1980-01-01, the earliest date there is
      view.setUint32(from + 10, sum, true)
      view.setUint32(from + 14, bytes.length, true)
      view.setUint32(from + 18, bytes.length, true)
      view.setUint16(from + 22, title.length, true)
    }
    const local = new Uint8Array(30 + title.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    facts(localView, 4)
    local.set(title, 30)
    parts.push(local, bytes)

    const entry = new Uint8Array(46 + title.length)
    const entryView = new DataView(entry.buffer)
    entryView.setUint32(0, 0x02014b50, true)
    entryView.setUint16(4, 20, true)
    facts(entryView, 6)
    entryView.setUint32(42, at, true)
    entry.set(title, 46)
    index.push(entry)
    at += local.length + bytes.length
  }
  const end = new Uint8Array(22)
  const view = new DataView(end.buffer)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, files.length, true)
  view.setUint16(10, files.length, true)
  view.setUint32(12, index.reduce((sum, { length }) => sum + length, 0), true)
  view.setUint32(16, at, true)
  return new Blob([...parts, ...index, end], { type: 'application/zip' })
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
  return n
})

export function crc32(bytes: Uint8Array): number {
  let sum = 0xffffffff
  for (const byte of bytes) sum = TABLE[(sum ^ byte) & 0xff]! ^ (sum >>> 8)
  return (sum ^ 0xffffffff) >>> 0
}
