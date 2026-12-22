// 奶蛙第九版 · lanlanyangyang · CC BY-NC 4.0，改动与来源见同目录 LICENSE.txt。
// 左列是 WAV 秒数，右列是原版 laugh 动作秒数。保留起笑前的吸气和结尾的回身。
const cues = [[1.32,0],[1.678,.44],[2.05,.77],[3.85,3.05],[5.58,5.44],[7.9,7.75],
  [9.26,9.04],[11.52,10.47],[11.77,10.94],[11.96,11.45],[12.56,12.21],[14,13.14],[14.42,14]]
export function reactionAt(seconds) {
  if (seconds < cues[0][0]) return { name: 'stifle', time: (seconds + .6) / 1.92 * (8/3) }
  for (let i=1; i<cues.length; i++) {
    const [end, b] = cues[i]
    if (seconds > end) continue
    const [start, a] = cues[i-1]
    return { name: 'laugh', time: a + (b-a)*(seconds-start)/(end-start) }
  }
  return { name: 'laugh', time: 14 }
}

const skin = `
  attribute vec4 jointId, influence;
  uniform mat4 joints[21];
  mat4 skinMatrix() {
    return joints[int(jointId.x)]*influence.x + joints[int(jointId.y)]*influence.y
         + joints[int(jointId.z)]*influence.z + joints[int(jointId.w)]*influence.w;
  }
  vec3 worldAxes(vec3 p) { return vec3(-p.x,p.z,p.y); }
`

