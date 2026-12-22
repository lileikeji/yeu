// 从第九版 GLB 烘焙关节矩阵。保留原网格和实际使用的稀疏形态键，游戏无需再加载一份 Three.js。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { AnimationMixer, Matrix4, Quaternion, Vector3, LoopOnce } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const input = readFileSync(process.argv[2])
const source = createHash('sha256').update(input).digest('hex')
const { scene, animations } = await new GLTFLoader().parseAsync(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength), '')
// 第二个半透明子网格只用于憋笑时的腮红。
const meshes = scene.getObjectsByProperty('isSkinnedMesh', true)
const mesh = meshes.find(m => !m.material.transparent)
const detailMesh = meshes.find(m => m.material.transparent)
if (!mesh || !detailMesh) throw Error('奶蛙 GLB 缺少主体或憋笑红晕子网格')
const { geometry, skeleton } = mesh
const { position, normal, color, skinIndex, skinWeight } = geometry.attributes
const joints = skeleton.bones.map(b => b.name)
const sampleRate = 60
// 随模型保存原声每帧的短时能量。影片逐帧离线渲染时也能复用同一套口型。
const wav = readFileSync(new URL('../public/campus-3d/v8/audio/chase-laugh.wav', import.meta.url))
const pcm = new Int16Array(wav.buffer, wav.byteOffset + 44, wav.readUInt32LE(40) / 2)
const stride = wav.readUInt32LE(24) / sampleRate * wav.readUInt16LE(22)
const beats = Array.from({ length: Math.ceil(pcm.length / stride) }, (_, frame) => {
  const start = Math.max(0, (frame - 2) * stride), end = Math.min(pcm.length, (frame + 2) * stride)
  let power = 0
  for (let i = start; i < end; i++) power += pcm[i] * pcm[i]
  return Math.min(1, Math.round(Math.sqrt(power / (end - start)) / 110) / 100)
})
const bind = skeleton.boneInverses.map(m => m.clone().invert())
const origin = bind.map(m => new Vector3().setFromMatrixPosition(m))
const blocks = []
let offset = 0
function store(array) {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
  const pad = (4 - bytes.length % 4) % 4
  blocks.push(bytes, Buffer.alloc(pad))
  const ref = [offset, array.length]
  offset += bytes.length + pad
  return ref
}
const header = {
  source, sampleRate, joints, beats, headPivot: origin[joints.indexOf('head')].toArray(),
  position: store(position.array), normal: store(normal.array),
  tint: store(colorBytes(color.array)),
  indices: store(geometry.index.array), bones: store(skinIndex.array), weights: store(skinWeight.array),
  clips: {}, morphs: []
}
function colorBytes(array) {
  const out = new Uint8Array(array.length)
  for (let i = 0; i < array.length; i += 4) {
    out[i] = Math.round(255 * (array[i] / 65535) ** (1 / 2.2))
    out[i + 1] = Math.round(255 * (array[i + 1] / 65535) ** (1 / 2.2))
    out[i + 2] = Math.round(255 * (array[i + 2] / 65535) ** (1 / 2.2))
    out[i + 3] = Math.round(255 * array[i + 3] / 65535)
  }
  return out
}
const mixer = new AnimationMixer(scene)
const active = new Set()
for (const clip of animations.filter(c => ['idle', 'walk', 'run', 'laugh', 'stifle'].includes(c.name))) {
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  const frames = Math.round(sampleRate * clip.duration) + 1
  const palette = [], shapes = []
  for (let i = 0; i < frames; i++) {
    mixer.setTime(i / sampleRate)
    scene.updateMatrixWorld(true)
    skeleton.update()
    palette.push(...skeleton.boneMatrices)
    mesh.morphTargetInfluences.forEach((w, k) => { if (w) active.add(k) })
    shapes.push(...mesh.morphTargetInfluences)
  }
  action.stop()
  header.clips[clip.name] = { frames, rate: sampleRate, palette: store(new Float32Array(palette)), shapes: store(new Float32Array(shapes)) }
}
function packMorphs(target) {
  const result = []
  for (const [name, id] of Object.entries(target.morphTargetDictionary)) {
    if (!active.has(id)) continue
    const dp = target.geometry.morphAttributes.position[id].array
    const dn = target.geometry.morphAttributes.normal[id].array
    const ids = [], deltas = []
    for (let i = 0; i < dp.length; i += 3) {
      if (Math.hypot(dp[i], dp[i+1], dp[i+2]) > .00002 || Math.hypot(dn[i], dn[i+1], dn[i+2]) > .005) {
        ids.push(i / 3)
        deltas.push(dp[i], dp[i+1], dp[i+2], dn[i], dn[i+1], dn[i+2])
      }
    }
    if (ids.length) result.push({ name, id, ids: store(new Uint16Array(ids)), deltas: store(Int16Array.from(deltas, x => Math.round(x * 16000))) })
  }
  return result
}
header.morphs = packMorphs(mesh)
header.detail = {
  position: store(detailMesh.geometry.attributes.position.array),
  normal: store(detailMesh.geometry.attributes.normal.array),
  tint: store(colorBytes(detailMesh.geometry.attributes.color.array)),
  indices: store(detailMesh.geometry.index.array),
  bones: store(detailMesh.geometry.attributes.skinIndex.array),
  weights: store(detailMesh.geometry.attributes.skinWeight.array),
  transparent: true,
  morphs: packMorphs(detailMesh)
}
header.shapeCount = mesh.morphTargetInfluences.length

