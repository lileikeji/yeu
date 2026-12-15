import { defineEventHandler, setHeader } from 'h3'
import { resolveCampus3dAssets } from '../../../utils/campus-3d-assets'
import { cosConfig } from '../../../utils/cos-storage'
import { setPublicCache } from '../../../utils/http'

export default defineEventHandler((event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const manifest = resolveCampus3dAssets(cosConfig())
  setPublicCache(event, 300)
  return manifest
})
