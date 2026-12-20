export function readCampusWeather(current, now) {
  const codes = {
    0: '晴', 1: '晴间多云', 2: '多云', 3: '阴', 45: '雾', 48: '雾凇',
    51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 56: '冻毛毛雨', 57: '冻毛毛雨',
    61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨',
    71: '小雪', 73: '中雪', 75: '大雪', 77: '米雪',
    80: '阵雨', 81: '阵雨', 82: '强阵雨', 85: '阵雪', 86: '强阵雪',
    95: '雷雨', 96: '雷雨伴冰雹', 99: '雷雨伴冰雹'
  }
  const { time, temperature_2m: temp, apparent_temperature: feels, relative_humidity_2m: humidity,
    cloud_cover: clouds, precipitation: amount, wind_speed_10m: speed, wind_direction_10m: direction,
    is_day: day, weather_code: code } = current
  if (![time, temp, feels, humidity, clouds, amount, speed, direction, code].every(Number.isFinite)
    || !codes[code] || (day !== 0 && day !== 1) || speed < 0 || direction < 0 || direction > 360
    || humidity < 0 || humidity > 100 || clouds < 0 || clouds > 100 || amount < 0
    || now - time * 1000 > 45 * 60000 || time * 1000 - now > 15 * 60000) {
    throw Error('天气数据无效或已过期')
  }
  const snow = (code >= 71 && code <= 77) || code === 85 || code === 86
  const wet = code >= 51 || amount > 0
  const fog = code === 45 || code === 48
  const kind = snow ? 'snow' : wet ? 'rain' : fog ? 'fog' : code >= 2 ? 'cloud' : day ? 'sun' : 'moon'
  const cover = Math.max(clouds / 100, fog || code === 3 ? 1 : wet ? .82 : 0)
  const wind = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'][Math.round(direction / 45) % 8]
  return { time, temp, feels, humidity, amount, speed, direction, wind, kind, cover, fog, wet,
    night: !day, label: codes[code] }
}

// 相机附近的降水使用一个批次，保持场景深度测试，避免雨丝穿过近处建筑。
function campusPrecipitation(viewer, T) {
  const geometry = new T.Geometry()
  const points = new Float32Array(5600 * 6 * 3)
  for (let i = 0; i < points.length; i += 18) {
    const seed = [Math.random(), Math.random(), Math.random()]
    for (let j = 0; j < 18; j += 3) points.set(seed, i + j)
  }
  geometry.setAttribute('position', new T.Attribute(points, 3))
  const material = new T.Shader({
    uniforms: { time: viewer.U.time, wind: { value: new T.Vec() }, snow: { value: 0 }, viewSize: viewer.U.viewSize },
    transparent: true, depthWrite: false,
    vertexShader: `
      uniform float time, snow;
      uniform vec3 wind;
      uniform vec2 viewSize;
      varying vec2 uvDrop;
      varying float alpha;
      void main() {
        vec3 velocity = wind + vec3(0.,0.,mix(-12.,-1.6,snow));
        vec3 delta = position*32. + velocity*time - cameraPosition;
        delta.x += snow*sin(time*1.5+position.y*42.)*.6;
        vec3 p = mod(delta+16.,32.)-16.;
        vec3 eye = mat3(viewMatrix)*p;
        vec4 clip = projectionMatrix*vec4(eye,1.);
        vec2 dir = (mat3(viewMatrix)*velocity).xy;
        vec2 axis = normalize(dir + vec2(.001,0.));
        vec2 across = vec2(axis.y,-axis.x);
        const vec2 corners[6] = vec2[6](vec2(-1.,-1.),vec2(1.,-1.),vec2(1.,1.),vec2(-1.,-1.),vec2(1.,1.),vec2(-1.,1.));
        uvDrop = corners[gl_VertexID % 6];
        float size = clamp(viewSize.y / 850.,.8,2.) * clamp(8./max(1.,-eye.z),.7,1.8);
        vec2 offset = across*uvDrop.x*mix(.85,2.,snow) + axis*uvDrop.y*mix(2.+length(dir)*.55,2.,snow);
        clip.xy += offset*size*2./viewSize*clip.w;
        gl_Position = clip;
        alpha = smoothstep(1.,3.,-eye.z)*(1.-smoothstep(10.,16.,length(p)));
      }`,
    fragmentShader: `
      uniform float snow;
      varying vec2 uvDrop;
      varying float alpha;
      void main() {
        float fade = 1.-smoothstep(.3,1.,length(uvDrop));
        gl_FragColor = vec4(.87,.94,1.,fade*alpha*mix(.59,.94,snow));
      }`
  })
  const drops = new T.Mesh(geometry, material)
  drops.frustumCulled = false
  drops.renderOrder = 90
  viewer.scene.add(drops)
  return drops
}

