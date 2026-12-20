import { createHash, createHmac, randomUUID } from 'node:crypto'

/**
 * 腾讯云 COS 直传：浏览器拿预签名 PUT 地址自己把文件传上去，服务端只保管 object key。
 * 播放/下载用临时签名 GET，桶保持私有读，链接过期就失效，避免伴奏被人扒走到处传。
 *
 * 环境变量：
 *   COS_BUCKET / COS_REGION / COS_SECRET_ID / COS_SECRET_KEY
 *   COS_ACCOMPANIMENT_PREFIX（默认 competition/accompaniment）
 *   COS_CDN_HOST（可选）COS 前面挂的 CDN 加速域名，只用于读对象（播放/下载/打包）
 *   COS_CDN_SIGNED（可选）cos=地址里带 COS 签名；none=不带签名（CDN 私有桶回源）；
 *                        cdnd=CDN TypeD 鉴权，需要同时配 COS_CDN_AUTH_KEY
 *   COS_CDN_AUTH_KEY（可选）CDN 控制台「鉴权配置 TypeD」里设置的主密钥
 */
export interface CosConfig {
  bucket: string
  region: string
  secretId: string
  secretKey: string
  prefix: string
  /** CDN 加速域名；空表示不启用，读对象仍直连 COS 源站。 */
  cdnHost: string | null
  /** 读地址的鉴权方式：COS 签名 / 不带签名 / CDN TypeD 签名。 */
  cdnSignMode: CosCdnSignMode
  /** CDN TypeD 鉴权的主密钥；缺省时退回不带签名。 */
  cdnAuthKey: string | null
}

export type CosCdnSignMode = 'cos' | 'none' | 'cdnd'

/** CDN TypeD 的有效期对齐粒度：URL 在一个窗口内保持稳定，CDN 缓存才能命中。 */
const CDN_TYPE_D_WINDOW_SECONDS = 15 * 60

function parseCdnSignMode(raw: string | undefined): CosCdnSignMode {
  const value = (raw || 'cos').trim().toLowerCase()
  if (value === 'cdnd') return 'cdnd'
  if (value === '0' || value === 'none') return 'none'
  return 'cos'
}

export function cosConfig(): CosConfig | null {
  const bucket = (process.env.COS_BUCKET || '').trim()
  const region = (process.env.COS_REGION || '').trim()
  const secretId = (process.env.COS_SECRET_ID || '').trim()
  const secretKey = (process.env.COS_SECRET_KEY || '').trim()
  if (!bucket || !region || !secretId || !secretKey) return null
  return {
    bucket,
    region,
    secretId,
    secretKey,
    prefix: (process.env.COS_ACCOMPANIMENT_PREFIX || 'competition/accompaniment').replace(/^\/+|\/+$/g, ''),
    cdnHost:
      (process.env.COS_CDN_HOST || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '') || null,
    cdnSignMode: parseCdnSignMode(process.env.COS_CDN_SIGNED),
    cdnAuthKey: (process.env.COS_CDN_AUTH_KEY || '').trim() || null
  }
}

export function cosHost(config: CosConfig): string {
  return `${config.bucket}.cos.${config.region}.myqcloud.com`
}

function hmacSha1(key: string | Buffer, data: string): string {
  return createHmac('sha1', key).update(data).digest('hex')
}

function sha1(data: string): string {
  return createHash('sha1').update(data).digest('hex')
}

/** COS 的 object key：不能以 / 开头，中文等要百分号编码。 */
export function encodeCosKey(key: string): string {
  return key
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/')
}

export interface CosSignedUrlOptions {
  /** POST 用于分片上传：`?uploads` 初始化、`?uploadId` 收口。 */
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE' | 'POST'
  key: string
  expiresIn: number
  contentType?: string
  /** 桶级接口（例如 ?cors）用的 query 参数；参与签名。 */
  params?: Record<string, string>
  /** 覆盖请求域名（例如 CDN 加速域名）；默认 COS 源站域名。 */
  host?: string
}

/**
 * COS 签名 v5。`q-sign-algorithm=sha1&q-ak=…&q-sign-time=…&q-key-time=…&q-header-list=…&q-url-param-list=…&q-signature=…`
 * 参考 https://cloud.tencent.com/document/product/436/7778
 */
