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
    if(text==='clock'){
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
    }else if(text.startsWith('museum')){
      const j=Number(text.at(-1))
      type(['1987','仰恩湖畔','校园记忆'][j],.5,.159,.097,fg,'SimSun')
      type(['创校','校园风光','教学与生活'][j],.5,.269,.043,fg)
      hills()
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
      type('1F  微型校史馆 / 自然科学借阅库①',.5,.43,.082,fg)
      type('2F  圆形书架阅览区 / 社科借阅库②',.5,.61,.082,fg)
      type('3F  301 机房 / 文学经济借阅库③',.5,.79,.082,fg)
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
