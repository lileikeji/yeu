import * as T from 'three'

// 牌匾、课件与展板均为本地排版，牌面朝向由房间坐标给出。
const inks=new Map()
export function plate([x,z,y,w,h,text,bg,fg,turn=0]){
  const key=[text,w,h,bg,fg].join('|')
  if(!inks.has(key)){
    const c=document.createElement('canvas')
    c.width=w>2?1024:512
    c.height=Math.round(c.width*h/w)
    const g=c.getContext('2d'),W=c.width,H=c.height
    const fill=(color,x,y,a,b)=>{g.fillStyle=color;g.fillRect(x*W,y*H,a*W,b*H)}
    function type(t,u,v,k,color=fg,font='Microsoft YaHei',bold=true){
      g.fillStyle=color
      g.textBaseline='middle'
      g.textAlign='center'
      g.font=(bold?'bold ':'')+Math.round(k*H)+'px "'+font+'", sans-serif'
      g.fillText(t,u*W,v*H,W*.87)
    }
    function stroke(points,color,size){
      g.beginPath()
      for(const [x,y] of points)g.lineTo(x*W,y*H)
      g.lineWidth=size*H
      g.strokeStyle=color
      g.stroke()
    }
    function hills(){
      for(const [k,col] of ['#a2c4ac','#669e86','#3b7067'].entries()){
        g.fillStyle=col
        g.beginPath()
        g.moveTo(0,H)
        for(let i=0;i<=100;i++){
          const t=i/100
          g.lineTo(t*W,H*(.53+k*.07+Math.sin(t*13+k)*.07+Math.cos(t*31)*.021))
        }
        g.lineTo(W,H);g.fill()
      }
      fill('#629d9f',0,.73,1,.27)
      for(let i=0;i<16;i++)fill('#d6ddbb',.5+.41*Math.cos(i*3.1),.75+i*.014,.038+i*.003,.003)
      for(let j=0;j<4;j++){
        const y=.49-j*.012
        fill('#be6650',.11+j*.086,y,.061,.21+j*.012)
        fill('#fbdebb',.12+j*.086,y-.013,.043,.02)
        for(let i=0;i<8;i++)fill('#82534b',.118+j*.086,y+.012+i*.024,.047,.012)
      }
      for(let i=0;i<13;i++){
        const a=i/12
        fill('#b25730',.47+a*.48,.75-.19*4*a*(1-a),.0024,.19*4*a*(1-a))
      }
      stroke(Array.from({length:37},(_,i)=>[.47+.48*i/36,.75-.19*4*i/36*(1-i/36)]),'#be532d',.022)
      fill('#f4dabe',.415,.745,.58,.022)
    }
    fill(bg,0,0,1,1)
    if(text==='gonghe_class'){
      hills()
      type('仰恩大学',.5,.19,.116,'#254f60','KaiTi')
      type('课堂学习',.5,.343,.061,'#245663')
    }else if(text==='gonghe_chart'){
      type('改进前后对比',.5,.13,.09,'#284863')
      for(const [i,v] of [.39,.28,.45,.34,.46,.39].entries()){
        fill('#609cd1',.115+.136*i,.82-v,.054,v)
        fill('#ed9944',.17+.136*i,.88-v,.054,v-.06)
      }
      fill('#7f94a7',.08,.819,.84,.008)
      type('示意数据',.5,.901,.048,'#5b7392')
    }else if(text==='gonghe_contest'){
      type('工业工程与精益管理',.5,.36,.096,'#233d60','KaiTi')
      type('创新赛校赛',.5,.55,.12,'#233d60','KaiTi')
      type('仰恩大学',.5,.796,.057,'#56739a')
    }else if(text==='conference_display'){
      const sky=g.createLinearGradient(0,0,0,H)
      sky.addColorStop(0,'#cce2ff')
      sky.addColorStop(.64,'#ffedee')
      sky.addColorStop(1,'#f1b4a4')
      fill(sky,0,0,1,1)
      for(let i=0;i<13;i++){
        stroke(Array.from({length:91},(_,j)=>[j/90,.785+i*.012+.073*Math.sin(j/12+i*.14)]),'#ffffff8a',.005)
      }
      type('仰 恩 大 学',.5,.244,.088,fg,'KaiTi')
      type('教学工作会议',.5,.469,.152,fg,'SimSun')
      type('YANG-EN  UNIVERSITY',.5,.665,.04,'#693449','Georgia',false)
    }else if(text==='golden_tower'){
      const sky=g.createLinearGradient(0,0,0,H)
      sky.addColorStop(0,'#17284a')
      sky.addColorStop(.68,'#694765')
      sky.addColorStop(1,'#271f34')
      fill(sky,.038,.063,.924,.874)
      for(let j=0;j<22;j++){
        const x=.055+j*.042,y=.66+.055*Math.cos(j*3.12)
        fill('#302436',x-.013,y,.04,.924-y)
        stroke([[x-.013,y],[x+.006,y-.063],[x+.027,y]],'#fca43c',.01)
        fill('#ffbc58',x+.001,y+.023,.007,.06)
      }
      for(const [x,base,k] of [[.5,.78,1],[.315,.77,.43],[.685,.77,.43],[.115,.47,.49],[.885,.47,.49],[.115,.836,.35],[.885,.836,.35]]){
        for(let i=0;i<45;i++){
          const r=k*(.17*(1-i/45)**3+.02*(1-i/45)+.003)
          fill(i%3?'#eea52f':'#ffdb70',x-r,base-i*.014*k,2*r,.015*k)
          fill('#fff4a5',x-r*.67,base-i*.014*k,r*.26,.014*k)
        }
        fill('#ffdf69',x-.0018,base-.69*k,.0036,.084*k)
      }
      for(const x of [.19,.804])fill(bg,x,.06,.006,.88)
    }else if(text==='auditorium_screen'){
      const glow=g.createRadialGradient(.5*W,.44*H,0,.5*W,.46*H,.52*W)
      glow.addColorStop(0,'#cd3435')
      glow.addColorStop(.68,'#961330')
      glow.addColorStop(1,'#400923')
      fill(glow,0,0,1,1)
      for(let k=0;k<23;k++){
        const line=Array.from({length:101},(_,i)=>{
          const t=i/100
          return [t,.808+k*.012-.52*Math.pow(Math.abs(2*t-1),3)+.074*Math.sin(t*11+.17*k)]
        })
        stroke(line,k%5?'#e9975455':'#ffcd83',k%5?.003:.005)
      }
      for(let i=1;i<110;i++)fill('#fff6ca95',(i*.618)%1,.12+.72*Math.sin(i*3.47)**2,.00075,.003)
      type('仰 恩 大 学',.5,.399,.279,fg,'KaiTi')
      type('Y A N G - E N    U N I V E R S I T Y',.5,.621,.056,fg,'Georgia',false)
    }else if(text==='clock'){
      g.beginPath()
      g.arc(W/2,H/2,.48*W,0,Math.PI*2)
      g.lineWidth=.043*W
      g.strokeStyle=fg
      g.stroke()
      for(let i=1;i<=12;i++){
        const a=i*Math.PI/6
        type(String(i),.5+.378*Math.sin(a),.5-.378*Math.cos(a),.09)
      }
      stroke([[.345,.388],[.5,.5],[.757,.34]],fg,.024)
      stroke([[.5,.5],[.524,.81]],'#b65032',.009)
    }else if(text==='edit_screen'){
      fill('#182539',0,0,1,1)
      fill('#394762',.08,.072,.84,.55)
      hills()
      fill('#1b2538',0,.60,1,.40)
      for(let i=0;i<6;i++)for(let j=0;j<5;j++)
        fill(['#40b9c1','#e3925e','#b999ea','#649ede'][i%4],.055+j*.18,.64+i*.054,.12+.048*Math.sin(i*4+j),.041)
      fill('#fef2b6',.46,.59,.006,.40)
    }else if(text==='chalk'){
      type('高等数学',.43,.178,.113)
      stroke([[.12,.27],[.86,.27]],fg,.005)
      for(const [j,s] of ['f (x) = sin x','f′ (x) = cos x','∫ cos x dx = sin x + C','sin² x + cos² x = 1'].entries())
        type(s,.5,.405+j*.147,.085,j===3?'#ffdf91':fg,'Georgia',false)
    }else if(text==='graph'){
      stroke([[.09,.52],[.93,.52]],fg,.005)
      stroke([[.5,.886],[.5,.115]],fg,.005)
      stroke(Array.from({length:129},(_,i)=>[.1+i/160,.52-.26*Math.sin((i-64)*Math.PI/32)]),'#ffdf91',.009)
      type('y = sin x',.76,.12,.088,fg,'Georgia',false)
    }else if(text==='slides'||text==='campus'){
      hills()
      type('仰恩大学',.5,.173,.146,fg,'SimSun')
      type('YANG-EN  UNIVERSITY',.5,.304,.05,fg,'Georgia',false)
      fill('#b5653b',.447,.385,.106,.008)
    }else if(text.startsWith('museum')||text.startsWith('frieze')){
      const j=Number(text.at(-1)), gold='#b87532',ink='#633722'
      const titles=['前  言','校园标识','爱国爱乡  艰苦筹建','捐资公办  学校初创','民办之路  教育改革',
        '校友风采','领导关怀','董事会及学校领导','吴庆星教育理念书法作品']
      const band=text.startsWith('frieze')
      const palette=['#ebe1d4','#ddcebc','#d2bfa9']
      for(let k=0;k<3;k++){
        const y=band?.4:.83
        g.beginPath()
        g.moveTo(0,H)
        for(let i=0;i<=128;i++){
          const t=i/128+j
          g.lineTo(i/128*W,H*(y+(band?.12:.04)*(k+Math.sin(t*8+k)+.26*Math.sin(t*35))))
        }
        g.lineTo(W,H)
        g.fillStyle=palette[k]
        g.fill()
      }
      // 建筑剪影为导览插画，不复制校史照片。
      const facade=(x,y,w,h,c,n)=>{
        fill(c,x,y,w,h)
        for(let k=0;k<3;k++){
          fill(bg,x,y+k*h*.31,w,h*.054)
          for(let u=0;u<n;u++)fill(bg,x+w*(u+.2)/n,y+h*(.12+.31*k),w*.6/n,h*.144)
        }
      }
      if(band){
        type(['','仰恩湖','学  习','校  园','仰  恩','人  才','科  研','文  化','教  育'][j],.5,.205,.113,ink,'SimSun')
        if(j%2){
          for(let i=0;i<4;i++)facade(.1+i*.095,.42-i*.021,.073,.43+i*.021,'#ac7960',3)
          stroke(Array.from({length:41},(_,i)=>[.475+i*.011,.84-.27*i/10*(1-i/40)]),ink,.02)
          for(let i=1;i<20;i++)fill(ink,.475+i*.022,.84-.27*i/5*(1-i/20),.002,.27*i/5*(1-i/20))
        }else{
          facade(.09,.62,.82,.22,'#987058',29)
          facade(.36,.46,.28,.38,ink,7)
          for(let i=0;i<7;i++)fill(gold,.366+i*.04,.47,.013,.37)
        }
        fill(ink,.05,.84,.9,.014)
        for(let i=0;i<23;i++)fill('#fff5e7',.46+.37*Math.cos(i*3.41),.856+.006*i,.068,.002)
      }else{
        type(titles[j],.51,.146,.071,ink,'SimSun')
        stroke([[.04,.21],[.77,.21],[.794,.184],[.815,.224],[.84,.155],[.86,.213],[.88,.192],[.9,.21],[.96,.21]],gold,.005)
        type('0'+(j+1),.094,.154,.052,gold,'Georgia')
        if(j===0){
          type('仰恩大学微型校史馆',.5,.356,.083,fg,'SimSun')
          type('YANG-EN   UNIVERSITY    /    QUANZHOU',.5,.454,.03,gold,'Georgia')
          fill(gold,.453,.52,.094,.004)
          type('学 会 做 人    ·    守 信 笃 行',.5,.607,.042,ink,'SimSun')
          type('学 会 做 事    ·    创 业 有 成',.5,.685,.042,ink,'SimSun')
        }else if(j===8){
          for(const [i,t] of ['学会做人','守信笃行','学会做事','创业有成'].entries()){
            const x=.797-i*.198
            fill('#f3e6cf',x-.072,.275,.144,.474)
            fill(ink,x-.078,.272,.156,.009)
            fill(ink,x-.078,.746,.156,.009)
            for(let k=0;k<4;k++)type(t[k],x,.364+.099*k,.072,ink,'KaiTi',false)
          }
        }else{
          const cards=[[],['校名','校训','校徽'],['爱国爱乡','艰苦筹建'],['捐资公办','学校初创'],
            ['民办之路','教育改革'],['人文','经管','理工','艺术'],['关怀','发展'],['董事会','学校领导']][j]
          const w=.84/cards.length
          for(const [i,t] of cards.entries()){
            const x=.08+i*w,y=.282+(i%2)*.031
            const color=(j===5||j===7)?'#a33830':i%2?'#ae6239':'#ca8b3e'
            fill('#d4bda2',x+.006,y+.01,w-.017,.415)
            fill('#fffcf6',x,y,w-.017,.415)
            fill(color,x,y,w-.017,.106)
            type(t,x+w/2-.009,y+.055,.043,'#fff9ee','SimSun')
            const mid=x+w/2-.009
            if(j===1){
              if(i===0){
                type('仰恩大学',mid,y+.211,.058,ink,'KaiTi')
                type('YANG-EN UNIVERSITY',mid,y+.302,.021,ink,'Georgia')
              }else if(i===1){
                for(const [k,line] of ['学会做人   守信笃行','学会做事   创业有成'].entries())
                  type(line,mid,y+.207+k*.077,.033,ink,'SimSun')
              }else{
                g.beginPath()
                g.arc(mid*W,(y+.236)*H,.091*H,0,Math.PI*2)
                g.fillStyle='#c4281a'
                g.fill()
                stroke([[mid-.055,y+.269],[mid-.022,y+.204],[mid,y+.24],[mid+.023,y+.195],[mid+.054,y+.269]],'#fff4db',.012)
                type('仙公山',mid,y+.369,.028,ink,'SimSun')
              }
            }else if(j===2||j===7){
              const [name,description]=[['吴庆星','学校创办人'],['仰恩基金会','投资兴办仰恩大学'],['学校董事会','学校的决策机构'],['校长','由学校董事会聘任']][(j===7?2:0)+i]
              type(name,mid,y+.207,.062,ink,'SimSun')
              fill(color,mid-.058,y+.264,.116,.004)
              type(description,mid,y+.318,.039,color,'SimSun')
            }else if(j===3||j===4){
              const [year,caption]=[['1989','仰恩学院独立办学'],['1992','更名为仰恩大学'],['1994','转制为民办'],['1996','吴庆星拟定校训']][2*(j-3)+i]
              type(year,x+w/2-.009,y+.211,.094,color,'Georgia')
              type(caption,x+w/2-.009,y+.31,.043,ink,'SimSun')
            }else{
              facade(x+.021,y+.221,w-.058,.108,color,Math.max(3,10-cards.length))
              facade(x+w*.33,y+.17,w*.29,.16,ink,3)
              type('YANG-EN',x+w/2-.009,y+.377,.018,color,'Georgia')
            }
            fill(color,x+.02,y+.349,w-.057,.006)
          }
        }
        for(let i=0;i<3;i++)facade(.04+.32*i,.869-i%2*.054,.30,.11+i%2*.054,'#c7b6a1',12)
      }
    }else if(text==='books'){
      type('静心阅读',.5,.27,.135,fg,'SimSun')
      for(let j=0;j<8;j++){
        const k=.17+.12*Math.abs(Math.sin(j*1.7))
        fill(['#8d462c','#d89649','#336669'][j%3],.175+j*.083,.825-k,.074,k)
      }
      fill(fg,.1,.83,.8,.014)
    }else if(text==='court_emblem'){
      g.beginPath()
      g.arc(W/2,H*.4,H*.24,0,Math.PI*2)
      g.fillStyle='#c93b2b';g.fill()
      g.lineWidth=H*.03;g.strokeStyle=fg;g.stroke()
      for(let k=0;k<5;k++){
        const a=-Math.PI/2+k*Math.PI*2/5
        type('★',.5+.048*Math.cos(a)*(k?1:0),.4+.052*Math.sin(a)*(k?1:0),k?.07:.14,fg)
      }
      type('中 华 人 民 共 和 国 法 庭',.5,.77,.11,fg,'SimSun')
    }else if(text==='finance_chart'){
      type('经管企业财务仿真看板',.5,.15,.085,fg)
      stroke([[.1,.78],[.9,.78]],'#5b899e',.008)
      stroke([[.1,.26],[.1,.78]],'#5b899e',.008)
      const bars=[.28,.41,.35,.52,.47,.64,.58,.72,.68,.82]
      for(let j=0;j<bars.length;j++){
        const v=bars[j]
        fill(j%3?'#3fb984':'#e36350',.15+j*.072,.78-v*.45,.042,v*.45)
      }
      stroke(bars.map((v,j)=>[.17+j*.072,.76-v*.45]),'#ffd578',.012)
    }else if(text==='lib_guide'){
      type('仰恩图书馆  ·  馆藏楼层导视',.5,.16,.11,fg,'SimSun')
      fill('#246a60',.08,.28,.84,.01)
      type('1F  微型校史馆 / ① 文学 / ② 理工、政法',.5,.43,.074,fg)
      type('2F  外文书 / ① 文教、艺术 / ② 哲学、语言',.5,.61,.074,fg)
      type('3F  301 机房 / ② 经济',.5,.79,.082,fg)
    }else if(text==='reading_wall'){
      type('学 习 强 国',.5,.31,.21,fg,'SimSun')
      fill(fg,.24,.47,.52,.015)
      type('书 香 仰 恩   ·   明 德 笃 行',.5,.64,.105,'#fff4d8')
    }else if(text==='dorm_notice'){
      type('学生公寓安全管理须知',.5,.18,.11,fg)
      fill('#246a60',.1,.28,.8,.01)
      type('1. 请勿在寝室使用大功率违章电器',.5,.45,.08,fg)
      type('2. 离开宿舍请随手锁门并关闭电源',.5,.62,.08,fg)
      type('3. 保持消防通道畅通，严禁堆放杂物',.5,.79,.08,fg)
    }else if(text==='menu_cafe'){
      type('校园饮品与轻食吧',.5,.24,.18,fg)
      fill('#ffd580',.15,.41,.7,.015)
      type('生椰拿铁   ·   杨枝甘露   ·   柠檬茶',.5,.58,.11,'#fff9e8')
      type('手抓饼   ·   酥脆鸡腿   ·   现烤华夫',.5,.78,.11,'#ffe4b2')
    }else if(text==='gym_screen'){
      type('仰 恩 大 学 文 体 中 心',.5,.24,.15,fg,'SimSun')
      fill(fg,.16,.4,.68,.012)
      type('爱 国   ·   求 真   ·   团 结   ·   自 强',.5,.58,.115,'#fff6dc')
      type('YANG-EN UNIVERSITY SPORTS & CULTURE CENTER',.5,.79,.058,'#f7d996','Georgia',false)
    }else if(text==='club_board'){
      type('仰恩大学团学与社团活动室',.5,.2,.115,fg)
      fill('#e0a156',.15,.33,.7,.012)
      type('校团委  ·  学生会  ·  计算机协会  ·  创新创业',.5,.51,.085,'#fff8e6')
      type('青年志愿者服务  ·  科技竞赛集训  ·  文艺沙龙',.5,.7,.08,'#d7ebe3')
    }else if(text==='schedule_board'){
      type('教学楼楼层导视与今日课表',.5,.18,.105,fg)
      fill('#246a60',.08,.28,.84,.01)
      type('1F  前厅 / 多媒体教室 / 实验室',.5,.45,.085,fg)
      type('2F  阶梯教室 / 模拟法庭 / 研讨室',.5,.63,.085,fg)
      type('3F+ 语音实验室 / 自习室 / 专业教室',.5,.81,.085,fg)
    }else{
      type(text,.5,.52,Math.min(.565,.81*w/h/text.length),fg,text==='仰恩大学'?'SimSun':'Microsoft YaHei')
    }
    const map=new T.CanvasTexture(c)
    map.colorSpace=T.SRGBColorSpace
    map.anisotropy=4
    inks.set(key,new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map})))
  }
  const m=inks.get(key).clone()
  m.position.set(x,y,z)
  m.rotation.y=T.MathUtils.degToRad(turn)
  return m
}
