// 对相同版本的内嵌校园入口应用骑行角色和抓捕镜头。
export function installNaiwa(html, patch) {
  const start = html.indexOf('  function person(officer) {')
  const end = html.indexOf('  const bike=actor(', start)
  if (start < 0 || end < start) throw Error('找不到原版骑行人物')
  patch(html.slice(start, end), '')
  patch('function actors(v, T) {', 'function actors(v, T, makeFrog) {')
  patch('const navy=0x163358, blue=0x215783, cream=', 'const cream=')
  patch('black=0x171f2c, skin=0xe7aa79, iron=', 'black=0x171f2c, iron=')
  patch('return {root,place,part}', 'return {root,place,part,shade}')
  patch('player:person(false),guard:person(true)', "player:makeFrog(actor('奶蛙骑手'),false),guard:makeFrog(actor('奶蛙保安'),true)")
  patch('pipe(black,[s*.236,0,0],[s*.366,0,0],.029)', `pipe(iron,[s*.236,0,0],[s*.259,-.11,.102],.021,6)
      pipe(black,[s*.259,-.11,.102],[s*.402,-.11,.102],.029)`)
  patch('pipe(ink,[s*.115,-.583,.23],[s*.115,-.138,.265],.045)', `pipe(ink,[s*.115,-.583,.23],[s*.115,-.138,.265],.045)
      pipe(iron,[s*.175,-.05,.419],[s*.288,.045,.468],.021,6)
      oval(black,s*.288,.072,.48,.096,.156,.018)`)
  patch('  let models,active=false', '  let makeFrog,models,active=false')
  patch('models ||= actors(v,T)', 'models ||= actors(v,T,makeFrog)')
  patch('  launch.onclick=async()=>{', `  launch.onclick=async()=>{
    if(!makeFrog){
      launch.disabled=true
      launch.lastChild.textContent='加载奶蛙…'
      try{
        const {loadNaiwa}=await import('./actors/naiwa.js')
        makeFrog=await loadNaiwa(v,T,ed)
      }catch(error){
        console.error('校园骑行角色加载失败',error)
        launch.lastChild.textContent='重新加载奶蛙'
        launch.disabled=false
        return
      }
      launch.lastChild.textContent='校园游戏'
      launch.disabled=false
    }`)
  patch('messageTime=0,patrolPhase=0', 'messageTime=0,patrolPhase=0,caughtYaw=0,guardYaw=0,playerYaw=0,caughtLead=.6,walkZoom')
  patch('  function closeToBike(){', `  function closeToBike(){
    if(mission==='caught')return true`)
  patch('  function clearRide(){', `  function clearRide(){
    if(mission==='caught'){
      v.cam.zoom=walkZoom
      v.cam.updateProjectionMatrix()
      park()
    }`)
  patch('        index=0\n        ui()', '        index=0\n        lastUI=0')
  patch('models.guard.pose(patrolPhase+=dt*13,6.5,false)', "models.guard.pose('run',patrolPhase+=dt*1.22)")
  patch('      if(!won)clearRide()\n      models.guard.root.visible=false', `      if(!won){
        clearRide()
        walkZoom=v.cam.zoom
        guardYaw=Math.atan2(eye.x-x,eye.y-y)
        playerYaw=guardYaw+Math.PI
        caughtYaw=guardYaw+Math.PI/2
        models.guard.place(x,y,z,guardYaw)
        models.player.place(eye.x,eye.y,v.feet,playerYaw)
      }
      models.guard.root.visible=!won`)
  patch('      messageTime=4', '      messageTime=won?4:caughtLead+(laughBuffer?.duration??14.4196)')
  patch("['guardMark',models.guard,mission==='chase']", "['guardMark',models.guard,mission==='chase'||mission==='caught']")
  patch("    task.classList.toggle('alert',tracking)", `    task.classList.toggle('alert',tracking)
    task.classList.toggle('laughing',mission==='caught')`)
  patch('#playMission.alert strong{color:#ffaf85}', `#playMission.alert strong{color:#ffaf85}
#playMission.laughing{box-shadow:0 0 0 2px #ffd47a66,0 5px 22px #391c2e66,inset 0 0 0 1px #fff8}
#playMission.laughing strong{color:#ffe08a;text-shadow:0 0 12px #ffb35c99}`)
  patch("'被追上了 · 已停车'", "'齐齐哈尔一起大笑'")
  patch("'再次骑车即可重试'", "'奶蛙保安追上了你 · 再骑一次试试'")
  patch('  function camera(dt){', `  function camera(dt){
    if(mission==='caught'){
      const guard=models.guard.root.position
      const time=laughTime(),seated=min(1,max(0,(time-11.78)*1.5),max(0,(14.42-time)*3))
      const orbit=caughtYaw+min(.43,.38*v.cam.aspect)*sin((time+.6)*.79)*(1-seated)+.16*seated
      const framing=max(1.3,(1.56+.48*seated)/v.cam.aspect)/Math.tan(v.cam.fov*Math.PI/360)
      const distance=min(2.65,framing)
      const height=.39+seated*distance*.45
      aim.set((guard.x+eye.x)/2,(guard.y+eye.y)/2,(guard.z+v.feet)/2+.87-.29*seated)
      v.cam.position.set(aim.x+distance*sin(orbit),aim.y+distance*cos(orbit),aim.z+height)
      // 竖屏用广角收下双人全身，避免把相机拉进路旁的树里。
      v.cam.zoom=distance/framing
      v.cam.updateProjectionMatrix()
      models.player.root.visible=true
      v.cam.lookAt(aim)
      return false
    }`)
  patch('    if(messageTime>0)messageTime=max(0,messageTime-dt)', `    if(mission==='caught')messageTime=max(0,(laughBuffer?.duration??14.4196)-laughTime())
    else if(messageTime>0)messageTime=max(0,messageTime-dt)
    if(mission==='caught'&&(!messageTime||meters>.01))clearRide()`)
  patch('    models.player.pose(step,pace,riding,riding?turn*.14:0,heave,pitch)', `    if(mission==='caught'){
      const soundTime=laughTime()
      models.player.place(eye.x,eye.y,v.feet,playerYaw)
      models.guard.place(models.guard.root.position.x,models.guard.root.position.y,models.guard.root.position.z,guardYaw)
      models.player.react(soundTime)
      models.guard.react(soundTime)
    }else if(riding)models.player.pose('ride',turn,heave,slope+pitch)
    else if(pace>.05)models.player.pose(pace>3.5?'run':'walk',step/(2*Math.PI)*(pace>3.5?.5:1))
    else models.player.pose('idle',performance.now()*.001)`)
}
