import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 把任意容器的视频转成浏览器放得出来的 H.264 MP4。
 *
 * 现场电脑是 Windows Chrome、选手手机放完还能在评委机上看回放，只有 H.264 + yuv420p
 * 是通吃的组合：MOV / MKV / AVI / WEBM、以及 iPhone 默认的 HEVC，不转就会黑屏。
 *
 * 编码器优先 libx264（画质/体积均衡），发行版自带的 ffmpeg 没编 x264 时退回 libopenh264；
 * 两个都没有就返回 false，调用方保留原文件，不阻断上传。
 */
const H264_ENCODERS = ['libx264', 'libopenh264'] as const

let encoderProbe: Promise<string | null> | null = null

function ffmpegBinary(): string {
  return process.env.FFMPEG_BIN?.trim() || 'ffmpeg'
}

function availableH264Encoder(): Promise<string | null> {
  encoderProbe ??= new Promise(resolve => {
    const child = spawn(ffmpegBinary(), ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'ignore'] })
    let output = ''
    child.stdout?.on('data', chunk => {
      output += String(chunk)
    })
    child.on('error', () => resolve(null))
    child.on('close', () => {
      resolve(H264_ENCODERS.find(name => new RegExp(`\\b${name}\\b`).test(output)) ?? null)
    })
  })
  return encoderProbe
}

function encoderArgs(encoder: string): string[] {
  if (encoder === 'libx264') {
    return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p']
  }
  return ['-c:v', 'libopenh264', '-b:v', '2000k', '-pix_fmt', 'yuv420p']
}

function transcodeArgs(encoder: string, source: string, target: string): string[] {
  return [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    source,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    // 现场是投影/电视，宽度超过 1920 没有意义，还会把 4 核服务器拖到几分钟以上。
    '-vf',
    // 注意：滤镜串里的逗号是 ffmpeg 的分隔符，表达式里的逗号必须转义，否则 ffmpeg 报
    // No such filter: 'iw)/2)*2:-2'。spawn 传 argv 时这个反斜杠也要原样带着。
    'scale=trunc(min(1920\\,iw)/2)*2:-2',
    ...encoderArgs(encoder),
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    '-max_muxing_queue_size',
    '1024',
    target
  ]
}

function runFfmpeg(args: string[]): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(ffmpegBinary(), args, { stdio: 'ignore' })
    child.on('error', () => resolve(false))
    child.on('close', code => resolve(code === 0))
  })
}

/** 本地文件转 MP4：成功返回 true，ffmpeg 缺失或转码失败返回 false。 */
export async function transcodeFileToMp4(source: string, target: string): Promise<boolean> {
  const encoder = await availableH264Encoder()
  if (!encoder) return false
  return runFfmpeg(transcodeArgs(encoder, source, target))
}

/**
 * 只换封装、不重编码：H.264 的 MOV/MKV/AVI 转成 MP4 只要几百毫秒，
 * 比起整段转码省掉几分钟 CPU。音频一律重编成 AAC——ffmpeg 会把 PCM 原样塞进 MP4，
 * 浏览器放这种文件只有画面没有声音。
 */
export async function remuxToMp4(source: string, target: string): Promise<boolean> {
  return runFfmpeg([
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    source,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    '-max_muxing_queue_size',
    '1024',
    target
  ])
}

/** 内存里的一段视频转 MP4；只在文件很小时用（大文件走 COS + 临时文件）。 */
export async function transcodeVideoToMp4(input: Uint8Array, extension = 'bin'): Promise<Uint8Array | null> {
  const dir = await mkdtemp(join(tmpdir(), 'yeu-video-'))
  const source = join(dir, `input.${extension.replace(/[^a-z0-9]/gi, '') || 'bin'}`)
  const target = join(dir, 'output.mp4')
  try {
    await writeFile(source, input)
    if (!(await transcodeFileToMp4(source, target))) return null
    const output = new Uint8Array(await readFile(target))
    return output.byteLength > 0 ? output : null
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
