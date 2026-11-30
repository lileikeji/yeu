import { setCompetitionEntryAccompanimentSchema } from '../../../../../../shared/schemas/server'
import type { CompetitionEntryAccompaniment } from '../../../../../../shared/types'
import {
  commitAccompanimentKey,
  ensureCompetitionEvent,
  getAdminCompetitionPayload,
  getRoundByKey,
  setEntryAccompaniment
} from '../../../../../modules/competition/service'
import { writeAudit } from '../../../../../utils/audit'
import {
  requireCompetitionRoundKey,
  resolveCompetitionContentId
} from '../../../../../utils/competition-admin'
import { cosConfig, headCosObject } from '../../../../../utils/cos-storage'
import { useAdminRequest } from '../../../../../utils/http'
import { MAX_UPLOAD_JSON_BODY_BYTES, parseBody } from '../../../../../utils/validation'
import {
  MAX_UPLOADED_AUDIO_BYTES,
  audioUploadBusyError,
  beginAudioUpload,
  endAudioUpload
} from '../../../../../utils/uploaded-audio'

const MAX_VIDEO_BYTES = 1024 * 1024 * 1024
/** 对象存储没配好时的兜底通道：再大就让进程替几百兆 base64 赔内存，不如直接报错让人转码。 */
const MAX_FALLBACK_INLINE_BYTES = 100 * 1024 * 1024

/**
 * 扩展名定 MIME：预签名 PUT 与浏览器 PUT 用的是同一套 content-type，
 * 浏览器自报的 file.type 不可信（m4a 有时报 video/mp4）。
 */
const MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  wav: 'audio/wav',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac'
}

function mimeFor(name: string): string {
  const extension = name.split('.').at(-1)?.toLowerCase() || ''
  return MIME_BY_EXTENSION[extension] ?? ''
}

/** 后台代传伴奏：选手不会传（比如 iOS 选不到微信文件）时，工作人员在这里补。 */
export default defineEventHandler(async (event) => {
  const { client, session } = useAdminRequest(event)
  const contentId = resolveCompetitionContentId(client, session)
  const roundKey = requireCompetitionRoundKey(event)
  if (!beginAudioUpload()) throw audioUploadBusyError()
  let input: ReturnType<typeof setCompetitionEntryAccompanimentSchema.parse>
  let saved: CompetitionEntryAccompaniment
  try {
    input = await parseBody(event, setCompetitionEntryAccompanimentSchema, { maxBytes: MAX_UPLOAD_JSON_BODY_BYTES })
    const competition = ensureCompetitionEvent(client, contentId)
    const round = getRoundByKey(client, competition.id, roundKey)
    const videoRound = roundKey === 'final2'
    if (input.key) {
      if (!input.size || input.size <= 0) {
        throw createError({
          statusCode: 422,
          statusMessage: 'Validation failed',
          data: { code: 'VALIDATION_ERROR', message: '缺少文件大小', field: 'size' }
        })
      }
      const limit = videoRound ? MAX_VIDEO_BYTES : MAX_UPLOADED_AUDIO_BYTES
      if (input.size > limit) {
        throw createError({
          statusCode: 413,
          statusMessage: 'Payload too large',
          data: videoRound
            ? { code: 'PAYLOAD_TOO_LARGE', message: '决赛背景视频不能超过 1GB' }
            : { code: 'PAYLOAD_TOO_LARGE', message: '伴奏不能超过 400MB，请先转成 128kbps 的 mp3 再传' }
        })
      }
      const config = cosConfig()
      if (!config) {
        throw createError({
          statusCode: 503,
          statusMessage: 'Storage not configured',
          data: { code: 'STORAGE_NOT_CONFIGURED', message: '还没配对象存储，先用小文件直传' }
        })
      }
      if (!input.key.startsWith(`${config.prefix}/`)) {
        throw createError({
          statusCode: 422,
          statusMessage: 'Bad key',
          data: { code: 'INVALID_KEY', message: '上传路径不对' }
        })
      }
      const head = await headCosObject(config, input.key)
      if (!head) {
        throw createError({
          statusCode: 409,
          statusMessage: 'Object missing',
          data: { code: 'OBJECT_MISSING', message: '没在存储里找到这个文件，重传一次' }
        })
      }
      if (head.size <= 0 || head.size > limit) {
        throw createError({
          statusCode: 413,
          statusMessage: 'Payload too large',
          data: { code: 'PAYLOAD_TOO_LARGE', message: '文件太大，请压缩后再传' }
        })
      }
      const name = input.filename?.trim() || input.key.split('/').at(-1) || (videoRound ? '决赛背景视频.mp4' : '伴奏.mp3')
      const expectedMime = mimeFor(name)
      const contentType = head.contentType
      // 决赛背景收任意视频容器，统一由服务端转成 H.264 MP4；音频仍按扩展名对齐 MIME。
      const typeOk = videoRound
        ? !contentType || contentType.startsWith('video/') || contentType === 'application/octet-stream'
        : !expectedMime
          || contentType === expectedMime
          || contentType === 'application/octet-stream'
          || (expectedMime === 'audio/mp4' && contentType === 'video/mp4')
      if (!typeOk) {
        throw createError({
          statusCode: 422,
          statusMessage: 'Unsupported type',
          data: videoRound
            ? { code: 'UNSUPPORTED_VIDEO', message: '背景收视频文件（MP4 / MOV / MKV / AVI / WEBM 等都能传）' }
            : { code: 'UNSUPPORTED_AUDIO', message: '只收 mp3 / m4a / wav / aac / ogg / flac 这些音频格式' }
        })
      }
      saved = await commitAccompanimentKey(
        client,
        round,
        input.entryId,
        { key: input.key, name, size: head.size },
        undefined,
        { allowFinalVideo: videoRound }
      )
    } else {
      if (!input.data) {
        throw createError({
          statusCode: 422,
          statusMessage: 'Validation failed',
          data: { code: 'VALIDATION_ERROR', message: '缺少上传内容', field: 'data' }
        })
      }
      const bytes = Buffer.from(input.data, 'base64')
      if (bytes.byteLength > MAX_FALLBACK_INLINE_BYTES) {
        throw createError({
          statusCode: 413,
          statusMessage: 'Payload too large',
          data: {
            code: 'INLINE_UPLOAD_TOO_LARGE',
            message: `超过 ${Math.floor(MAX_FALLBACK_INLINE_BYTES / 1024 / 1024)}MB 的伴奏要走对象存储直传，请先把文件压到 128kbps 的 mp3 再传`
          }
        })
      }
      saved = await setEntryAccompaniment(client, round, input.entryId, {
        filename: input.filename ?? '',
        data: bytes
      })
    }
  } finally {
    endAudioUpload()
  }

  writeAudit(client, event, {
    actorAdminId: session.admin.id,
    action: 'competition.entry_accompaniment',
    entityType: 'competition_round_entry',
    entityId: input.entryId,
    details: { key: roundKey, name: saved.name, size: saved.size }
  })

  return { accompaniment: saved, payload: getAdminCompetitionPayload(client, contentId) }
})