export function signCosUrl(config: CosConfig, options: CosSignedUrlOptions): string {
  const now = Math.floor(Date.now() / 1000)
  const keyTime = `${now};${now + options.expiresIn}`
  const encodedKey = encodeCosKey(options.key)
  const host = options.host || cosHost(config)
  const pathname = `/${encodedKey}`

  const headerPairs: Array<[string, string]> = [['host', host]]
  if (options.contentType) headerPairs.push(['content-type', options.contentType])
  headerPairs.sort((left, right) => left[0].localeCompare(right[0]))

  const headerList = headerPairs.map(([name]) => name).join(';')
  const paramPairs = Object.entries(options.params ?? {}).sort(([left], [right]) => left.localeCompare(right))
  // COS 签名要求 HTTPParameters 的参数名一律小写，而真实请求 URL 里子资源是
  // partNumber / uploadId 这种驼峰写法，所以签名名与 query 名必须分开维护。
  const signNames = paramPairs.map(([name]) => name.toLowerCase())
  const urlParamList = signNames.join(';')
  const httpHeaders = headerPairs.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')
  const httpParams = paramPairs
    .map(([, value], index) => `${signNames[index]}=${encodeURIComponent(value)}`)
    .join('&')
  const httpString = `${options.method.toLowerCase()}\n${pathname}\n${httpParams}\n${httpHeaders}\n`

  const stringToSign = `sha1\n${keyTime}\n${sha1(httpString)}\n`
  const signKey = hmacSha1(config.secretKey, keyTime)
  const signature = hmacSha1(signKey, stringToSign)

  const params = [
    'q-sign-algorithm=sha1',
    `q-ak=${config.secretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    `q-header-list=${headerList}`,
    `q-url-param-list=${urlParamList}`,
    `q-signature=${signature}`
  ].join('&')

  const query = paramPairs.length
    ? `${paramPairs.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}&${params}`
    : params
  return `https://${host}${pathname}?${query}`
}

/** 按对象扩展名推断播放用的 MIME，供 GET 覆盖响应头。 */
export function contentTypeForKey(key: string): string {
  const extension = (key.split('.').at(-1) || '').toLowerCase()
  if (extension === 'm4a' || extension === 'mp4') return 'audio/mp4'
  if (extension === 'wav') return 'audio/wav'
  if (extension === 'aac') return 'audio/aac'
  if (extension === 'ogg') return 'audio/ogg'
  if (extension === 'flac') return 'audio/flac'
  if (extension === 'zip') return 'application/zip'
  return 'audio/mpeg'
}

/**
 * 浏览器直传用的预签名 PUT 地址。
 *
 * `content-type` 故意不参与签名：微信/旧版前端会按浏览器给的 `file.type` 发
 * `video/mp4` 之类的头，一旦进签名就会 `403 SignatureDoesNotMatch`，而这类
 * 不一致完全取决于客户端缓存了哪一版 JS。对象存下来的 Content-Type 不可信，
 * 播放时一律用 `presignCosGet` 的 `response-content-type` 覆盖。
 */
export function presignCosPut(config: CosConfig, key: string, _contentType?: string, expiresIn = 900): string {
  return signCosUrl(config, { method: 'PUT', key, expiresIn })
}

/** 播放/下载用的临时 GET 地址（带 response-content-type，避免存成 video/mp4 时放不出来）。 */
export function presignCosGet(config: CosConfig, key: string, expiresIn = 6 * 60 * 60, contentType?: string): string {
  const params = { 'response-content-type': contentType || contentTypeForKey(key) }
  if (!config.cdnHost) {
    return signCosUrl(config, { method: 'GET', key, expiresIn, params })
  }
  const pathname = `/${encodeCosKey(key)}`
  if (config.cdnSignMode === 'cos') {
    return signCosUrl(config, { method: 'GET', key, expiresIn, params, host: config.cdnHost })
  }
  const contentQuery = `response-content-type=${encodeURIComponent(params['response-content-type'])}`
  // CDN TypeD：sign=md5(主密钥 + 路径 + 过期时间戳)，时间戳取秒；过期时间对齐到窗口，
  // 同一窗口内的地址完全一致，CDN 才不会因为 t 每次不同而全部 Cache Miss。
  if (config.cdnSignMode === 'cdnd' && config.cdnAuthKey) {
    const expireAt =
      Math.ceil((Math.floor(Date.now() / 1000) + expiresIn) / CDN_TYPE_D_WINDOW_SECONDS) * CDN_TYPE_D_WINDOW_SECONDS
    const sign = createHash('md5').update(`${config.cdnAuthKey}${pathname}${expireAt}`).digest('hex')
    return `https://${config.cdnHost}${pathname}?${contentQuery}&t=${expireAt}&sign=${sign}`
  }
  // 私有桶回源：地址里不带任何鉴权参数，鉴权交给 CDN 自己的服务身份。
  return `https://${config.cdnHost}${pathname}?${contentQuery}`
}

/**
 * 服务端自己读对象用的地址（ffprobe 探测、转码取源、生成海报、打包 zip）。
 *
 * 必须钉在 COS 源站域名上：生产 CVM 与桶同地域，走内网不计流量费；若让它跟着
 * `presignCosGet` 走 CDN 域名，服务器会把几百 MB 的视频再从公网拉一遍，
 * CDN 流量与 CVM 出流量两头计费，等于把内网免费的读放大成两份外网成本。
 */
export function presignCosGetInternal(
  config: CosConfig,
  key: string,
  expiresIn = 600,
  contentType?: string
): string {
  return signCosUrl(config, {
    method: 'GET',
    key,
    expiresIn,
    params: { 'response-content-type': contentType || contentTypeForKey(key) }
  })
}

/** 按展示文件名（姓名《曲目》.ext）推断播放用的 MIME。 */
export function contentTypeForName(name: string | null | undefined, fallbackKey?: string): string {
  const value = String(name || '').trim()
  const match = value.match(/\.([a-z0-9]{2,5})$/i)
  if (match) return contentTypeForKey(`x.${match[1]!.toLowerCase()}`)
  return contentTypeForKey(fallbackKey || '')
}

/**
 * 分片上传（断点续传）：
 *   1. 后端 POST `?uploads` 拿 uploadId，key 由后端生成；
 *   2. 浏览器按 partNumber 逐片 PUT（每片单独预签名，1MB~5GB，最后一片可更小）；
 *   3. 断线后后端 GET `?uploadId` 列已上传分片，前端只补缺的；
 *   4. 全部到位后后端 POST complete 收口，再 HEAD 校验大小并落库。
 * 分片 ETag 一律由后端从 ListParts 取，不依赖浏览器能否读到 ETag 响应头。
 */
export const COS_MULTIPART_PART_SIZE = 8 * 1024 * 1024
export const COS_MULTIPART_MAX_PARTS = 10000

/** 浏览器直传单个分片用的预签名 PUT。 */
export function presignCosMultipartPart(
  config: CosConfig,
  key: string,
  uploadId: string,
  partNumber: number,
  expiresIn = 3600
): string {
  return signCosUrl(config, {
    method: 'PUT',
    key,
    expiresIn,
    params: { partNumber: String(partNumber), uploadId }
  })
}

function parseUploadId(xml: string): string | null {
  return xml.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1] ?? null
}

