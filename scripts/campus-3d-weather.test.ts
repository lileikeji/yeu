import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readCampusWeather } from './campus-3d-src/weather.mjs'

const current = {
  time: 1797752700, temperature_2m: 12.5, relative_humidity_2m: 63, apparent_temperature: 9.1,
  is_day: 1, precipitation: 0, weather_code: 2, cloud_cover: 60, wind_speed_10m: 4.28, wind_direction_10m: 97
}
const now = current.time * 1000

test('天气数据按温度、云量、气象风向和当地昼夜解析', () => {
  assert.deepEqual(readCampusWeather(current, now), {
    time: current.time, temp: 12.5, feels: 9.1, humidity: 63, amount: 0, speed: 4.28, direction: 97,
    kind: 'cloud', label: '多云', night: false, cover: .6, wind: '东', fog: false, wet: false
  })
  const night = readCampusWeather({ ...current, is_day: 0, weather_code: 0, wind_direction_10m: 360 }, now)
  assert.equal(night.kind, 'moon')
  assert.equal(night.wind, '北')
  assert.equal(night.night, true)
})

test('降水代码、阵雪、雾和实际降水量决定特效', () => {
  for (const [kind, codes] of Object.entries({
    rain: [51, 57, 61, 65, 67, 80, 82, 95, 96, 99], snow: [71, 73, 75, 77, 85, 86], fog: [45, 48]
  })) {
    for (const code of codes) {
      const weather = readCampusWeather({ ...current, weather_code: code }, now)
      assert.equal(weather.kind, kind)
      assert.equal(weather.fog, kind === 'fog')
      assert.equal(weather.wet, kind !== 'fog')
    }
  }
  assert.equal(readCampusWeather({ ...current, precipitation: .2 }, now).kind, 'rain')
})

test('空值、错误单位时间、过期和未知天气均不能显示为实时数据', () => {
  for (const invalid of [
    { time: now }, { time: current.time - 2701 }, { temperature_2m: null }, { is_day: 2 },
    { weather_code: 100 }, { precipitation: -1 }, { wind_speed_10m: NaN }, { cloud_cover: 140 }
  ]) assert.throws(() => readCampusWeather({ ...current, ...invalid }, now), /天气数据无效或已过期/)
})

test('地图三维入口使用校园坐标查询天气，并将天气传给场景和天空', () => {
  const page = readFileSync('public/campus-3d/v8/index.html', 'utf8')
  assert.ok(page.includes('https://api.open-meteo.com/v1/forecast?latitude=25.11208&longitude=118.60513'))
  assert.equal(page.match(/uniform vec3 atmosphere;/g)?.length, 2)
  assert.ok(page.includes('mountCampusWeather(st,'))
  assert.ok(page.includes('viewer.weather.setActive(active)'))
})
