// Blender 局部坐标。路径沿踏步与平台折线前进，镜头方向单独平滑转动。
export function createWalk(shots) {
  const stops = shots.filter(s => s.sec !== null).sort((a,b) => a.sec-b.sec)
  const [street, steps, shelter, shops, bridge, gate, slope, fork] = stops
  const points = []
  const dist = (a, b) => Math.hypot(...b.map((v, i) => v-a[i]))
  function add(eye, direction, lens, stop) {
    const prev = points.at(-1)
    const d = prev ? prev.d + dist(prev.eye,eye) : 0
    const [x,y,z] = direction
    const yaw = Math.atan2(x,y)
    const pitch = Math.atan2(z,Math.hypot(x,y))
    points.push({ eye, yaw, pitch, lens, d, stop })
  }
  function anchor(s) {
    add(s.eye, s.target.map((v,i) => v-s.eye[i]), s.lens, s)
  }
  anchor(street)
  add([-1.38,-73.6,1.56], [.15,1,-.08],18)
  add([-1.38,-70.35,1.55], [.32,1,-.14],18)
  anchor(steps)
  add([.15,-67,1.55], [0,1,.07],18)
  add([.18,-63.16,3.11], [0,1,-.13],18)
  add([.18,-61.46,3.11], [0,1,.03],18)
  add([.2,-59.86,3.76], [0,1,-.15],18)
  add([.2,-58.78,3.76], [0,1,-.04],18)
  add([.22,-57.18,4.41], [0,1,-.25],18.6)
  anchor(shelter)
  add([-.35,-45,4.41], [-.13,1,-.1],19)
  add([-.6,-42,4.41], [-.26,1,-.09],20)
  anchor(shops)
  add([-2.45,-19.8,4.57], [.21,1,-.035],21)
  anchor(bridge)
  anchor(gate)
  add([-6,-9.15,4.63], [-1,0,-.17],21)
  anchor(slope)
  anchor(fork)
  const length = points.at(-1).d
  const marks = points.filter(p => p.stop)
  function sample(d) {
    const i = points.findIndex((p,i) => i > 0 && p.d >= d)
    const a = points[i-1], b = points[i]
    const f = (d-a.d)/(b.d-a.d)
    const k = f*f*(3-2*f)
    const delta = b.yaw-a.yaw
    return {
      eye: a.eye.map((x,j) => x+(b.eye[j]-x)*f),
      yaw: a.yaw + Math.atan2(Math.sin(delta),Math.cos(delta))*k,
      pitch: a.pitch + (b.pitch-a.pitch)*k,
      lens: a.lens + (b.lens-a.lens)*k,
    }
  }
  return { marks, length, sample }
}