/** 服务端发起分片上传，返回 uploadId。 */
export async function startCosMultipart(config: CosConfig, key: string): Promise<string> {
  const url = signCosUrl(config, { method: 'POST', key, expiresIn: 600, params: { uploads: '' } })
  const response = await fetch(url, { method: 'POST' })
  const text = await response.text()
  const uploadId = response.ok ? parseUploadId(text) : null
  if (!uploadId) {
    throw createError({
      statusCode: 502,
      statusMessage: 'Storage multipart init failed',
      data: { code: 'STORAGE_UPLOAD_FAILED', message: `对象存储初始化分片上传失败（${response.status}）：${text.slice(0, 200)}` }
    })
  }
  return uploadId
}

export interface CosMultipartPart {
  partNumber: number
  size: number
  etag: string
}

/** 列出已上传分片；断点续传与收口都靠它，不信任客户端上报的分片表。 */
export async function listCosMultipartParts(
  config: CosConfig,
  key: string,
  uploadId: string
): Promise<CosMultipartPart[]> {
  const url = signCosUrl(config, { method: 'GET', key, expiresIn: 300, params: { uploadId } })
  const response = await fetch(url)
  const text = await response.text()
  if (!response.ok) {
    throwMultipartStorageError(text, response.status, '查询分片')
  }
  const parts: CosMultipartPart[] = []
  for (const block of text.match(/<Part>[\s\S]*?<\/Part>/g) ?? []) {
    const partNumber = Number(block.match(/<PartNumber>(\d+)<\/PartNumber>/)?.[1] ?? 0)
    const size = Number(block.match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0)
    const etag = block.match(/<ETag>([^<]*)<\/ETag>/)?.[1] ?? ''
    if (partNumber > 0 && etag) parts.push({ partNumber, size, etag })
  }
  return parts.sort((left, right) => left.partNumber - right.partNumber)
}

