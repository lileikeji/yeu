import { readFileSync } from 'node:fs'

export function addCampusWeather(html) {
  const patch = (from, to) => {
    if (html.indexOf(from) < 0 || html.indexOf(from) !== html.lastIndexOf(from)) throw Error('校园天气挂载点已变更 ' + from)
    html = html.replace(from, () => to)
  }
  const css = readFileSync(new URL('./weather.css', import.meta.url), 'utf8')
  const script = readFileSync(new URL('./weather.mjs', import.meta.url), 'utf8').replace('export function ', 'function ')
  patch('</head>', `<style>${css}</style></head>`)
  patch('window.mountCampusV8 = (', `${script}\nwindow.mountCampusV8 = (`)
  patch('at("start").classList.add("gone")', 'st&&mountCampusWeather(st,Q,Wo,{Mesh:Ee,Geometry:rn,Attribute:Te,Shader:We,Vec:U}),at("start").classList.add("gone")')
  patch('active = Boolean(msg.active)', 'active = Boolean(msg.active)\n      viewer.weather.setActive(active)')
  patch('Q.evening=!Q.evening,Wo()', 'at("weatherFollow").checked=!1,Q.evening=!Q.evening,Wo()')
  patch('this.U={guest:', 'this.U={atmosphere:{value:_e(0,0,0)},guest:')
  patch('this.mirrorPass(),this.fx', 'this.weather?.draw(),this.mirrorPass(),this.fx')

  // 三个分量分别是云量、雾和降水。沿用原有太阳、夜景、建筑遮挡与水面反射。
  patch('uniform vec3 distanceFog;', 'uniform vec3 distanceFog;\n uniform vec3 atmosphere;')
  patch('varying vec3 vD;\n uniform float day;', 'varying vec3 vD;\n uniform float day;\n uniform vec3 atmosphere;')
  patch('gl_FragColor=vec4(mix(eve,sky,day),1.);', `vec3 overcast = mix(vec3(.24,.29,.39),vec3(.74,.80,.84),day);
  overcast += (cloud-.55)*.16 - h*.10 - atmosphere.z*.105;
  vec3 weatherSky = mix(mix(eve,sky,day),overcast,atmosphere.x*atmosphere.x);
  gl_FragColor=vec4(mix(weatherSky,mix(vec3(.26,.31,.40),vec3(.79,.83,.85),day),atmosphere.y*.91),1.);`)
  patch('vec3 factor=vec3(ambient)+vec3(.379,.355,.303)*sun*shadow;',
    'vec3 factor=vec3(ambient)+vec3(.379,.355,.303)*sun*shadow*(1.-.88*atmosphere.x*atmosphere.x);')
  patch('vec3 col=albedo*factor;', `vec3 col=albedo*factor;
  col *= vec3(1.)-vec3(.125,.083,.025)*atmosphere.x*atmosphere.x;
  col += atmosphere.z*up*(vec3(.095,.109,.123)*rim-col*.15);`)
  patch('float fog=smoothstep(distanceFog.x,distanceFog.y,D);', `float range = mix(1.-.33*atmosphere.z,.18,atmosphere.y);
   float farFog=mix(distanceFog.y*range,max(120.,distanceFog.x*1.75),atmosphere.y);
   float fog=smoothstep(distanceFog.x*range,farFog,D);`)
  patch('col=mix(col,horizon,fog*distanceFog.z);', `horizon=mix(horizon,mix(vec3(.26,.31,.40),vec3(.79,.83,.85),day),atmosphere.x);
   col=mix(col,horizon,fog*distanceFog.z);`)
  return html
}
