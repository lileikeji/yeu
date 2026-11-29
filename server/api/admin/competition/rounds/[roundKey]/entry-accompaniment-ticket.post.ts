import { z } from 'zod'
import {
  ensureCompetitionEvent,
  getRoundByKey,
  listRoundEntryRows
} from '../../../../../modules/competition/service'
import {
  requireCompetitionRoundKey,
  resolveCompetitionContentId
} from '../../../../../utils/competition-admin'
import { cosConfig, newAccompanimentKey, presignCosPut } from '../../../../../utils/cos-storage'
import { VIDEO_FILE_EXTENSIONS, VIDEO_MIME_BY_EXTENSION } from '../../../../../../shared/video-formats'
import { useAdminRequest } from '../../../../../utils/http'
import { parseBody } from '../../../../../utils/validation'

const schema = z.object({
  entryId: z.string().min(1).max(64),
  filename: z.string().trim().min(1).max(120)
}).strict()

const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav', 'aac', 'ogg', 'flac'] as const
const VIDEO_EXTENSIONS: readonly string[] = VIDEO_FILE_EXTENSIONS

/**
 * 以扩展名定 MIME：预签名 PUT 的 content-type 与浏览器 PUT 的必须一致，
 * 浏览器自报的 file.type 不可信（m4a 有时报 video/mp4）。
 */
const MIME_BY_EXTENSION: Record<string, string> = {
  ...VIDEO_MIME_BY_EXTENSION,
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac'
}

/**
 * 后台代传伴奏（以及决赛第二首背景视频）：先拿直传地址，字节直接进对象存储。
 * 以前音频走 base64 JSON，几百 MB 的伴奏会把 Node 进程顶到 cgroup 上限后假死，
 * 让整站 API 一起超时，所以统一改成直传。
 */
export default defineEventHandler(async (event) => {
  const { client, session } = useAdminRequest(event)
  const contentId = resolveCompetitionContentId(client, session)
  const roundKey = requireCompetitionRoundKey(event)
  const input = await parseBody(event, schema)

  const competition = ensureCompetitionEvent(client, contentId)
  const round = getRoundByKey(client, competition.id, roundKey)
  if (!listRoundEntryRows(client, round.id).some(entry => entry.id === input.entryId)) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Entry not found',
      data: { code: 'ENTRY_NOT_FOUND', message: '名单里没有这条记录' }
    })
  }
  const config = cosConfig()
  if (!config) {
    throw createError({
      statusCode: 503,
      statusMessage: 'Storage not configured',
      data: { code: 'STORAGE_NOT_CONFIGURED', message: '还没配对象存储，走普通上传' }
    })
  }

  const videoRound = roundKey === 'final2'
  const extension = input.filename.split('.').at(-1)?.toLowerCase() || ''
  const allowed: readonly string[] = videoRound ? VIDEO_EXTENSIONS : AUDIO_EXTENSIONS
  if (!allowed.includes(extension)) {
    throw createError({
      statusCode: 422,
      statusMessage: 'Unsupported upload type',
      data: videoRound
        ? { code: 'FINAL_VIDEO_REQUIRED', message: '背景收视频文件（MP4 / MOV / MKV / AVI / WEBM 等都能传）' }
        : { code: 'UNSUPPORTED_AUDIO', message: '只收 mp3 / m4a / wav / aac / ogg / flac 这些音频格式' }
    })
  }
  const mime = MIME_BY_EXTENSION[extension] ?? (videoRound ? 'video/mp4' : 'audio/mpeg')
  const key = newAccompanimentKey(config, extension)
  return {
    key,
    uploadUrl: presignCosPut(config, key, mime, 900),
    contentType: mime,
    expiresIn: 900
  }
})