/** 收口分片上传，parts 必须从 listCosMultipartParts 取，保证 ETag 可信。 */
export async function completeCosMultipart(
  config: CosConfig,
  key: string,
  uploadId: string,
  parts: CosMultipartPart[]
): Promise<void> {
  const url = signCosUrl(config, { method: 'POST', key, expiresIn: 600, params: { uploadId } })
  const body = `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${parts
    .map(part => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${part.etag}</ETag></Part>`)
    .join('')}</CompleteMultipartUpload>`
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/xml' }, body })
  if (!response.ok) {
    throwMultipartStorageError(await response.text(), response.status, '合并分片')
  }
}

/**
 * 分片会话在存储端不存在（NoSuchUpload）是选手侧最常见的一种「假故障」：
 * 分片会话过期、或者上一次上传已经被取消/合并过，本地还留着旧的 uploadId。
 * 这种要给出可以让前端自愈的错误码，而不是把 COS 的 XML 原样丢给选手看。
 */
function throwMultipartStorageError(body: string, status: number, action: string): never {
  if (body.includes('NoSuchUpload')) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Upload session lost',
      data: {
        code: 'UPLOAD_SESSION_LOST',
        message: '这次上传的会话在对象存储那边已经失效，正在重新开始一次上传'
      }
    })
  }
  throw createError({
    statusCode: 502,
    statusMessage: `Storage multipart ${action} failed`,
    data: { code: 'STORAGE_UPLOAD_FAILED', message: `对象存储${action}失败（${status}），稍后重试一次` }
  })
}

/** 取消分片上传（选手放弃或换文件时调用），失败不影响主流程。 */
export async function abortCosMultipart(config: CosConfig, key: string, uploadId: string): Promise<void> {
  const url = signCosUrl(config, { method: 'DELETE', key, expiresIn: 300, params: { uploadId } })
  await fetch(url, { method: 'DELETE' }).catch(() => undefined)
}

/** 给一声部生成新的 object key（保留扩展名）。 */
export function newAccompanimentKey(config: CosConfig, extension: string): string {
  return `${config.prefix}/${randomUUID()}.${extension.replace(/^\./, '')}`
}

/** 用 PUT 上传一段字节（服务端侧用，例如后台代传或迁移老文件）。 */
export async function putCosObject(
  config: CosConfig,
  key: string,
  data: Uint8Array,
  contentType: string
): Promise<void> {
  const url = signCosUrl(config, { method: 'PUT', key, expiresIn: 900, contentType })
  const response = await fetch(url, { method: 'PUT', body: data as unknown as BodyInit, headers: { 'Content-Type': contentType } })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`COS PUT ${response.status}: ${text.slice(0, 160)}`)
  }
}

/** 视频对象的封面图 key：同目录同名，只把扩展名换成 `.poster.jpg`。 */
export function posterKeyOf(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) return ''
  return /\.(mp4|m4v|mov)$/i.test(trimmed)
    ? trimmed.replace(/\.(mp4|m4v|mov)$/i, '.poster.jpg')
    : `${trimmed}.poster.jpg`
}

/** 删除对象：上传被服务端拒收（例如 H.265）时清掉刚传上去的残件。 */
export async function deleteCosObject(config: CosConfig, key: string): Promise<void> {
  const url = signCosUrl(config, { method: 'DELETE', key, expiresIn: 300 })
  await fetch(url, { method: 'DELETE' }).catch(() => undefined)
}

/** HEAD 校验对象是否真的存在、多大、什么类型——不能只信客户端上报。 */
export async function headCosObject(
  config: CosConfig,
  key: string
): Promise<{ size: number, contentType: string } | null> {
  const url = signCosUrl(config, { method: 'HEAD', key, expiresIn: 300 })
  const response = await fetch(url, { method: 'HEAD' })
  if (response.status === 404) return null
  if (!response.ok) return null
  const length = Number(response.headers.get('content-length') || 0)
  return { size: Number.isFinite(length) ? length : 0, contentType: response.headers.get('content-type') || '' }
}

/**
 * 从磁盘流式上传（原件包 500MB 级别不读进内存）。
 * undici 的 fetch 支持 ReadStream，但要显式 duplex: 'half'。
 */
export async function putCosObjectFromFile(
  config: CosConfig,
  key: string,
  filePath: string,
  contentType: string
): Promise<void> {
  const { createReadStream, statSync } = await import('node:fs')
  const size = statSync(filePath).size
  const url = signCosUrl(config, { method: 'PUT', key, expiresIn: 900 })
  // undici 从 node:stream 的 ReadStream 需要 duplex，类型上 body 只接受 BodyInit，这里按运行时用法断言
  const body = createReadStream(filePath) as unknown as BodyInit
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': contentType, 'Content-Length': String(size) },
    body,
    // @ts-expect-error undici 专有选项
    duplex: 'half'
  })
  if (!response.ok) {
    throw createError({
      statusCode: 502,
      statusMessage: 'Storage upload failed',
      data: { code: 'STORAGE_UPLOAD_FAILED', message: `对象存储上传失败（${response.status}）：${(await response.text()).slice(0, 200)}` }
    })
  }
}

/**
 * 大文件上传：超过一个阈值就走分片。
 * 决赛包把视频打进去后接近 600MB，单次 PUT 会挂（2026-12-01 就是 socket hang up），
 * 分片每片 8MB，断了还能靠 listCosMultipartParts 收口。
 */
export async function putCosObjectFromFileMultipart(
  config: CosConfig,
  key: string,
  filePath: string,
  contentType: string
): Promise<void> {
  const { open, stat } = await import('node:fs/promises')
  const size = (await stat(filePath)).size
  if (size <= COS_MULTIPART_PART_SIZE * 4) {
    await putCosObjectFromFile(config, key, filePath, contentType)
    return
  }
  const partCount = Math.ceil(size / COS_MULTIPART_PART_SIZE)
  if (partCount > COS_MULTIPART_MAX_PARTS) {
    throw createError({
      statusCode: 500,
      statusMessage: 'Archive too large',
      data: { code: 'STORAGE_UPLOAD_FAILED', message: `打包结果 ${size} 字节，超出对象存储分片上限，请分批导出` }
    })
  }
  const handle = await open(filePath, 'r')
  const uploadId = await startCosMultipart(config, key)
  try {
    let position = 0
    let partNumber = 0
    while (position < size) {
      partNumber += 1
      const length = Math.min(COS_MULTIPART_PART_SIZE, size - position)
      const buffer = Buffer.allocUnsafe(length)
      const { bytesRead } = await handle.read(buffer, 0, length, position)
      if (bytesRead !== length) throw new Error(`读取打包结果失败：期望 ${length} 字节，实际 ${bytesRead}`)
      position += length
      const url = presignCosMultipartPart(config, key, uploadId, partNumber, 3600)
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buffer
      })
      if (!response.ok) {
        throw createError({
          statusCode: 502,
          statusMessage: 'Storage upload failed',
          data: {
            code: 'STORAGE_UPLOAD_FAILED',
            message: `对象存储第 ${partNumber} 片上传失败（${response.status}）：${(await response.text()).slice(0, 200)}`
          }
        })
      }
    }
    const parts = await listCosMultipartParts(config, key, uploadId)
    await completeCosMultipart(config, key, uploadId, parts)
  } catch (error) {
    await abortCosMultipart(config, key, uploadId).catch(() => undefined)
    throw error
  } finally {
    await handle.close()
  }
}
