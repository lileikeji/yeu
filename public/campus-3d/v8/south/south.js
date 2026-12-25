/* campus-objects v8r52 ["assets/aerial52.bin","assets/atlas.texture","assets/fold29.texture","assets/grade.bin","assets/interior.bin","assets/lake52.bin","assets/landscape.bin","assets/outside.bin","assets/radar.webp","assets/road29.texture","assets/street43.bin","assets/survey28.texture","south/lights.json","south/south.glb.gz"] */
// 南门包只含本地嵌入贴图、非交错顶点、三角面和 TRS 节点。格式由导出门禁校验。
window.installCampusSouth = async h => {
  const T=window.__THREE__
  const base=window.CAMPUS_3D_ASSET_BASE
  h.canvas.dataset.southVersion='v8r52'
  const [bin,lights]=await Promise.all(['south.glb.gz','lights.json'].map(async name=>{
    const response=await fetch(base+name)
    if(!response.ok)throw Error(name+' '+response.status)
    if(name==='lights.json')return response.json()
    const data=await response.arrayBuffer()
    return new Uint8Array(data)[0]===31
      ? new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      : data
  }))
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
  const header=new DataView(bin),size=header.getUint32(12,true)
  if(header.getUint32(0,true)!==0x46546c67||header.getUint32(8,true)!==bin.byteLength)throw Error('南门 GLB 长度或文件头不符')
  const g=JSON.parse(new TextDecoder().decode(new Uint8Array(bin,20,size)))
  const bytes=28+size
  const images=await Promise.all(g.images.map(async image=>{
    const v=g.bufferViews[image.bufferView]
    const blob=new Blob([new Uint8Array(bin,bytes+v.byteOffset,v.byteLength)],{type:image.mimeType})
    const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none'})
    const texture=new T.Texture(bitmap)
    texture.flipY=false
    texture.wrapS=texture.wrapT=T.RepeatWrapping
    texture.anisotropy=Math.min(4,h.render.capabilities.getMaxAnisotropy())
    texture.needsUpdate=true
    return texture
  }))
  const white=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1)
  white.needsUpdate=true
  const texture=ref=>ref?images[g.textures[ref.index].source]:white
  const root=new T.Group()
  root.name='campus-south'
  root.position.set(1584,-712,6.283879-5.135)
  root.rotation.set(Math.PI/2,0,55*Math.PI/180,'ZXY')
  root.updateMatrixWorld()
  const lamps=lights.map(({at:[x,y,z],direction:[a,b,c],color,power})=>{
    if(x>18&&y>0){
      z+=h.southRise(x)
      y+=h.southCenter(x)-5-.0105*(x-18)**2
    }
    const aim=new T.Vector3(a,c,-b).transformDirection(root.matrixWorld)
    return {pos:new T.Vector3(x,z,-y).applyMatrix4(root.matrixWorld).addScaledVector(aim,.12),
      aim,rgb:new T.Vector3().fromArray(color).multiplyScalar(power)}
  })
  const vectors=()=>({value:Array.from({length:6},()=>new T.Vector3())})
  const shared={lampPos:vectors(),lampAim:vectors(),lampRGB:vectors()}
  for(const key of ['sunVP','sunZ','texel','shadowOK','atmosphere','toSun','day','distanceFog'])shared[key]=h.U[key]
  const vertexShader=`
    attribute vec4 paint;
    uniform bool hasPaint;
    uniform mat4 sunVP;
    varying vec2 st;
    varying vec3 pos,N,ink;
    varying vec4 lightSpace;
    void main(){
      vec4 w=modelMatrix*vec4(position,1.);
      N=vec3(vec4(normalMatrix*normal,0.)*viewMatrix);
      pos=w.xyz;ink=hasPaint?paint.rgb:vec3(1.);st=uv;lightSpace=sunVP*w;
      gl_Position=projectionMatrix*viewMatrix*w;
    }`
  const fragmentShader=`
    uniform vec3 lampPos[6],lampAim[6],lampRGB[6];
    uniform vec3 colorBase,emissive,toSun,atmosphere,distanceFog;
    uniform float rough,metal,cutoff,day,texel,shadowOK;
    uniform sampler2D baseMap,emissionMap,sunZ;
    varying vec2 st;
    varying vec3 pos,N,ink;
    varying vec4 lightSpace;
    float direct(vec3 n){
      vec3 a=lightSpace.xyz/lightSpace.w*.5+.5;
      if(shadowOK<.5||min(min(a.x,a.y),min(1.-a.x,1.-a.y))<.002)return 1.;
      float ref=a.z-.00019*(1.+2.*(1.-abs(dot(n,toSun)))),value=0.;
      for(int i=0;i<4;i++){
        vec2 d=vec2(float(i%2),float(i/2))-.5;
        value+=smoothstep(-.00006,.00006,textureLod(sunZ,a.xy+d*texel,0.).r-ref);
      }
      return value*.25;
    }
    void main(){
      vec4 img=texture2D(baseMap,st);
      if(img.a<cutoff)discard;
      vec3 color=colorBase*ink*pow(img.rgb,vec3(2.2));
      vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
      vec3 delta=cameraPosition-pos;
      float dist=length(delta);
      vec3 V=delta/dist;
      float sun=max(0.,dot(n,toSun))*direct(n);
      float cloudy=atmosphere.x*atmosphere.x;
      float fresnel=pow(1.-clamp(dot(n,V),0.,1.),5.);
      float sheen=pow(max(0.,dot(n,normalize(V+toSun))),mix(136.,10.,rough));
      vec3 sky=mix(vec3(.08,.117,.082),vec3(.46,.65,.87),clamp(reflect(-V,n).z*1.8+.51,0.,1.));
      vec3 ambient=mix(vec3(.49,.485,.423),vec3(.72,.78,.86),.5+.5*n.z);
      vec3 col=color*(ambient+vec3(.79,.74,.66)*sun*(1.-cloudy*.84))*(1.-.54*metal);
      col+=sky*(.04+.63*metal+.31*fresnel)*(1.-rough)*(.29+.71*day);
      col+=vec3(1.,.92,.76)*sheen*sun*(.052+.32*metal)*(1.-rough)*day;
      col*=mix(vec3(.073,.098,.16),vec3(1.),day);
      col+=emissive*pow(texture2D(emissionMap,st).rgb,vec3(2.2));
      if(dist<68.)for(int i=0;i<6;i++){
        vec3 L=lampPos[i]-pos;
        float d2=max(.35,dot(L,L));L*=inversesqrt(d2);
        float cone=smoothstep(.25,.977,dot(-L,lampAim[i]));
        col+=color*lampRGB[i]*max(0.,dot(n,L))*cone*mix(.31,.028,day)/d2;
      }
      vec3 rgb=sRGBTransferOETF(vec4(max(col,vec3(0.)),1.)).rgb;
      float fog=smoothstep(distanceFog.x,distanceFog.y*(1.-atmosphere.y*.73),dist);
      gl_FragColor=vec4(mix(rgb,mix(vec3(.236,.283,.423),vec3(.816,.899,.921),day),fog*distanceFog.z),1.);
    }`
  const materials=g.materials.map(m=>{
    const p=m.pbrMetallicRoughness
    const colorBase=new T.Vector3().fromArray(p.baseColorFactor||[1,1,1])
    const emissive=new T.Vector3().fromArray(m.emissiveFactor||[0,0,0])
    emissive.multiplyScalar(m.extensions?.KHR_materials_emissive_strength?.emissiveStrength||1)
    let rough=p.roughnessFactor,metal=p.metallicFactor
    if(/翠色|花叶|绿化|树叶|棕榈|蒲葵|枝叶|crown/.test(m.name)){rough=.96;metal=0}
    else if(/玻璃/.test(m.name)){rough=.078;metal=.51}
    else if(/铁灰栏杆|拉丝铝|镀锌/.test(m.name)){rough=.24;metal=.69}
    const mat=new T.ShaderMaterial({name:m.name,side:T.DoubleSide,vertexShader,fragmentShader,
      uniforms:{...shared,hasPaint:{value:m.name.startsWith('街景 · ')},colorBase:{value:colorBase},emissive:{value:emissive},metal:{value:metal},
       rough:{value:rough},cutoff:{value:m.alphaCutoff||0},baseMap:{value:texture(p.baseColorTexture)},
       emissionMap:{value:texture(m.emissiveTexture)}}})
    mat.defaultAttributeValues.paint=[1,1,1,1]
    return mat
  })
  const types={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}
  const attributes=g.accessors.map(a=>{
    const v=g.bufferViews[a.bufferView],width={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type]
    const data=new types[a.componentType](bin,bytes+v.byteOffset+(a.byteOffset||0),width*a.count)
    return new T.BufferAttribute(data,width,!!a.normalized)
  })
  let time=performance.now()
  const meshes=[]
  for(const mesh of g.meshes){
    meshes.push(mesh.primitives.map(p=>{
      const geo=new T.BufferGeometry()
      for(const [key,name] of [['POSITION','position'],['NORMAL','normal'],['TEXCOORD_0','uv'],['COLOR_0','paint']]){
        const id=p.attributes[key]
        if(id!==undefined)geo.setAttribute(name,attributes[id])
      }
      if(p.indices!==undefined)geo.setIndex(attributes[p.indices])
      geo.computeBoundingSphere()
      return new T.Mesh(geo,materials[p.material])
    }))
    if(performance.now()-time>4){await frame();time=performance.now()}
  }
  const nodes=g.nodes.map(n=>{
    const parts=n.mesh===undefined?[]:meshes[n.mesh]
    const obj=parts.length===1?parts[0].clone():new T.Group()
    if(parts.length>1)for(const part of parts)obj.add(part.clone())
    obj.name=n.name
    if(n.translation)obj.position.fromArray(n.translation)
    if(n.rotation)obj.quaternion.fromArray(n.rotation)
    if(n.scale)obj.scale.fromArray(n.scale)
    return obj
  })
  g.nodes.forEach((n,i)=>n.children?.forEach(j=>nodes[i].add(nodes[j])))
  for(const i of g.scenes[g.scene||0].nodes)root.add(nodes[i])
  root.updateMatrixWorld(true)
  const ready=h.render.compileAsync(root,h.cam,h.scene)
  for(const image of images){
    h.render.initTexture(image)
    await frame()
  }
  await ready
  h.loadHeights()
  const bounds=new T.Box3().setFromObject(root,true)
  const frustum=new T.Frustum(),vp=new T.Matrix4()
  const center=bounds.getCenter(new T.Vector3()),previous=new T.Vector3(Infinity,0,0)
  const select=h.selectLOD.bind(h)
  h.selectLOD=()=>{
    select()
    const cam=h.cam,here=h.view==='ground'?cam.position:h.ctl.target
    const visible=['ground','campus','overview'].includes(h.view)&&cam.position.z<275&&
      cam.position.distanceToSquared(center)<430**2&&
      frustum.setFromProjectionMatrix(vp.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)).intersectsBox(bounds)
    if(root.visible!==visible||!h.canvas.dataset.south){
      root.visible=visible
      h.canvas.dataset.south=visible?'visible':'hidden'
      h.needDepth=true
    }
    if(!visible||previous.distanceToSquared(here)<16)return
    previous.copy(here)
    lamps.sort((a,b)=>a.pos.distanceToSquared(here)-b.pos.distanceToSquared(here))
    for(let i=0;i<6;i++){
      shared.lampPos.value[i].copy(lamps[i].pos)
      shared.lampAim.value[i].copy(lamps[i].aim)
      shared.lampRGB.value[i].copy(lamps[i].rgb)
    }
  }
  h.scene.add(root)
  h.request(true)
  return root
}
