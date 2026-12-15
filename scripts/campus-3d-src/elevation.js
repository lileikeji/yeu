import {Vector3} from 'three'

const $=s=>document.querySelector(s)
export function elevation(camera, data){
  const overlay=$('#routeHeight')
  const marks=overlay.querySelectorAll('g')
  const chart=$('#gradeChart')
  let route,points,backward
  function project(){
    if(!route||$('#survey').hidden)return
    const screen=points.map(([x,z,,y])=>{
      const pt=new Vector3(x,y-73.5,z).project(camera)
      return [(pt.x+1)*innerWidth/2,(1-pt.y)*innerHeight/2]
    })
    overlay.querySelector('polyline').setAttribute('points',screen.join(' '))
    for(const [i,[x,y]] of [screen[0],screen.at(-1)].entries())marks[i].setAttribute('transform','translate('+x+' '+y+')')
  }

  function show(next,reverse=false){
    route=next
    backward=reverse
    points=reverse?[...route.p].reverse():route.p
    project()
    const first=points[0],last=points.at(-1)
    const run=route.p.at(-1)[2],rise=last[3]-first[3]
    const bridge=['桥面','临水通道'].includes(route.type)
    const trend=['上坡','下坡'].includes(route.trend)?(rise>0?'上坡':'下坡'):route.trend
    const sign=rise>0?'+':''
    const color=trend==='上坡'?'#ac4b29':trend==='下坡'?'#126970':'#666452'
    const name=reverse?route.name.split('至').reverse().join('至').split(' — ').reverse().join(' — '):route.name
    $('#profileHeader b').textContent=name
    $('#reversePath').setAttribute('aria-pressed',String(reverse))
    $('#profileSummary').innerHTML='<b style="color:'+color+'">'+trend+'</b><span>'+Math.round(run)+' m</span><span>'+
      (trend==='上坡'||trend==='下坡'?sign+rise.toFixed(1)+' m　'+sign+(100*rise/run).toFixed(1)+'%':'不判定坡向')+'</span>'
    chart.style.display=bridge?'none':'block'
    if(bridge){
      $('#gradeNote').textContent='水面高程无法代表桥面或临水设施，暂不显示坡度。'
      return
    }
    const levels=points.map(p=>p[3])
    const low=Math.min(...levels),high=Math.max(...levels)
    const coords=points.map(p=>[10+256*Math.abs(p[2]-first[2])/run,58-32*(p[3]-low)/Math.max(4,high-low)])
    chart.innerHTML='<path d="M10 59H266" stroke="#b0c7b7"/>'+
      '<polygon points="10,59 '+coords.join(' ')+' 266,59" fill="'+color+'" opacity=".12"/>'+
      '<polyline points="'+coords.join(' ')+'" fill="none" stroke="'+color+'" stroke-width="2"/>'+
      [0,-1].map(i=>'<circle cx="'+coords.at(i)[0]+'" cy="'+coords.at(i)[1]+'" r="3.4" fill="'+color+'"/>'+
        '<text x="'+(i?270:5)+'" y="14" text-anchor="'+(i?'end':'start')+'" fill="#163f3b" font-size="12">'+
        (i?'B':'A')+' 约 '+levels.at(i).toFixed(1)+' m</text>').join('')
    const note=route.type==='石阶'?'校方确认有石阶，分段与入口走向为估算。':
      run<60?'长度不足两个栅格，不能判断台阶。':
      trend==='待核实'?'变化较小、数据分歧或不确定性较高。':'整体趋势，不能据此确定台阶。'
    $('#gradeNote').textContent='GEDTM30 地面估计 · 约 30 米网格。'+note
  }
  $('#reversePath').onclick=()=>show(route,!backward)
  return {
    project,
    select(id){show(data.find(r=>r.id===id))},
    click(layer,x,z){
      const types={'车行路网':['车行道'],'步行小道':['小道','临水通道'],'叮叮车道与站台':['校车'],'项目标注通道':['小道'],'校主陵园石阶':['石阶']}
      let nearest,dist=Infinity
      for(const r of data){
        if(types[layer]? !types[layer].includes(r.type) : r.name!==layer)continue
        for(const [u,v] of r.p){
          const d=(x-u)**2+(z-v)**2
          if(d<dist){dist=d;nearest=r}
        }
      }
      show(nearest)
    }
  }
}
