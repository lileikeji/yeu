// 只将旧区的明确地点映射到局部机位，保留新区和其他商铺的原生搜索。
window.southViewFor = name => {
  const place = name.replace(/^(仰恩大学)?(旧区|第一教学区)?/, '')
  if (place === '南门天桥') return 'bridge'
  if (place === '南门') return 'gate'
  if (place === '养正便利店') return 'steps'
  if (/^(学生街|商业街)(入口|大门|街口)?$/.test(place)) return 'street'
}
