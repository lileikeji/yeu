import { cosConfig, presignCosGet, type CosConfig } from './cos-storage'

export const CAMPUS_3D_VERSION = 'v7'

export interface Campus3dAssetsManifest {
  source: 'cos-cdn' | 'local'
  version: string
  assets: {
    model: string
    indoor: string
    cart: string
    motion: string
    elevation: string
    thumbs: string
  }
}

const LOCAL_CAMPUS_3D_ASSETS: Campus3dAssetsManifest['assets'] = {
  model: '/campus-3d/models/v7/YEU.v7.glb.gz',
  indoor: '/campus-3d/models/v7/Interiors.v7.glb.gz',
  cart: '/campus-3d/models/v7/DingDing.v7.glb.gz',
  motion: '/campus-3d/models/v7/motion.v7.json',
  elevation: '/campus-3d/models/v7/elevation.v7.json',
  thumbs: '/campus-3d/models/v7/thumbs.v7.json'
}

const COS_CAMPUS_3D_KEYS = {
  model: { key: 'campus-3d/v7/YEU.v7.glb.gz', contentType: 'application/octet-stream' },
  indoor: { key: 'campus-3d/v7/Interiors.v7.glb.gz', contentType: 'application/octet-stream' },
  cart: { key: 'campus-3d/v7/DingDing.v7.glb.gz', contentType: 'application/octet-stream' },
  motion: { key: 'campus-3d/v7/motion.v7.json', contentType: 'application/json; charset=utf-8' },
  elevation: { key: 'campus-3d/v7/elevation.v7.json', contentType: 'application/json; charset=utf-8' },
  thumbs: { key: 'campus-3d/v7/thumbs.v7.json', contentType: 'application/json; charset=utf-8' }
} as const

const COS_GET_EXPIRES_SECONDS = 6 * 60 * 60

/**
 * 解析三维校园公开资产清单：生产配齐 COS 后返回专属 CDN 加速链接，
 * 缺省环境自动回落同源静态文件。
 */
export function resolveCampus3dAssets(
  config: CosConfig | null = cosConfig()
): Campus3dAssetsManifest {
  if (!config) {
    return {
      source: 'local',
      version: CAMPUS_3D_VERSION,
      assets: { ...LOCAL_CAMPUS_3D_ASSETS }
    }
  }

  return {
    source: 'cos-cdn',
    version: CAMPUS_3D_VERSION,
    assets: {
      model: presignCosGet(config, COS_CAMPUS_3D_KEYS.model.key, COS_GET_EXPIRES_SECONDS, COS_CAMPUS_3D_KEYS.model.contentType),
      indoor: presignCosGet(config, COS_CAMPUS_3D_KEYS.indoor.key, COS_GET_EXPIRES_SECONDS, COS_CAMPUS_3D_KEYS.indoor.contentType),
      cart: presignCosGet(config, COS_CAMPUS_3D_KEYS.cart.key, COS_GET_EXPIRES_SECONDS, COS_CAMPUS_3D_KEYS.cart.contentType),
      motion: presignCosGet(config, COS_CAMPUS_3D_KEYS.motion.key, COS_GET_EXPIRES_SECONDS, COS_CAMPUS_3D_KEYS.motion.contentType),
      elevation: presignCosGet(config, COS_CAMPUS_3D_KEYS.elevation.key, COS_GET_EXPIRES_SECONDS, COS_CAMPUS_3D_KEYS.elevation.contentType),
      thumbs: presignCosGet(config, COS_CAMPUS_3D_KEYS.thumbs.key, COS_GET_EXPIRES_SECONDS, COS_CAMPUS_3D_KEYS.thumbs.contentType)
    }
  }
}