export async function loadNaiwa(v, T, inflate) {
  const response = await fetch(new URL('naiwa.bin', import.meta.url))
  if (!response.ok) throw Error('奶蛙模型加载失败 ' + response.status)
  const bytes = inflate(new Uint8Array(await response.arrayBuffer()))
  const start = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  const data = JSON.parse(new TextDecoder().decode(bytes.subarray(4, start)))
  const read = ([offset, length], Type = Float32Array) => new Type(bytes.buffer, bytes.byteOffset + start + offset, length)
  const { Attribute, Geometry, Mesh, Shader, Group } = T
  const makePart = (source) => {
    const base = read(source.position), normals = read(source.normal)
    const indices = new Attribute(read(source.indices, Uint16Array), 1)
    const tint = new Attribute(read(source.tint, Uint8Array), 4, true)
    const jointId = new Attribute(read(source.bones, Uint8Array), 4)
    const influence = new Attribute(read(source.weights), 4)
    const geo = new Geometry()
    const position = new Attribute(base.slice(), 3)
    const normal = new Attribute(normals.slice(), 3)
    geo.setIndex(indices)
    for (const [key, attr] of Object.entries({ position, normal, tint, jointId, influence })) geo.setAttribute(key, attr)
    return { base, normals, position, normal, geo, morphs: source.morphs, transparent: !!source.transparent }
  }
  for (const clip of Object.values(data.clips)) {
    clip.palette = read(clip.palette)
    if (clip.shapes) clip.shapes = read(clip.shapes)
  }
  for (const source of [data, data.detail]) for (const m of source.morphs) {
    m.ids = read(m.ids, Uint16Array)
    m.deltas = read(m.deltas, Int16Array)
  }
  return function makeFrog({ root, place, part, shade }, officer) {
    const matrices = new Float32Array(16 * data.joints.length)
    const joints = { value: matrices }
    const parts = [makePart(data), makePart(data.detail)]
    const makeMesh = ({ geo, transparent }) => new Mesh(geo, new Shader({
      uniforms: { joints, sun: v.U.toSun, day: v.U.day },
      vertexShader: skin + `
        attribute vec4 tint;
        varying vec4 colorV;
        varying vec3 normalV, wp;
        void main(){
          mat4 bone=skinMatrix();
          vec3 p=worldAxes((bone*vec4(position,1.)).xyz);
          wp=(modelMatrix*vec4(p,1.)).xyz;
          normalV=mat3(modelMatrix)*worldAxes(mat3(bone)*normal);
          colorV=tint;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
      fragmentShader: `
        uniform vec3 sun;
        uniform float day;
        varying vec4 colorV;
        varying vec3 normalV, wp;
        void main(){
          vec3 n=normalize(normalV),eye=normalize(cameraPosition-wp);
          float diffuse=smoothstep(-.28,1.,dot(n,sun));
          float rim=pow(1.-clamp(dot(n,eye),0.,1.),3.);
          float shine=pow(max(dot(n,normalize(sun+eye)),0.),38.);
          vec3 c=colorV.rgb*(.81+.11*n.z+.235*diffuse)+.055*shine+.045*rim;
          gl_FragColor=vec4(c*mix(vec3(.59,.65,.82),vec3(1.),day),${transparent ? 'colorV.a' : '1.'});
        }`,
      side: 2, transparent, depthWrite: !transparent
    }))
    const body = makeMesh(parts[0])
    const detail = makeMesh(parts[1])
    body.frustumCulled = false
    body.name = '奶蛙 · 连体蒙皮'
    detail.frustumCulled = false
    detail.name = '奶蛙 · 憋笑红晕'
    root.add(body)
    body.add(detail)
    const shadow = new Mesh(parts[0].geo, new Shader({
      uniforms: { ...shade.uniforms, joints },
      vertexShader: skin + shade.vertexShader.replace('vec4(position,1.)', 'vec4(worldAxes((skinMatrix()*vec4(position,1.)).xyz),1.)'),
      fragmentShader: shade.fragmentShader, transparent: true, side: 2, depthFunc: shade.depthFunc
    }))
    shadow.renderOrder = 5
    shadow.frustumCulled = false
    shadow.material.forceSinglePass = true
    body.add(shadow)
    const cap = new Group()
    if (officer) {
      body.add(cap)
      cap.matrixAutoUpdate = false
      cap.name = '保安帽'
      part(cap, 0, 0, .05, (ring, oval, pipe) => {
        ring(0x13283e, [[1.526,.18,.185,0,.012],[1.568,.199,.212,0,.012],[1.633,.225,.24,0,.018],[1.67,.202,.22],[1.696,.126,.151],[1.704,.015,.02]], 32)
        ring(0xf4b839, [[1.56,.199,.211,0,.013],[1.576,.205,.217,0,.013]], 32)
        oval(0x102034,0,.202,1.536,.182,.129,.021)
        oval(0xf5b942,0,.254,1.618,.046,.014,.049)
        oval(0x23456b,0,.264,1.618,.033,.009,.036)
        for(let i=0;i<5;i++){
          const a=i*Math.PI*.4
          pipe(0xffdb7d,[0,.274,1.618],[.023*Math.sin(a),.274,1.618+.023*Math.cos(a)],.006)
        }
      })
    }
    const axes = cap.matrix.clone().set(-1,0,0,0, 0,0,1,0, 0,1,0,0, 0,0,0,1)
    const head = data.joints.indexOf('head') * 16
    const weights = new Float32Array(data.shapeCount)
    root.userData.model = data.source
    const joint = axes.clone(), nod = axes.clone(), turn = axes.clone()
    const [hx,hy,hz] = data.headPivot
    const fromHead = axes.clone().makeTranslation(-hx,-hy,-hz)
    function pose(name, time, rise = 0, tilt = 0, clock = performance.now()*.001, energy = 0) {
      const clip = data.clips[name], last = clip.frames - 1, rate = clip.rate ?? 60
      const at = name === 'ride'
        ? (Math.max(-1, Math.min(1, time)) + 1) * last / 2
        : name === 'laugh' || name === 'stifle' ? Math.min(last, Math.max(0, time*rate)) : time*rate%last
      const a = Math.floor(at), b = Math.min(last, a+1), t = at-a
      const stride = matrices.length
      for (let i=0; i<stride; i++) matrices[i] = clip.palette[a*stride+i]*(1-t) + clip.palette[b*stride+i]*t
      // 在原头骨枢轴上叠加呼吸、转向和随笑声的轻点头，不挪动脚或车把上的手。
      if (name === 'stifle' || name === 'ride' || name === 'laugh') {
        const phase = officer ? .85 : 0
        const pitch = name === 'ride' ? .026*Math.sin(clock*3.3)
          : name === 'stifle' ? .09*Math.sin(time*3.5+phase)*Math.sin(time*Math.PI*3/8)
          : .065*(.62-energy)*Math.min(1,time*3,(14-time)*3)
        joint.fromArray(matrices, head)
        nod.makeRotationX(pitch)
        if (name === 'ride') nod.multiply(turn.makeRotationY(-time*.29))
        if (name === 'laugh') nod.multiply(turn.makeRotationZ(.06*energy*Math.sin(clock*4.1+phase)))
        nod.setPosition(hx,hy,hz)
        joint.multiply(nod).multiply(fromHead).toArray(matrices,head)
      }
      if (officer) cap.matrix.fromArray(matrices, head).premultiply(axes).multiply(axes)
      body.rotation.set(tilt, name === 'ride' ? time*.095 : 0, 0)
      body.position.z = rise
      root.userData.action = name
      root.userData.frame = at
      // 仅活跃形态变化时上传顶点。两只奶蛙各自持有表情缓冲，骨架、片段和索引只读共享。
      let changed = false
      for (let id=0; id<weights.length; id++) {
        let w = clip.shapes ? clip.shapes[a*weights.length+id]*(1-t) + clip.shapes[b*weights.length+id]*t : 0
        if (name === 'laugh' && id === 0) w *= .74+.26*energy
        if (name === 'ride' && id === 2) {
          const idle = data.clips.idle
          w = idle.shapes[Math.floor(clock*idle.rate%(idle.frames-1))*weights.length+id]
        }
        if (w !== weights[id]) changed = true
        weights[id] = w
      }
      if (!changed) return
      for (const target of parts) {
        target.position.array.set(target.base)
        target.normal.array.set(target.normals)
        for (const { id, ids, deltas } of target.morphs) {
          if (!weights[id]) continue
          const weight = weights[id]/16000
          for(let k=0; k<ids.length; k++){
            const j=3*ids[k], r=6*k
            for(let c=0; c<3; c++){
              target.position.array[j+c] += weight*deltas[r+c]
              target.normal.array[j+c] += weight*deltas[r+3+c]
            }
          }
        }
        target.position.needsUpdate = target.normal.needsUpdate = true
      }
    }
    function react(soundTime) {
      const { name, time } = reactionAt(soundTime)
      const frame = Math.max(0, soundTime*data.sampleRate), i = Math.floor(frame)
      const energy = (data.beats[i] ?? 0)*(1-frame+i) + (data.beats[i+1] ?? 0)*(frame-i)
      pose(name, time, 0, 0, soundTime, energy)
    }
    pose('idle', 0)
    return { root, place, pose, react }
  }
}
