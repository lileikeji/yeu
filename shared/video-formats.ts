/**
 * 现场背景视频的容器白名单。
 *
 * 选手手里的视频来自手机相册、微信、剪辑软件，容器五花八门；这里一律放行，
 * 由服务端把非 H.264 MP4 转成 H.264 MP4 再给现场放（见 server/utils/video-transcode.ts）。
 */
export const VIDEO_FILE_EXTENSIONS = [
  'mp4',
  'm4v',
  'mov',
  'mkv',
  'avi',
  'webm',
  'wmv',
  'flv',
  '3gp',
  'mpg',
  'mpeg',
  'ts',
  'm2ts',
  'ogv',
  'rmvb'
] as const

/** 第二首除了视频，也接受打包好的 ZIP（相册里挑不中视频、只能选文件时的退路）。 */
export const ZIP_FILE_EXTENSIONS = ['zip'] as const

/** 各容器的 Content-Type：浏览器 PUT 直传时签名与请求头必须一致。 */
export const VIDEO_MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  webm: 'video/webm',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  '3gp': 'video/3gpp',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  ts: 'video/mp2t',
  m2ts: 'video/mp2t',
  ogv: 'video/ogg',
  rmvb: 'video/vnd.rn-realvideo'
}

/** 按文件名给出视频的 Content-Type，认不出来时给通用的 video/mp4。 */
export function videoMimeOf(name: string): string {
  return VIDEO_MIME_BY_EXTENSION[fileExtensionOf(name)] ?? 'video/mp4'
}

/** 文件名的扩展名（小写、不含点）；没有扩展名时返回空串。 */
export function fileExtensionOf(name: string): string {
  const value = String(name || '').split('?')[0]?.split('/').at(-1) ?? ''
  const match = value.match(/\.([a-z0-9]{1,8})$/i)
  return match ? match[1]!.toLowerCase() : ''
}

/** 按扩展名判断是不是视频文件。 */
export function isVideoFileName(name: string): boolean {
  return (VIDEO_FILE_EXTENSIONS as readonly string[]).includes(fileExtensionOf(name))
}

/** 决赛第二首能收的文件：任意视频格式或 ZIP 压缩包。 */
export function isFinalSongMediaFileName(name: string): boolean {
  const extension = fileExtensionOf(name)
  return isVideoFileName(name) || (ZIP_FILE_EXTENSIONS as readonly string[]).includes(extension)
}
