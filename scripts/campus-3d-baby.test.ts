import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inflateSync } from 'node:zlib'

const page = readFileSync('public/campus-3d/v8/index.html', 'utf8')
const actor = readFileSync('public/campus-3d/v8/actors/naiwa.js', 'utf8')

test('校园游戏按需载入上传的奶蛙骨骼、顶点、形态键和动作', () => {
  assert.ok(page.includes("import('./actors/naiwa.js')"), '仍在使用旧的程序化人物')
  assert.ok(!page.includes('cartoon-baby-character'))
  const data = inflateSync(readFileSync('public/campus-3d/v8/actors/naiwa.bin'))
  const header = JSON.parse(data.subarray(4, 4 + data.readUInt32LE(0)).toString())
  assert.equal(header.source, '60aca0c07f809a04ff40b1fc3e62dc50fd52065565776691c7fb3e2b9f49be6c')
  assert.equal(header.joints.length, 21)
  assert.equal(header.position[1], 51677 * 3)
  assert.equal(header.indices[1], 301398)
  assert.equal(header.detail.position[1], 1456 * 3)
  assert.equal(header.detail.indices[1], 8388)
  assert.equal(header.detail.transparent, true)
  assert.equal(header.sampleRate, 60)
  assert.ok(header.clips.laugh.frames >= 800)
  assert.ok(header.clips.stifle.frames >= 150)
  assert.ok(header.clips.run.frames >= 30)
  assert.ok(header.clips.ride.frames >= 3)
  assert.ok(header.morphs.some((m: {name:string}) => m.name === 'LaughSquint'))
  assert.ok(readFileSync('public/campus-3d/v8/actors/LICENSE.txt', 'utf8').includes('CC BY-NC 4.0'))
})

test('原声起笑、换气、笑倒和收声时两只奶蛙共用一条时间线', async () => {
  const { reactionAt } = await import('../public/campus-3d/v8/actors/naiwa.js')
  const data = inflateSync(readFileSync('public/campus-3d/v8/actors/naiwa.bin'))
  const offset = 4 + data.readUInt32LE(0)
  const header = JSON.parse(data.subarray(4, offset).toString())
  const wav = readFileSync('public/campus-3d/v8/audio/chase-laugh.wav')
  const first = wav.subarray(44).findIndex((v, i) => i % 4 === 0 && Math.abs(wav.readInt16LE(44 + i)) > 327)
  const onset = first / wav.readUInt32LE(28)
  assert.ok(Math.abs(onset - 1.678) < .005)
  assert.equal(reactionAt(onset - .5).name, 'stifle')
  function shape(seconds: number, index: number) {
    const { name, time } = reactionAt(seconds)
    const clip = header.clips[name]
    return data.readFloatLE(offset + clip.shapes[0] + 4 * (Math.round(time * clip.rate) * header.shapeCount + index))
  }
  assert.ok(shape(1, 1) > .9)
  assert.ok(shape(onset - .25, 0) < .2)
  assert.ok(shape(onset + .2, 0) > .9)
  assert.ok(shape(11.8, 0) < .25)
  assert.ok(shape(12.7, 3) > .85)
  assert.ok(shape(14.05, 0) > .45)
  assert.ok(shape(14.42, 0) < .01)
  assert.ok(header.beats.length >= 865)
  assert.equal(header.beats[60], 0)
  assert.ok(header.beats[120] > .5)
  assert.equal(header.beats[708], 0)
})

test('被抓后先面对面憋笑，再只触发一次齐齐哈尔一起大笑反馈', () => {
  assert.match(page, /齐齐哈尔一起大笑/u)
  assert.match(page, /function playBabyLaugh\(lead=0\)/u)
  assert.equal(page.match(/playBabyLaugh\(/gu)?.length, 2)
  assert.ok(page.includes('models.player.react(soundTime)'))
  assert.ok(page.includes('models.guard.react(soundTime)'))
  assert.match(page, /caughtLead/u)
  assert.match(page, /guardYaw=Math\.atan2/u)
  assert.match(actor, /rate = clip\.rate \?\? 60/u)
  assert.match(actor, /name === 'laugh' \|\| name === 'stifle'/u)
  assert.match(page, /mission==='caught'/u)
})

test('抓捕音频使用完整同步笑声，骑行时加载，重试时停止', () => {
  const game = page.slice(page.indexOf('function campusPlay('), page.indexOf('async function k_()'))
  assert.ok(!game.includes('createOscillator('), '抓捕仍在使用合成提示音')
  assert.ok(game.includes("fetch('./audio/chase-laugh.wav')"))
  assert.ok(game.includes('laughContext.decodeAudioData('))
  assert.ok(game.includes('laughSource.stop()'))
  assert.ok(game.includes('laughSource.start(laughStart)'))
  assert.ok(game.includes('laughContext.currentTime-laughStart'))
  assert.ok(game.includes('laughBuffer?.duration??14.4196'))
  const wav = readFileSync('public/campus-3d/v8/audio/chase-laugh.wav')
  assert.equal(createHash('sha256').update(wav).digest('hex'), '7722da6b845c14a19464e9ba31b094a6f0bc23006045c527d86e6e67e39b46ad')
  assert.ok(readFileSync('public/campus-3d/v8/audio/LICENSE.txt', 'utf8').includes('dsh-naiwa'))
})
