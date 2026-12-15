// 与园地图保持相同的 WGS84 原点。车道按约 1 米间隔采样，每次只投影收到的坐标。
export function locateBuses(snapshot,lanes,now){
  const {routes,buses,fetchedAt,coordinateSystem}=snapshot
  if(coordinateSystem!=='wgs84'||!Array.isArray(routes)||!Array.isArray(buses))throw Error('校车数据格式不匹配')
  const recent=t=>Math.abs(now-Date.parse(t))<=15000
  if(!recent(fetchedAt))return {message:'定位已过期',cars:[]}
  const unique=new Map()
  for(const bus of buses){
    const route=routes.find(r=>r.routeId===bus.routeId)
    if(!route||!recent(bus.updatedAt)||!Number.isFinite(bus.lng)||!Number.isFinite(bus.lat))continue
    const dir=Number(route.stops[0].lng<route.stops.at(-1).lng)
    const {frames}=lanes[dir]
    const x=(bus.lng-118.60554)*100860,z=(25.112975-bus.lat)*110775
    let gap=Infinity,index=0
    for(let i=0;i<frames.length;i++){
      const f=frames[i]
      const sq=(f[1]-x)**2+(f[2]-z)**2
      if(sq<gap){gap=sq;index=i}
    }
    // 同一车名可能在两条线路出现，采用较近的上报。过滤远离路线的车场位置。
    if(gap>150**2||unique.get(bus.busName)?.gap<=gap)continue
    const a=frames[Math.max(0,index-2)],b=frames[Math.min(frames.length-1,index+2)]
    unique.set(bus.busName,{bus,dir,gap,point:frames[index],yaw:Math.atan2(a[1]-b[1],a[2]-b[2]),
      pitch:Math.atan2(b[3]-a[3],Math.hypot(a[2]-b[2],a[1]-b[1]))})
  }
  return {cars:[...unique.values()],message:buses.length?'暂无有效沿线定位':'暂无车辆上报'}
}
