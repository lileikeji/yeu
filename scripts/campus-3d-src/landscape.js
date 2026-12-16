import * as T from 'three'
import {Reflector} from 'three/addons/objects/Reflector.js'

export function landscape(scene,root,sun){
  const hemi=scene.children.find(o=>o.isHemisphereLight)
  const night={value:0}
  const lake=root.children.find(o=>o.name==='仰恩湖')
  const sheen=root.children.find(o=>o.name==='湖面微波')
  const shell=new T.Mesh(new T.SphereGeometry(2460,48,24),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,uniforms:{night},
    vertexShader:`varying vec3 sky;
      void main(){
        sky=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`uniform float night;
      varying vec3 sky;
      float rand(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.545);}
      float noise(vec2 p){
        vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
        return mix(mix(rand(i),rand(i+vec2(1,0)),u.x),mix(rand(i+vec2(0,1)),rand(i+1.),u.x),u.y);
      }
      void main(){
        vec3 d=normalize(sky);
        float t=smoothstep(-.025,.42,d.y);
        vec3 c=mix(mix(vec3(.99,.91,.738),vec3(.18,.47,.75),t),mix(vec3(.21,.143,.22),vec3(.006,.022,.101),t),night);
        vec2 uv=3.7*d.xz/max(.03,d.y+.06);
        float cloud=noise(uv)*.55+noise(uv*2.15)*.26+noise(uv*4.3)*.12+noise(uv*8.6)*.07;
        c=mix(c,mix(vec3(1.,.96,.89),vec3(.193,.195,.3),night),smoothstep(.47,.83,cloud)*t*.73);
        vec3 s=normalize(vec3(-.95,.165,.15));
        float a=length(d-s);
        c+=vec3(1.,.85,.61)*(.14*exp(-a*4.)+1.-smoothstep(.013,.014,a))*(1.-night*.43);
        vec2 pixel=vec2(d.x-d.z,d.y)*155.;
        c+=vec3(.73,.8,1.)*night*step(.996,rand(floor(pixel)))*(1.-smoothstep(.01,.39,length(fract(pixel)-.5)))*t;
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  }))
  shell.renderOrder=-1
  shell.visible=false
  scene.add(shell)
  const waterShader={...Reflector.ReflectorShader,
    vertexShader:`uniform mat4 textureMatrix;
      varying vec4 tex;
      varying vec2 metres;
      void main(){
        tex=textureMatrix*vec4(position,1.);
        metres=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`uniform sampler2D tDiffuse;
      uniform float night;
      varying vec4 tex;
      varying vec2 metres;
      void main(){
        vec2 uv=tex.xy/tex.w;
        float t=metres.x*.53+metres.y*.49;
        float wave=sin(t*9.+sin(metres.y*.37)*4.)*.42+sin(metres.x*5.4+sin(t)*3.2)*.35+sin(23.*t+sin(metres.y))*.23;
        uv+=vec2(.003,.011)*wave;
        vec3 reflection=texture2D(tDiffuse,uv).rgb;
        vec3 base=mix(vec3(.067,.266,.298),vec3(.009,.031,.059),night);
        gl_FragColor=vec4(mix(base,reflection,.55+.12*wave)+vec3(.082,.092,.088)*pow(max(wave,0.),5.),1.);
        #include <colorspace_fragment>
      }`}
  const mirror=new Reflector(lake.geometry.clone().rotateX(Math.PI/2),{
    shader:waterShader,textureWidth:960,textureHeight:576,multisample:0,clipBias:.001})
  mirror.material.uniforms.night=night
  mirror.rotation.x=-Math.PI/2
  mirror.visible=false
  scene.add(mirror)
  const buildings=new Set()
  for(const m of root.children){
    if(!m.userData.kind)continue
    buildings.add(m.material)
  }
  for(const mat of buildings){
    mat.onBeforeCompile=s=>{
      s.uniforms.night=night
      s.vertexShader='varying vec3 sitePos;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nsitePos=(modelMatrix*vec4(position,1.)).xyz;')
      s.fragmentShader='varying vec3 sitePos;uniform float night;\n'+s.fragmentShader.replace('#include <emissivemap_fragment>',`
        #include <emissivemap_fragment>
        vec3 dye=diffuseColor.rgb;
        float pane=step(.075,dye.b-dye.r)*step(.049,dye.g-dye.r)*step(dye.r,.16);
        float k=fract(sin(dot(floor(sitePos/vec3(3.7,3.86,3.7)),vec3(11.13,68.1,47.17)))*1744.);
        float lit=step(.315,k)*pane;
        float stone=step(.72,dye.r)*step(.59,dye.g);
        float scarlet=step(.31,dye.r)*step(dye.g,.22)*step(dye.b,.18);
        totalEmissiveRadiance+=night*(vec3(1.,.57,.19)*lit*(.62+.64*k)+stone*vec3(.42,.246,.106)+scarlet*vec3(.49,.026,.065));
      `)
    }
  }
  return (view,dark,reflect)=>{
    shell.visible=Boolean(view)
    if(view)shell.position.copy(view.position)
    mirror.visible=reflect
    lake.visible=!reflect
    sheen.visible=!reflect
    night.value=Number(dark)
    sun.intensity=dark?.35:2.13
    sun.color.setHex(dark?0xb4c6ff:0xfff1d6)
    hemi.intensity=dark?.49:1.87
    hemi.color.setHex(dark?0x7c95da:0xf5ffff)
    scene.fog=view?new T.FogExp2(dark?0x233153:0xc6ddd9,dark?.00158:.00124):null
  }
}