// 车辆前方为模型 +Z，双手随车把转动。根据原骨长在肩腕、髋踝之间解出肘膝。
function bend(a, b, c, start, end, outward) {
  const upper = origin[a].distanceTo(origin[b]), lower = origin[b].distanceTo(origin[c])
  const direction = end.clone().sub(start)
  const d = direction.length()
  if (d > upper + lower) throw Error(joints[a] + ' 超出关节可达范围 ' + d)
  direction.normalize()
  const along = (upper ** 2 - lower ** 2 + d ** 2) / (2 * d)
  outward.addScaledVector(direction, -outward.dot(direction)).normalize()
  return start.clone().addScaledVector(direction, along).addScaledVector(outward, Math.sqrt(upper ** 2 - along ** 2))
}
function align(index, next, start, end) {
  const q = new Quaternion().setFromUnitVectors(origin[next].clone().sub(origin[index]).normalize(), end.clone().sub(start).normalize())
  return new Matrix4().makeRotationFromQuaternion(q).setPosition(start.clone().sub(origin[index].clone().applyQuaternion(q)))
}
const ride = []
for (let i = -4; i <= 4; i++) {
  const angle = -.34 * i / 4
  const torso = new Matrix4().makeRotationX(.19)
  torso.setPosition(new Vector3(0, .868, -.13).sub(origin[0].clone().applyMatrix4(torso)))
  const pose = joints.map(() => torso)
  const head = new Matrix4().makeRotationX(.025)
  pose[14] = head.setPosition(origin[14].clone().applyMatrix4(torso).sub(origin[14].clone().applyMatrix4(head)))
  for (const side of [-1, 1]) {
    const arm = side > 0 ? 2 : 8, thigh = side > 0 ? 15 : 18
    const shoulder = origin[arm].clone().applyMatrix4(torso)
    const wrist = new Vector3(side * .334 * Math.cos(angle) - .11 * Math.sin(angle), 1.245, .435 - .11 * Math.cos(angle) - side * .334 * Math.sin(angle) - .042)
    const elbow = bend(arm, arm+3, arm+5, shoulder, wrist, new Vector3(side, -.3, -.15))
    pose[arm] = pose[arm+1] = pose[arm+2] = align(arm, arm+3, shoulder, elbow)
    pose[arm+3] = pose[arm+4] = align(arm+3, arm+5, elbow, wrist)
    const palm = new Matrix4().makeRotationX(-.26)
    pose[arm+5] = palm.setPosition(wrist.clone().sub(origin[arm+5].clone().applyMatrix4(palm)))
    const hip = origin[thigh].clone().applyMatrix4(torso)
    const ankle = new Vector3(side * .285, .565, .026)
    const knee = bend(thigh, thigh+1, thigh+2, hip, ankle, new Vector3(side * .28, .2, 1))
    pose[thigh] = align(thigh, thigh+1, hip, knee)
    pose[thigh+1] = align(thigh+1, thigh+2, knee, ankle)
    pose[thigh+2] = new Matrix4().setPosition(ankle.clone().sub(origin[thigh+2]))
  }
  for (const matrix of pose) ride.push(...matrix.elements)
}
header.clips.ride = { frames: 9, palette: store(new Float32Array(ride)) }
const json = Buffer.from(JSON.stringify(header))
const prefix = Buffer.alloc(4 + Math.ceil(json.length / 4) * 4, 32)
prefix.writeUInt32LE(prefix.length - 4)
json.copy(prefix, 4)
const packed = deflateSync(Buffer.concat([prefix, ...blocks]), {level: 9})
const output = new URL('../public/campus-3d/v8/actors/', import.meta.url)
mkdirSync(output, {recursive: true})
writeFileSync(new URL('naiwa.bin', output), packed)
console.log({ source, bytes: packed.length, clips: header.clips, morphs: header.morphs.map(m => m.name) })
