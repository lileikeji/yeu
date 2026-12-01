import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { remuxToMp4, transcodeFileToMp4 } from '../server/utils/video-transcode'

function hasBinary(name: string): boolean {
  return spawnSync(name, ['-version'], { stdio: 'ignore' }).status === 0
}

const ready = hasBinary('ffmpeg') && hasBinary('ffprobe')

test('transcodeFileToMp4 把 MPEG-4 的 mkv 转成浏览器能放的 H.264 MP4', { skip: ready ? false : '本机没有 ffmpeg/ffprobe，跳过' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'video-transcode-'))
  try {
    const source = join(dir, 'source.mkv')
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'mpeg4', '-c:a', 'aac', source
    ])
    const target = join(dir, 'target.mp4')
    assert.equal(await transcodeFileToMp4(source, target), true)
    assert.ok((await stat(target)).size > 0)
    const probe = execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,pix_fmt', '-of', 'csv=p=0', target
    ]).toString().trim()
    assert.match(probe, /^h264,yuv420p$/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('transcodeFileToMp4 保留没有音轨的视频', { skip: ready ? false : '本机没有 ffmpeg/ffprobe，跳过' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'video-transcode-mute-'))
  try {
    const source = join(dir, 'silent.avi')
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=240x180:rate=25:duration=1',
      '-c:v', 'mpeg4', source
    ])
    const target = join(dir, 'silent.mp4')
    assert.equal(await transcodeFileToMp4(source, target), true)
    const probe = execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', target
    ]).toString().trim()
    assert.equal(probe, 'h264')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/** MP4 与 MOV 共用同一套 format_name，只能看 ftyp 的品牌（QuickTime 是 `qt  `）。 */
async function ftypBrand(path: string): Promise<string> {
  const head = await readFile(path)
  return head.subarray(4, 12).toString('latin1')
}

test('remuxToMp4 把 H.264 的 MOV 换成 MP4 封装，浏览器才放得出来', { skip: ready ? false : '本机没有 ffmpeg/ffprobe，跳过' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'video-remux-'))
  try {
    const source = join(dir, 'iphone.mov')
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', source
    ])
    assert.match(await ftypBrand(source), /^ftypqt/)
    const target = join(dir, 'target.mp4')
    assert.equal(await remuxToMp4(source, target), true)
    assert.match(await ftypBrand(target), /^ftyp(?!qt)/)
    const probe = execFileSync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'stream=codec_name,codec_type', '-of', 'csv=p=0', target
    ]).toString().trim()
    assert.match(probe, /h264,video/)
    assert.match(probe, /aac,audio/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('remuxToMp4 把 MOV 里的 PCM 音轨转成 AAC，否则浏览器只有画面没有声音', { skip: ready ? false : '本机没有 ffmpeg/ffprobe，跳过' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'video-remux-pcm-'))
  try {
    const source = join(dir, 'pcm.mov')
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', source
    ])
    const target = join(dir, 'target.mp4')
    assert.equal(await remuxToMp4(source, target), true)
    const probe = execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', target
    ]).toString().trim()
    assert.equal(probe, 'aac')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