function mountCampusWeather(viewer, state, tools, T) {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=25.11208&longitude=118.60513&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timeformat=unixtime&timezone=Asia%2FShanghai&forecast_days=1'
  const $ = id => document.getElementById(id)
  const cloud = 'M6 17a4 4 0 1 1 .45-8A6 6 0 0 1 18 10a3.5 3.5 0 0 1 0 7Z'
  const icons = {
    sun: 'M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4M17.5 12a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0',
    moon: 'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z',
    rain: cloud + 'M8 20l-1 2m6-2-1 2m6-2-1 2', cloud,
    snow: 'M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 11l4-1-1-4M20 13l-4 1 1 4M7 18l1-4-4-1M17 6l-1 4 4 1',
    fog: 'M4 6h14M2 10h20M6 14h14M3 18h13',
    offline: cloud + 'M3 2l18 20'
  }
  const panel = document.createElement('section')
  panel.id = 'campusWeather'
  panel.setAttribute('popover', 'auto')
  panel.setAttribute('aria-label', '仰恩大学附近天气')
  panel.innerHTML = `
    <div class="weatherRow"><strong>仰恩大学附近</strong><button id="weatherRefresh">刷新</button></div>
    <div id="weatherReport" hidden>
      <div class="weatherRow"><span id="weatherTemp"></span><b id="weatherSky"></b></div>
      <dl><div><dt>体感</dt><dd id="weatherFeels"></dd></div><div><dt>湿度</dt><dd id="weatherHumidity"></dd></div>
      <div><dt>风向与风速</dt><dd id="weatherWind"></dd></div><div><dt>近 15 分钟降水</dt><dd id="weatherAmount"></dd></div></dl>
    </div>
    <div id="weatherStatus" role="status">正在获取天气…</div>
    <label><input type="checkbox" id="weatherFollow" checked>昼夜跟随校园时间</label>
    <footer>天气模型数据来自 <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a></footer>`
  document.body.append(panel)
  const follow = $('weatherFollow')
  const refresh = $('weatherRefresh')
  const buttons = [$('rightHead'), $('playTools')].filter(Boolean).map(parent => {
    const button = document.createElement('button')
    button.className = 'weatherButton'
    button.setAttribute('popovertarget', panel.id)
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path/></svg><span></span>'
    if (parent === $('rightHead')) parent.prepend(button)
    else parent.append(button)
    return button
  })
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let active = true
  let current, drops, animation, refreshTimer
  let due = 0

  function show(summary, icon, status) {
    for (const button of buttons) {
      button.querySelector('path').setAttribute('d', icons[icon])
      button.querySelector('span').textContent = summary
      button.setAttribute('aria-label', '校园天气 ' + summary + ' ' + status)
      button.title = '校园天气 · ' + status
    }
    $('weatherStatus').textContent = status
  }

  function syncTime() {
    if (!current || !follow.checked || state.evening === current.night) return
    state.evening = current.night
    viewer.toggleTime(state.evening)
    tools()
  }

  function schedule() {
    clearTimeout(refreshTimer)
    if (!active || document.hidden || refresh.disabled) return
    refreshTimer = setTimeout(update, Math.max(0, due - Date.now()))
  }

  async function update() {
    if (!active || document.hidden || refresh.disabled) return
    refresh.disabled = true
    refresh.textContent = '更新中'
    let next
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
      if (!response.ok) throw Error('天气服务返回 ' + response.status)
      next = readCampusWeather((await response.json()).current, Date.now())
    } catch {
      if (current && Date.now() - current.time * 1000 > 45 * 60000) current = undefined
    }
    refresh.disabled = false
    refresh.textContent = '刷新'
    due = Date.now() + (next ? 15 : 5) * 60000
    schedule()
    current = next || current
    $('weatherReport').hidden = !current
    if (!current) {
      show('—', 'offline', '未能获取天气，5 分钟后自动重试')
      viewer.request()
      return
    }
    const { time, label, temp, feels, amount, humidity, wind, speed, direction, kind, wet } = current
    const stamp = new Date(time * 1000).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' })
    show(Math.round(temp) + '°' + (next ? '' : ' · 旧'), kind, next ? label + ' · ' + stamp + ' 北京时间' : '更新失败，显示 ' + stamp + ' 的数据')
    $('weatherTemp').textContent = temp.toFixed(1) + '°C'
    $('weatherSky').textContent = label
    $('weatherFeels').textContent = feels.toFixed(1) + '°C'
    $('weatherHumidity').textContent = humidity + '%'
    $('weatherWind').textContent = speed ? wind + '风 ' + speed.toFixed(1) + ' m/s' : '静风'
    $('weatherAmount').textContent = amount + ' mm'
    if (wet) {
      drops ||= campusPrecipitation(viewer, T)
      const angle = direction * Math.PI / 180
      const drift = Math.min(speed, 9) * .55
      drops.material.uniforms.wind.value.set(-Math.sin(angle) * drift, -Math.cos(angle) * drift, 0)
      drops.material.uniforms.snow.value = Number(kind === 'snow')
      const count = Math.min(drops.geometry.attributes.position.count / 6, 1400 + amount * 1900)
      drops.geometry.setDrawRange(0, 6 * Math.round(count * (innerWidth < 780 ? .8 : 1)))
    }
    syncTime()
    viewer.request()
  }

  viewer.weather = {
    setActive(value) {
      active = value
      if (!active || document.hidden) {
        clearTimeout(animation)
        panel.hidePopover()
      } else viewer.request()
      schedule()
    },
    draw() {
      const outside = viewer.view === 'campus' || viewer.view === 'ground'
      const weather = outside && current
      viewer.U.atmosphere.value.set(weather ? weather.cover : 0, weather?.fog ? 1 : 0, weather?.wet ? 1 : 0)
      if (!drops) return
      clearTimeout(animation)
      drops.visible = !!weather?.wet && active && !document.hidden && !reduced.matches
      // 角色停步时游戏也会停绘。移动时已有的新帧会重置这个计时器。
      if (drops.visible) animation = setTimeout(() => viewer.request(), 42)
    }
  }
  document.addEventListener('visibilitychange', () => viewer.weather.setActive(active))
  window.addEventListener('online', update)
  reduced.addEventListener('change', () => viewer.request())
  follow.onchange = syncTime
  refresh.onclick = update
  show('…', 'cloud', '正在获取天气…')
  schedule()
}
