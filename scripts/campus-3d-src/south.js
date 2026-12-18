import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// 和总图共用同一 canvas、相机、轨道控制器及逐帧渲染。局部 Z=0 为桥下路面。
window.installCampusSouth = async viewer => {
  const base = '/campus-3d/v8/south/'
  const [model, lights] = await Promise.all(['south.glb.gz?v=v8r19', 'lights.json?v=v8r19'].map(async file => {
    const res = await fetch(base + file)
    if (!res.ok) throw Error(file + ' ' + res.status)
    return file.includes('.json') ? res.json() : res.arrayBuffer()
  }))
  const bytes = new Uint8Array(model)[0] === 31
    ? await new Response(new Blob([model]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : model
  const { scene: district } = await new GLTFLoader().parseAsync(bytes, '')
  const angle = T.MathUtils.degToRad(31)
  district.name = 'campus-south'
  district.position.set(1584, -712, 6.283879 - 5.135)
  district.rotation.set(Math.PI / 2, 0, angle, 'ZXY')
  district.updateMatrixWorld()
  const local = new T.Matrix4().makeRotationZ(-angle)
    .multiply(new T.Matrix4().makeTranslation(-1584,712,0))
  // 限于实拍覆盖的街区。只在细模显示时裁开原地形，远景仍用原包。
  const patch = `
    bool inSouth(vec2 p) {
      return (p.x >= -58. && p.x <= 21. && p.y >= -30. && p.y <= 11.)
          || (p.x >= -34. && p.x <= 21. && p.y >= -54. && p.y < -30.)
          || (p.x >= -71. && p.x <= 21. && p.y >= -87. && p.y < -54.)
          || (p.x >= -70. && p.x <= -10. && p.y >= -104. && p.y < -87.)
          || (p.x >= -8. && p.x <= 21. && p.y > 11. && p.y <= 33.);
    }
  `
  const enabled = { value: 0 }
  const matrix = { value: local }
  const original = viewer.mats.main
  original.uniforms.southVisible = enabled
  original.uniforms.southLocal = matrix
  original.fragmentShader = 'uniform float southVisible; uniform mat4 southLocal;\n' + patch +
    original.fragmentShader.replace('void main(){', 'void main(){ if(southVisible>0.5 && inSouth((southLocal*vec4(wp,1.)).xy)) discard;')
  original.needsUpdate = true
  // 精细版中的街屋已整体移位，关闭重叠原件，避免剖开半栋旧屋顶。
  const replaced = viewer.variants.filter(({ mesh }) =>
    ['旧区商业街 2-2', '旧区商业街 3-2', '旧街  ·  西段.001', '旧街  ·  西段.002',
      '41  十号门', '第一教学区'].includes(mesh.userData.label))
  // 全校水面延伸到地形下。给裁开处铺设基层，两端接回原高程。
  viewer.loadHeights()
  const ground = new T.PlaneGeometry(94, 139, 94, 139)
  const positions = ground.attributes.position
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) - 25
    const y = positions.getY(i) - 35.5
    let z = -.19
    if (y > 30 || y < -85) {
      const world = new T.Vector3(x, 0, -y).applyMatrix4(district.matrixWorld)
      const grade = viewer.grade(world.x, world.y)
      if (Number.isFinite(grade)) z += (grade - district.position.z) * Math.min(1, Math.max(y - 30, -85 - y) / 3)
    }
    positions.setXYZ(i, x, z, -y)
  }
  ground.computeVertexNormals()
  district.add(new T.Mesh(ground, new T.MeshStandardMaterial({ color: 0x929384, roughness: 1, side: T.DoubleSide })))
  const materials = new Set()
  district.traverse(obj => {
    if (!obj.isMesh) return
    obj.castShadow = obj.receiveShadow = true
    materials.add(obj.material)
  })
  for (const mat of materials) {
    mat.onBeforeCompile = shader => {
      shader.uniforms.southLocal = matrix
      shader.uniforms.campusDay = viewer.U.day
      shader.vertexShader = 'varying vec2 southXY; uniform mat4 southLocal;\n' +
        shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n southXY=(southLocal*modelMatrix*vec4(transformed,1.)).xy;')
      // 原包后处理缓冲内已用显示色值，直接渲染与后处理走相同的色彩转换。
      shader.fragmentShader = 'varying vec2 southXY; uniform float campusDay;\n' + patch +
        shader.fragmentShader.replace('void main() {', 'void main() { if(!inSouth(southXY)) discard;')
          .replace('#include <opaque_fragment>', `
            vec3 reflected = reflect(-normalize(vViewPosition), normal);
            float horizon = clamp(inverseTransformDirection(reflected, viewMatrix).z * 1.8 + .51, .0, 1.);
            vec3 skyLight = mix(vec3(.12,.16,.12),vec3(.52,.73,.92),horizon);
            outgoingLight += skyLight * (1.-roughnessFactor) * metalnessFactor * mix(.055,.48,campusDay);
            #include <opaque_fragment>`)
          .replace('#include <colorspace_fragment>', 'gl_FragColor=sRGBTransferOETF(gl_FragColor);')
    }
  }
  const sky = new T.HemisphereLight(0xf1f7ff,0xe7d8bf)
  sky.position.set(0,0,1)
  const sun = new T.DirectionalLight(0xffeed8)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(innerWidth < 760 ? 1024 : 2048)
  Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 180 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = .035
  sun.shadow.bias = -.0002
  viewer.render.shadowMap.enabled = true
  viewer.render.shadowMap.autoUpdate = false
  const group = new T.Group()
  group.add(sky,sun,sun.target)
  const lamps = lights.map(({ at, direction, ...rest }) => ({
    ...rest, pos: new T.Vector3(at[0],at[2],-at[1]).applyMatrix4(district.matrixWorld),
    aim: new T.Vector3(direction[0],direction[2],-direction[1]).transformDirection(district.matrixWorld),
  }))
  const pool = Array.from({length:6},() => new T.SpotLight(0xffffff,0,18,1.32,.84,2))
  for (const l of pool) group.add(l,l.target)
  viewer.scene.add(district,group)
  const selectLOD = viewer.selectLOD.bind(viewer)
  const center = new T.Vector3(1584,-748,5)
  const last = new T.Vector3()
  let previousDay
  viewer.selectLOD = () => {
    selectLOD()
    const visible = viewer.view === 'campus' && viewer.cam.position.distanceToSquared(center) < 340**2
    if (district.visible !== visible || !viewer.canvas.dataset.south) {
      district.visible = group.visible = visible
      enabled.value = Number(visible)
      viewer.canvas.dataset.south = visible ? 'visible' : 'hidden'
      viewer.needDepth = true
    }
    if (!visible) return
    for (const { mesh } of replaced) mesh.visible = false
    const day = viewer.U.day.value
    const target = viewer.ctl.target
    if (day === previousDay && last.distanceToSquared(target) < 16) return
    previousDay = day
    last.copy(target)
    sky.intensity = day ? 2.09 : .52
    sun.intensity = day ? 2.35 : .31
    viewer.render.shadowMap.needsUpdate = true
    sun.target.position.copy(target)
    sun.position.copy(target).addScaledVector(viewer.U.toSun.value,100)
    lamps.sort((a,b) => a.pos.distanceToSquared(target)-b.pos.distanceToSquared(target))
    pool.forEach((l,i) => {
      const source = lamps[i]
      l.color.fromArray(source.color)
      l.position.copy(source.pos).addScaledVector(source.aim,.12)
      l.target.position.copy(l.position).add(source.aim)
      l.intensity = source.power * (day ? .028 : .31)
    })
  }
  viewer.request(true)
  return district
}
