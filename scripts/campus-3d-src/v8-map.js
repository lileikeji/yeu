// 用 21 处同名楼宇拟合 WGS84 到分层版米制平面。与模型有明确对应的楼宇以原件为准。
window.campusMapEntry = (item, spots, byNumber, viewer) => {
  function project([lng, lat]) {
    const east = (lng - 118.60554) * 100860
    const north = (lat - 25.112975) * 110775
    const x = .674025001 * east + .626814505 * north + 1243.52628
    const y = -.621617913 * east + .700840335 * north - 408.254277
    return viewer.cam.position.clone().set(x, y, viewer.grade(x, y) || 0)
  }

  const paths = (item.paths || []).filter(path => path.length >= 3).map(path => path.map(project))
  let point = item.point && project(item.point)
  let width = 94
  if (paths.length) {
    const vertices = paths.flat()
    const xs = vertices.map(p => p.x)
    const ys = vertices.map(p => p.y)
    const x = (Math.min(...xs) + Math.max(...xs)) / 2
    const y = (Math.min(...ys) + Math.max(...ys)) / 2
    point = vertices[0].clone().set(x, y, viewer.grade(x, y) || 0)
    width = Math.max(65, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.45
  }

  const aliases = new Map([
    ['新区学生街', 'west'], ['网络信息中心', 'network'], ['普照彩虹桥', 'river'],
    ['新区操场', 'arena'], ['湖边操场', 'east'], ['旧区学生街', 'shops'],
    ['仰恩基金会体育场', 'tracks'], ['新区教师公寓', 'faculty'], ['文体中心', 'hall']
  ])
  const south = window.southViewFor(item.name)
  let key = aliases.get(item.name) || byNumber.get(Number(item.number))
    || Object.keys(spots).find(k => spots[k].name === item.name && spots[k].p)
  if (item.name === '和昌教学楼' && point) key = point.x > 1400 ? 'ho' : 'hc'
  if (south) key = south === 'street' ? 'shops' : 'gate'
  // 异地同名项目，尤其是工作地图中的商户，直接使用其坐标。
  if (key && point && Math.hypot(point.x - spots[key].p.x, point.y - spots[key].p.y) > 110) key = undefined
  if (item.name === '操场' && point) {
    key = ['arena', 'tracks', 'east'].find(k => spots[k].p.distanceTo(point) < 100)
  }
  const zone = ({ east: '湖边', tracks: '旧区', arena: '新区' })[key] || spots[key]?.zone || item.campusArea
  const title = item.name === '操场' && zone ? zone + '操场' : item.name
  let shot = spots[key]?.shot
  if (point && (!shot || paths.length && key !== 'shops')) shot = [point.x, point.y, point.z + 2, -12, paths.length ? 56 : 36, width]
  if (key === 'gate' && south === 'bridge') shot = [1591, -709, 5, 12, 38, 31]
  if (key === 'gate' && south === 'steps') shot = [1616, -765, 4, 32, 26, 34]
  const pin = key && (!paths.length || key === 'shops') && south !== 'bridge' && south !== 'steps'
    ? spots[key].p : shot && viewer.cam.position.clone().set(shot[0], shot[1], shot[2] + 5)
  // 对面楼离入口很近，定位时用现场通道内的固定距离，之后仍由原相机自由控制。
  if (item.id === 'amap-import-row-024') {
    return { ...item, key, title, zone, paths, searchText: (item.searchText || '') + ' 项目路演厅 旧区报告厅',
      shot: Object.assign([1889.285, -544.241, 15.9, 47.29, 21, 18], { approach: 18 }),
      pin: viewer.cam.position.clone().set(1884.215, -539.561, 21.2) }
  }
  if (item.id === 'amap-import-row-023') {
    return { ...item, key, title, zone, paths,
      shot: Object.assign([1845.36, -545.54, 14, 29, 22, 34], { approach: 34 }),
      pin: viewer.cam.position.clone().set(1849.417, -542.589, 14.4) }
  }
  if (item.id === 'amap-import-row-027') shot = Object.assign([1930.476, -534.632, 12.9, 227.29, 46, 24], { approach: 22 })
  return { ...item, key, title, zone, shot, pin, paths }
}
