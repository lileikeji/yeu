import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { StreamingZip } from '../server/utils/zip-archive'

interface ZipEntryView {
  name: string
  crc: number
  size: number
  body: Buffer
}

/** 只解析本模块写出来的那些字段，够核对条目名、CRC、长度与内容。 */
function readZipEntries(buffer: Buffer): ZipEntryView[] {
  const endOffset = buffer.length - 22
  assert.equal(buffer.readUInt32LE(endOffset), 0x06054b50, '缺少 EOCD')
  const count = buffer.readUInt16LE(endOffset + 10)
  let cursor = buffer.readUInt32LE(endOffset + 16)
  const entries: ZipEntryView[] = []
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50, '中央目录签名不对')
    const crc = buffer.readUInt32LE(cursor + 16)
    const size = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    entries.push({ name, crc, size, body: buffer.subarray(dataStart, dataStart + size) })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

function crc32Reference(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

test('StreamingZip.addStream：分块写入的条目能被标准结构解析，CRC 与长度都对得上', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'yeu-zip-test-'))
  const target = join(workDir, 'bundle.zip')
  try {
    const zip = new StreamingZip(target)
    await zip.add('说明.txt', new TextEncoder().encode('hello'))
    const chunkSize = 4096
    const total = chunkSize * 3 + 17
    async function* chunks(): AsyncIterable<Uint8Array> {
      let written = 0
      let seed = 7
      while (written < total) {
        const length = Math.min(chunkSize, total - written)
        const chunk = new Uint8Array(length)
        for (let index = 0; index < length; index += 1) {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff
          chunk[index] = seed & 0xff
        }
        written += length
        yield chunk
      }
    }
    const written = await zip.addStream('视频/大文件.mp4', chunks())
    await zip.finish()

    assert.equal(written, total, 'addStream 应返回实际写入字节数')
    const entries = readZipEntries(await readFile(target))
    assert.deepEqual(entries.map(entry => entry.name), ['说明.txt', '视频/大文件.mp4'])
    const big = entries[1]!
    assert.equal(big.size, total)
    assert.equal(big.crc, crc32Reference(big.body))
    assert.equal(entries[0]!.body.toString('utf8'), 'hello')
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})

test('StreamingZip.addStream：空文件也能写进去，目录项长度为 0', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'yeu-zip-test-'))
  const target = join(workDir, 'empty.zip')
  try {
    const zip = new StreamingZip(target)
    async function* nothing(): AsyncIterable<Uint8Array> {}
    assert.equal(await zip.addStream('空.bin', nothing()), 0)
    await zip.finish()
    const entries = readZipEntries(await readFile(target))
    assert.equal(entries.length, 1)
    assert.equal(entries[0]!.size, 0)
    assert.equal(entries[0]!.body.length, 0)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})
