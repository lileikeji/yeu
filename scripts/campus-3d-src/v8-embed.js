// 原包负责网格、楼层、室内和标签避让。宿主负责地点、活动、区域、筛选及选中状态。
window.mountCampusV8 = ({ viewer, spots, focus, state, redraw, labels, renderSearch, close, mouse, touch, icon, toast }) => {
  const embedded = window.parent !== window && new URLSearchParams(location.search).get('embed') === '1'
  const notify = (type, payload) => {
    if (embedded) window.parent.postMessage({ type, ...payload }, location.origin)
  }
  const actions = document.createElement('div')
  actions.id = 'campusActions'
  actions.innerHTML = `
    <a id="desktopDownload" href="/lakeside.html?v=040-r86" target="_blank" rel="noopener">电脑版下载</a>
    <button id="return2d" aria-label="返回 2D"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>返回 2D</button>
    <button id="transitLink"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="16" rx="3"/><path d="M5 12h14M5 7h14M8 15.5h1m6 0h1M8 19v2m8-2v2"/></svg>叮叮车</button>
  `
  document.getElementById('brand').after(actions)
  const back = document.getElementById('return2d')
  back.hidden = !embedded
  back.onclick = () => notify('campus3d:close')
  document.getElementById('transitLink').onclick = () => embedded ? notify('campus3d:transit') : location.assign('../')
  if (!viewer) {
    notify('campus3d:ready')
    return
  }

  const { ctl } = viewer
  const byNumber = new Map(Object.entries(spots).filter(([, s]) => s.mapNo).map(([k, s]) => [s.mapNo, k]))
  const same = (a, b) => a?.kind === b?.kind && a?.id === b?.id
  let active = true
  let entries = []
  let selected
  let pending
  let southStarted = false
  const panel = document.getElementById('panel')
  const area = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  area.id = 'mapOutline'
  area.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(area.namespaceURI, 'path')
  area.append(shape)
  document.getElementById('labels').before(area)

  spots.gh.shot = [1565, -532, 22, 61, 28, 204]
  spots.gh.b.desc = '校图 18 号。沿跑道上台阶到达二楼外廊，教学楼在靠近宏船楼的一端转弯。'
  spots.changan.desc = '紧邻宏船楼与长春楼，斜向面对旧区操场。'
  spots.changchun.desc = '主席台后方，低矮前楼底层架空，后楼有水平窗带。'
  spots.admin1.desc = '紧邻长春楼，正面有三组深色叠檐，楼前是三角形草坪。'
  spots.yangon.desc = '从湖边面向吉龙教学楼，仰光楼在校训墙左侧。'
  spots.bangkok.desc = '从湖边面向吉龙教学楼，曼谷楼在校训墙右侧。'
  spots.hallold.desc = '沿旧区行政楼和吉龙楼之间的路可到达礼堂。朝操场和湖边两侧均有门厅。'
  spots.gate.shot = [1585, -714, 6.5, 34, 11, 15]
  spots.gate.p.set(1584, -712, 9.8)
  spots.shops.shot = [1616.9, -784.3, 4.5, 111, 17, 21]
  spots.shops.p.set(1616.9, -784.3, 7.1)
  spots.gate.name = '旧区南门'
  spots.shops.name = '旧区学生街'
  const request = viewer.request.bind(viewer)
  viewer.request = depth => {
    if (active) request(depth)
  }
  function configureCamera() {
    const campus = state.mode === 'campus'
    ctl.mouseButtons.LEFT = campus ? mouse.PAN : mouse.ROTATE
    ctl.mouseButtons.RIGHT = campus ? mouse.ROTATE : mouse.PAN
    ctl.touches.ONE = campus ? touch.PAN : touch.ROTATE
    ctl.touches.TWO = campus ? touch.DOLLY_ROTATE : touch.DOLLY_PAN
    ctl.zoomToCursor = campus
    if (campus) {
      document.getElementById('instructions').textContent = matchMedia('(pointer:coarse)').matches
        ? '单指平移 · 双指缩放或转动' : '拖动平移 · 右键旋转 · 滚轮缩放'
    }
  }

  function showSelection() {
    panel.classList.remove('mapSelection')
    document.getElementById('mapDetails')?.remove()
    if (state.mode !== 'campus') return
    if (selected) {
      const info = document.createElement('div')
      info.id = 'mapDetails'
      const title = document.createElement('strong')
      title.textContent = selected.title
      const detail = document.createElement('small')
      detail.textContent = [selected.hasActivities && '有活动', selected.address || selected.summary || selected.zone]
        .filter(Boolean).join(' · ')
      const clear = document.createElement('button')
      clear.className = 'plain'
      clear.setAttribute('aria-label', '取消选中')
      clear.innerHTML = icon('X')
      clear.onclick = () => {
        clearSelection()
        notify('campus3d:clear')
      }
      info.append(title, clear)
      if (detail.textContent) info.append(detail)
      panel.classList.add('mapSelection')
      panel.prepend(info)
    }
    labels()
    viewer.request()
  }

  function clearSelection() {
    selected = undefined
    if (state.mode === 'campus') {
      state.spot = 'all'
      history.replaceState(history.state, '', '#campus/all')
      redraw()
      configureCamera()
      viewer.offset()
    }
    showSelection()
  }

  function locate(item) {
    close()
    if (item.shot) {
      focus(item.key || 'all', { replace: true, mapItem: item })
    } else {
      selected = item
      showSelection()
      toast('该地点暂无模型坐标，可返回 2D 查看详情')
    }
  }
  function choose(item) {
    locate(item)
    notify('campus3d:select', { kind: item.kind, id: item.id })
  }

  // 目录、原生网格拾取、楼层切换也走原地图的选中逻辑。宿主回传相同 ID 时保留当前镜头。
  window.campusSelectionChanged = item => {
    configureCamera()
    const next = item || entries.find(e => e.key === state.spot && e.point)
      || entries.find(e => e.key === state.spot)
    if (!item && !same(next, selected)) {
      if (next) notify('campus3d:select', { kind: next.kind, id: next.id })
      else notify('campus3d:clear')
    }
    selected = next
    showSelection()
  }

  const frameDone = viewer.ui.frameDone
  viewer.ui.frameDone = (cam, angle) => {
    frameDone(cam, angle)
    const campus = state.mode === 'campus'
    if (!southStarted && campus && Math.hypot(cam.position.x - 1584, cam.position.y + 748, cam.position.z) < 410) {
      southStarted = true
      const script = document.createElement('script')
      script.src = './south/south.js?v=v8r19'
      function failed(error) {
        console.error('南门局部加载失败', error)
        toast('南门细节加载失败，已保留全校模型')
      }
      script.onerror = failed
      script.onload = () => window.installCampusSouth(viewer).catch(failed)
      document.head.append(script)
    }
    const paths = campus && state.labels && selected?.paths
    if (paths?.length) {
      shape.setAttribute('d', paths.map(path => {
        const points = path.map(p => viewer.project(p))
        return points.every(Boolean) ? 'M' + points.map(p => p.join(',')).join('L') + 'Z' : ''
      }).join(' '))
    } else if (shape.hasAttribute('d')) shape.removeAttribute('d')
  }

  function bindItem(button, item) {
    button.dataset.mapKind = item.kind
    button.dataset.mapId = item.id
    button.onclick = () => choose(item)
    if (item.hasActivities) button.classList.add('hasActivity')
  }
  window.appendCampusPins = (pins, layer) => {
    if (!entries.length) return false
    const visible = entries.filter(e => e.pin && (e.visible || e === selected))
    const priority = e => e === selected ? 5 : e.hasActivities ? 4 : spots[e.key]?.b ? 3 : e.key ? 2 : 1
    const placed = new Set()
    for (const item of visible.sort((a, b) => priority(b) - priority(a))) {
      if (item.key && placed.has(item.key)) continue
      if (item.key) placed.add(item.key)
      const el = document.createElement('button')
      bindItem(el, item)
      el.className += ' pin ' + (item === selected ? 'hot' : spots[item.key]?.b ? '' : 'smallPin')
      el.innerHTML = spots[item.key]?.b ? icon(spots[item.key].icon) : ''
      const stem = document.createElement('i')
      stem.className = 'stem'
      el.append(document.createTextNode(item.title), stem)
      el.style.setProperty('--stick', '16px')
      layer.append(el)
      pins.push({ el, p: item.pin, stem: 16, priority: pins.length })
    }
    return true
  }

  window.renderMapResults = (text, body) => {
    const q = text.trim().toLowerCase()
    if (!q) return
    const matches = entries.filter(e => [e.title, e.searchText, e.address, e.name].some(t => t?.toLowerCase().includes(q)))
    if (!matches.length) return
    const native = body.querySelectorAll('[data-act="spot"]')
    if (!native.length && !body.querySelector('#hits')) body.replaceChildren()
    const keys = new Set(matches.map(e => e.key))
    for (const row of native) {
      if (keys.has(row.dataset.key)) row.remove()
    }
    const count = body.querySelectorAll('[data-act="spot"]').length
    if (native.length && count) body.firstElementChild.textContent = '模型地点 · ' + count
    else if (native.length) body.firstElementChild.remove()
    const list = document.createDocumentFragment()
    const heading = document.createElement('h3')
    heading.textContent = '校园地图 · ' + matches.length
    list.append(heading)
    const score = e => e.name === q ? 2 : e.title.toLowerCase().includes(q) ? 1 : 0
    for (const item of matches.sort((a, b) => score(b) - score(a))) {
      const row = document.createElement('button')
      row.className = 'listHit'
      bindItem(row, item)
      row.innerHTML = icon(item.kind === 'area' ? 'Map' : 'MapPin') + '<span><strong></strong><small></small></span>' + icon('ChevronRight')
      row.querySelector('strong').textContent = item.title
      row.querySelector('small').textContent = [item.kind === 'area' ? '地图区域' : item.address || item.zone,
        !item.shot && '暂无模型坐标', item.hasActivities && '有活动'].filter(Boolean).join(' · ')
      list.append(row)
    }
    body.prepend(list)
  }

  function updateCatalog({ items, selected: choice }) {
    viewer.loadHeights()
    entries = items.map(item => window.campusMapEntry(item, spots, byNumber, viewer))
    const next = choice && entries.find(e => same(e, choice))
    if (!same(next, selected) && next) locate(next)
    else if (!next && selected) clearSelection()
    else {
      selected = next
      showSelection()
    }
    if (document.getElementById('query')) renderSearch()
  }

  configureCamera()
  if (state.mode === 'campus' && ['gate', 'shops'].includes(state.spot)) viewer.toShot(spots[state.spot].shot, false)
  if (!embedded) return
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== window.parent) return
    const msg = event.data
    if (msg?.type === 'campus3d:visibility') {
      active = Boolean(msg.active)
      if (active) {
        viewer.size()
        if (pending) {
          updateCatalog(pending)
          pending = undefined
        }
        viewer.request(true)
      } else {
        cancelAnimationFrame(viewer.frameID)
        viewer.frameID = 0
        viewer.keys.clear()
        viewer.walk = { x: 0, y: 0 }
        viewer.stopLook()
      }
    } else if (msg?.type === 'campus3d:catalog') {
      if (active) updateCatalog(msg)
      else {
        pending = msg
        if (!msg.selected && selected) clearSelection()
      }
    }
  })
  notify('campus3d:ready')
}
