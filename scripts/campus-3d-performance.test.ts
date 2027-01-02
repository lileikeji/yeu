import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { inflateSync } from 'node:zlib'
import { Box3, BufferAttribute, BufferGeometry, Frustum, Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Vector3 } from 'three'

const root = 'public/campus-3d/v8/'
const page = readFileSync(root + 'index.html', 'utf8')

test('启动时读取的楼栋、图标和照片数据均可解码', () => {
  const nodes = new Map([...page.matchAll(/<script [^>]*id="([^"]+)">([\s\S]*?)<\/script>/g)].map(m => [m[1], m[2]]))
  for (const [, key] of page.matchAll(/JSON\.parse\(at\("([^"]+)"\)\.textContent\)/g)) {
    assert.ok(nodes.has(key), key)
    JSON.parse(nodes.get(key)!)
  }
  const decode = (key: string) => {
    const data = nodes.get('bin-' + key)
    assert.ok(data, key)
    return JSON.parse(inflateSync(Buffer.from(data, 'base64')).toString())
  }
  const ids = decode('model').buildings.map((b: { id: string }) => b.id)
  assert.equal(ids.length, 10)
  assert.ok(ids.includes('gh') && ids.includes('jl'))
  assert.ok(decode('icons').MapPin)
  assert.equal(Object.keys(JSON.parse(nodes.get('photos')!)).length, 147)
})

test('南门、停车场、体育场、山坡石阶和移位楼栋的落脚高度与铺装一致', () => {
  const methods = page.slice(page.indexOf('loadHeights(){'), page.indexOf('findStart(t,e,'))
  const field = inflateSync(readFileSync(root + 'assets/grade.bin'))
  const ground = runInNewContext('new class { ' + methods + ' }', { bc: () => field })
  ground.loadHeights()
  // 同一个水平坐标，上桥和穿桥时取值必须相差一个桥层。
  ground.feet = 6.283879
  assert.equal(ground.grade(1587.51, -704.05), 6.283879)
  ground.feet = 1.148879
  assert.equal(ground.grade(1587.51, -704.05), 1.148879)
  assert.equal(ground.grade(1584.9584378, -699.6796317), 1.148879)
  // 第 56 轮防回归：仰恩图书馆前场（+64 偏移）与湖岸半圆广场落脚高度必须与实景铺装一致。
  assert.equal(ground.grade(1145.167, -405.5), 0.04)
  assert.equal(ground.grade(1102.167, -394.167), 0.04)
  assert.equal(ground.grade(1289, -643), 0.56)
  for (const [x, y, z] of [
    // 第 43 轮重测后这七点位于旧引道两侧，取新地形格网的落脚高度。
    [1618.428528, -677.092019, 14.28],
    [1613.64676238, -672.01345399, 14.12],
    [1614.404186, -671.632226, 14.56],
    [1621.715447, -669.312772, 16.08],
    [1664.431904, -628.263890, 21.40],
    [1666.660648, -628.297039, 21.12],
    [1668.660115, -628.215594, 20.84],
    // 新车道三角形重心的实测铺装高度，独立于漫游高程网格。
    [1616.453643, -678.924983, 12.637475],
    [1610.075008, -673.509747, 11.481924],
    [1623.688134, -667.940863, 16.239994],
    [1662.189463, -629.273518, 21.160830],
    [1666.177387, -631.621056, 20.838519],
    [1668.226516, -631.277916, 20.718438],
    [1651.893155, -662.124502, 17.274577],
    [1729.312031, -532.752555, 16.08],
    [1757.312262, -513.439683, 15.44],
    [1797.765951, -499.685263, 13.68],
    [1802.807450, -499.371128, 13.20],
    [1806.790773, -496.347960, 13.04],
    [669.736033, -527.739357, .64],
    [651, -476, .56],
    [1302.159717, -494.943465, 4.72],
    [293.985801, -274.261697, .32],
    [752, -382, 0],
    [214.5, -286.166667, .44],
    [294.166667, -343.166667, .44],
    [364.166667, -393.166667, .44],
    [259.833333, -579.833333, .44],
    [305.833333, -531.833333, .44],
    [255.833333, -503.833333, .44],
    [362.166667, -491.5, .44],
    [407.5, -450.166667, .44],
    [465.833333, -345.5, .32],
    [444.833333, -361.5, .12]
  ]) {
    const actual = ground.grade(x, y)
    assert.ok(Math.abs(actual - z) < .01, `${x}, ${y} 路面 ${z}，落脚点 ${actual}`)
  }
})

test('精细校园入口小于 1 MB，首屏不内嵌室内、地形或图集', () => {
  assert.ok(Buffer.byteLength(page) < 1_000_000, '精细版仍在首屏传输整座校园')
  assert.doesNotMatch(page, /id="bin-(outside|landscape|interior|grade|atlas)"/)
  assert.ok(page.includes('innerWidth<780?2:1.55'))
  assert.match(page, /async obInside\(\)[\s\S]{0,300}await [^(]+\(["']interior["']\)/)
})
test('分包保留已验收的建筑、树木、路面高程、室内网格和无损贴图', () => {
  const hashes = {
    'assets/aerial55.bin': '14d481e81eba6fa847d364e2c8d5afcaff073600b72d1149dbc7bdcea614666b',
    'assets/atlas.texture': 'a59d82137ecb296073137c459a3a7d08f30672a0b239b1b40b3f694358340548',
    'assets/fold29.texture': '6759d2cc57d8a1dea6c5c8b6ecf7aa11c388d7414307802b0ef7f7e4da5d4e88',
    'assets/grade.bin': '30dd353455cd01e5ce4f13dd1af2876460fe3294cb36abb808fd57462fb1aa5f',
    'assets/interior.bin': '43cae8cdbfc2265ad6e56a127511dd69cc093e5596896a7ca31a454ef33c6132',
    'assets/lake55.bin': 'e496bc853086cb85c229e5a5891e4835a4a33406bef60edb162ca3cbb84c58ed',
    'assets/landscape.bin': '6180c63af2df989ed65b988d2ee20d7ddfed8cd86ed2ff520021d96e2488686a',
    'assets/outside.bin': 'dcdeb82d74aa5bfc267b272df2c8c3a96be0c7d261f3b05c6eea032675b37a85',
    'assets/radar.webp': 'd88cc17b04723b9777a6c865e76145aac7e53df2a644857a000b4f2297773a8b',
    'assets/road29.texture': '36e3aa0b9a39a8eccd1d8ed5d8499a80d2d6fac59adfb2aa56faabf39b83aac1',
    'assets/street43.bin': 'e7cae963cccb891a71bf5d432298b655c0ad0cf28a2ec7e3e2d62e24d87d62a2',
    'assets/survey28.texture': 'ffe121951847bbb1c8634980ed0ecce3949d2258ac439a01c6b0445472376fda',
    'landmarks/admin_center.glb.gz': 'f0b7c7d00fc29e686163ef596357bd2c52cae7399810eb6e6cf7874e0cd25cca',
    'landmarks/basketball_compact.glb.gz': '91723ca099f879fce179830edd2733d617957900e5eeb68ee9169df6843dd42e',
    'landmarks/basketball_school.glb.gz': 'd537733ad8b709eb1ec2232a97f3b3bf86b27c114d0724fa8ebe140ed2f5ea41',
    'landmarks/basketball_slate.glb.gz': 'ba549a58e2dd9c6fd27eae8ff858ca17f74b0c30ae0089a03cb14cd6e4fa2c1b',
    'landmarks/basketball_south.glb.gz': '378989d0803f80d56d142ae379889ccad91b6ee9b7ef8cbdadf51b5365fc0e7f',
    'landmarks/bay_dorm_east.glb.gz': 'c235c3c80998f97fcc9778588921624e355b6ed64477e76fe7f70052bad96519',
    'landmarks/beiyuan_canteen_stairs.glb.gz': '83b6cd46cb30a8cd110fb622cfb1dfa1e3127597e8a7cfc1772c7920289c8873',
    'landmarks/bike_shed_106.glb.gz': '6117e70ef893aeaffb978c3ca759c30fe2a003bc6d3289d2604281f1d4cdd346',
    'landmarks/bike_shed_67.glb.gz': '3fe58b11f5800792daa1f451e792952eb6c087b2fb20f04baa0ad7c35b8122ad',
    'landmarks/bike_shed_75.glb.gz': '40ae09308aa7df93951cfebd41ed9ddcdbb1da4fe460c72021653089355bde0b',
    'landmarks/bike_shed_82.glb.gz': 'ce7f60364d2bf6455400ba9849474f136fbcbd09a710a308779e3aec1ab20512',
    'landmarks/bike_shed_90.glb.gz': 'd86b8a7aca4ee8608c5fc2a344ee19c4bcc9ab112a7425850a85d848b0f91825',
    'landmarks/bike_shed_98.glb.gz': 'd7c51a82f7ed73ce9967b9bf40b3f45b000570064900fa74a38b8e1aa05b87df',
    'landmarks/campus_crosswalks.glb.gz': 'ac2e7e3efe248c00daef6edbb77c754d14ae5fa6d9b4795b703ca4b3e0fa936c',
    'landmarks/campus_gate.glb.gz': '4be692b3e8e791bf2aae9a0e8d43f24338c678cab314949fe82979bd762c7966',
    'landmarks/campus_parking_fleet.glb.gz': '2fa85eb8bb116caf639b6b90009601b32f922593ffb820f4e9eeddc67eed445e',
    'landmarks/campus_street_furniture.glb.gz': 'e1c5e7dd54052f0767db5afa1e8a5f466e220454833d6edc65b4e1e2bf32bfc5',
    'landmarks/ceremonial_garden.glb.gz': 'c2e901e071ce9929fff48f4a6365f5fa9aa9f395d466cade21b857bf7f9d4717',
    'landmarks/changan_hall.glb.gz': 'bfb1d76c61ff4302fcce0bf0281eeb55871bd88f23b5a3203b37e1089c53506b',
    'landmarks/changan_roof_windows_antennas.glb.gz': '539cb49d58b67f8bd3e6beae6e6211f5bdac7684cb2cedf820af239654aa1ecf',
    'landmarks/changchun_hall.glb.gz': 'a93238fec642dc5869748c9293b7a8a4e1e891c1056577ab9bc29b210e587132',
    'landmarks/chuangye_junction_stairs.glb.gz': '03a7247a2e55561dd2bc5d4ba1fd258217a1717a649329a03fca6ebadd3cf49e',
    'landmarks/court_29_30_walk.glb.gz': '6e1740a0388fdfd93a497c3b9e98cf55acaba02150f7b544e4652c5b89afab1c',
    'landmarks/cross_campus_road_005_mid.glb.gz': '67a47338e0a1960cb8ec7168a02c3d2a423bcad9993f996f1b40e42bf8162196',
    'landmarks/cross_campus_road_005_north.glb.gz': '5ac4a2ff8aa0ff46752bc2000d26ad9dce98d506e959eb3e59e82fb1e3a1c0f7',
    'landmarks/cross_campus_road_005_south.glb.gz': '92a241d71762f0d616b9f04fdf3925c38cd8c275df58d85fa6baf93e2bed37f3',
    'landmarks/dorm_bay.glb.gz': 'f2456c2b6566853be63283bae9b5ad93efe2334044c19843aac564047d19e4ca',
    'landmarks/dorm_new_68.glb.gz': '33a53d2951804917517eee1bd929919ad785196342b3bc46ef66deb3e1d0dabb',
    'landmarks/dorm_new_70.glb.gz': 'fe4c38908a290d9d4cf36aea191be8ac831508d362c2e30a9eb7de9fd14acf96',
    'landmarks/dorm_old_court_43.glb.gz': '70b6947b77b15eb80a3985b556c499b8761d500d4b367e65ed7becfc56391ae7',
    'landmarks/dorm_old_court_52.glb.gz': 'ca741a6f6b21f0b2ae0e246787b9a428a52d3619cf676c7f676b673da88ecb92',
    'landmarks/dorm_old_court_slope.glb.gz': '780da1822f46131a395256adc62238c8ea20082602d77fbc4975977c64dfddd6',
    'landmarks/dorm_old_river.glb.gz': '02773fbe1ee40fbe666785623c53d01577d456656bf4e30a05135810ed0ca182',
    'landmarks/east_beam_bridge.glb.gz': '3e1249cd87be34a167c02389a2757ff6ef2490adb530d6f87fdb06879624ff7d',
    'landmarks/east_block_court.glb.gz': 'c5ef97c99e7d23ff1032297aeed4d1b822de1e5d455e056fe82e109aaa76e5f9',
    'landmarks/east_block_gable.glb.gz': '135e0b459ed6fb8be2e5be6feebafc1b50048f4d24d10953816fc29a8d5e7e93',
    'landmarks/east_block_garden.glb.gz': '47d78c9a317c36ca81a00f5791b0ca6ae95cc73886b60ff9652ce67408fb4968',
    'landmarks/east_block_ridge.glb.gz': '31e5ae2e6f7db7141231e75fa31aaa3e4d15b38e5020157b99bdd42080d86b2f',
    'landmarks/east_block_tall.glb.gz': '9bb9b26ab096d400159f8f0f37deab1417d50872483f4f180d1a244646f45c2c',
    'landmarks/east_block_terrace.glb.gz': 'ea8a7624a3f4ce9c1ab2f6da90d55561894ba5cfc423a38cb0b2badab2e24eb1',
    'landmarks/east_block_veranda.glb.gz': '7226403ec011fc69656d8e187ea17920c3a2b96974a672f70a150d7f568ee35f',
    'landmarks/east_canteen.glb.gz': '7c8be6285cb813d46de3c91269a05f8afb85dea4e2a0dc05c34d6435cb71952f',
    'landmarks/east_river_dorm_paths.glb.gz': '64416ce5f020b12c14e2b789a18205c46860853adf9dfe482f1c52d84a243942',
    'landmarks/east_waterfront_road_029.glb.gz': '82f95316ea3dfe72d02f24479ce27881e486c1e804d0f4dc19eb427debe3efcf',
    'landmarks/faculty_tower.glb.gz': '1eb90cf2ec2e66784bd2e60aa0c5f90ead0112e12d8c10b78861eb4a02a5d0ce',
    'landmarks/flag_plaza_terraces.glb.gz': 'cc25dd3b8a594bc2c48e52e61c07783035475de814ecee525d1e55d6388dd0ce',
    'landmarks/football_seven.glb.gz': '432af975eec41980d5fa1980d3bc6febe2efdd1baecc4fc05083d504142377be',
    'landmarks/foundation_stadium.glb.gz': '165bdf4efd7e32240290b6cd041d1b6a49e3bc1ac18e179e1ef7fb61f9784b4c',
    'landmarks/gate_15.glb.gz': '0e436f81aed03e784956673e5c7a78968e7d309ad32d74b42b674b7fea9f6259',
    'landmarks/girls_bay_courts.glb.gz': '34e4a4f4ec21aa09f390ccc538b332bc40139552e36efee380ca3c6240feeb96',
    'landmarks/girls_dorm_gatehouse.glb.gz': '4811feb2e412497e286ec40c53f62e48fbc216ce6f03181aeaa169f191c5af51',
    'landmarks/gonghe_arc_wing_plaza.glb.gz': '6a1525ffdd74145fb3ff0de8eacca6a5612af7f8cfd5bbad030cba5a79d4ead3',
    'landmarks/gonghe_hall.glb.gz': 'dd59690ef687e0024a336cde58c64f7120004ab6230a114759f8f08b7e3ac729',
    'landmarks/gonghe_playground_stairs_gallery.glb.gz': '9aaab21c9e3ab556f963a24f0e09d3a69bc453e420004d68415ab7f33476beb5',
    'landmarks/gonghe_trackside_apron.glb.gz': '338c7fa79e4bc4433237b1104e6d321910e234dca68fc6dbaf9f63bdbf395c67',
    'landmarks/gonghe_west_wall_road.glb.gz': 'de68d2f0faad7b3236e4ac2e4df798dc189be684e98ba4ecac81458d69dcbefb',
    'landmarks/hechang_bridge_stairs.glb.gz': '2aa543d46b581dec0548bb9705a7ae0c2455dbefe6bf5f0ab15c3230a1577672',
    'landmarks/hechang_glazed_lobby.glb.gz': 'ba8dc575bdd706cffeb09afd23d3c5d8345307fe7515bdaf79b52ec80da63a02',
    'landmarks/hechang_junction_dropoff.glb.gz': '10a3a059a4b826475579586b50eedf9e75cc366109a7f7be1d96acb14eebbbb7',
    'landmarks/hechang_north.glb.gz': '05000e3b76111f3158a730a23441c5d5cc9a6ab0f11e955ff626b94b70ddd7f8',
    'landmarks/hechang_parking_lanes.glb.gz': 'fd984aa539071450edb0eb9a2fdde80a44a2af776bc732d5e2ebac39b8156887',
    'landmarks/hillside_archway_pavilions.glb.gz': '360dfdbc467a3d1df076353c236e2b33ae3e77ad1aa0a1746ce63f6b080c9dd5',
    'landmarks/info_center.glb.gz': '78d140fd17456b942e3a6575b528cfa2fa645cb5a35866756457aad81171f75c',
    'landmarks/info_center_lintel_steps.glb.gz': '4839404494b73526173635638c3297c3e463e2f8cb40f909eac70b58edd7718e',
    'landmarks/jilong_eaves_beasts.glb.gz': '8c74fce1b2b85ec10760ea32662bd5488c7c47382ca645ecf694d2f1a8a5064d',
    'landmarks/jilong_hall.glb.gz': 'ee9b54fd81d922dd4c8b96de455d979ff0a0619f1cc549d0f80f279848bd5c99',
    'landmarks/jilong_inner_windows_piers.glb.gz': 'a2d9c7ff9ca93afaa7fb5657193826cd83f75cf91efde4813a3309c72f4029a9',
    'landmarks/jilong_plaza_and_alleys.glb.gz': '00b2b076954d3faaa69be807fc25fc4cc81b8605b69ebb2e8e54804d9d50a7c7',
    'landmarks/jilong_roof_ridges_balustrade.glb.gz': '35b0984c24299313a7860f44dbf748866b64fd2adf91e28d065a776acce00768',
    'landmarks/jilong_upper_road_corner.glb.gz': '76f782b987b9f86b2b6acd4d55c36f8de04ad0befdd4650b2d37ebcc6072b254',
    'landmarks/lakeside_annex.glb.gz': 'a50b9286ff8fc40b10044dcc84f1354cc1709e2ac21f7fbe4bcbd04ec059b732',
    'landmarks/lakeside_forecourt.glb.gz': '403661a2c0767c667d857d096d2966bb1618ae9a7fe18ff53040a03ca98d4c78',
    'landmarks/lakeside_road_018.glb.gz': 'be26f38dd0cf2ac887d808e6e09ea1cc47af4d925d390d4ea07cf3bbc372b9b4',
    'landmarks/lakeside_semicircle_plaza.glb.gz': 'cf811c3c3aca3e5d2be4c2372a5955476ba36dd4ab3c79d4fc46ca4d5cc8e33b',
    'landmarks/lakeside_theater.glb.gz': '5151447defae43436d1b6ad2d7ce48da4aad03b68ccc35177bbe384688755e3a',
    'landmarks/library.glb.gz': 'f335b8075b7e49883a01b302b3d4eb82e1c5e10f8565f6810f72b32f39ba6b33',
    'landmarks/library_central_road_surface.glb.gz': 'aedcf176ef99feadde7d2b56d96f304705700b1bd4ae110af87c8fd30f186383',
    'landmarks/library_entry_stones.glb.gz': 'c6ebe37f33be89b38f60d1603bccbff3fd9305f7f93786bef5b58b2e96b796d7',
    'landmarks/library_parterre.glb.gz': '3bc8ff3793c90e92dbbcf943ec8d0d84d1a502b74da1d4ef2fb62bac6163d3ab',
    'landmarks/living_court_canopy.glb.gz': '311cfbb913dfe4d49caba49d94d608a4dbe84ceb1c96e3ce733468235cfea0b4',
    'landmarks/main_hall_entry_stones.glb.gz': 'cfba16f22acac64ca2a6a7d9d6d72c407f538b7b96731acbe615585c9d963e72',
    'landmarks/main_plaza_bougainvillea.glb.gz': 'bb34f6e5ad4e7297933ab64b1dcbde3c21642e390ae2e7f2597cc28e686e5974',
    'landmarks/memorial_octagon_pavilion.glb.gz': '52a75a50b11f418c565ab1bbf46247fa5023ded965d4c0df5984b29707e17c6b',
    'landmarks/nanyang_arc_track_details.glb.gz': '15689f6712fa3ebc66ce43a20b6f140dd65c2a59e6fd9704b2e944e2b2994607',
    'landmarks/nanyang_hall.glb.gz': '26d759682dec2cb3ab3d3b5eee5caf318a16cfb6ca8eab082f461cb94d0b3747',
    'landmarks/new_campus_lane_walk_junction.glb.gz': 'cbf8c96666d1a3322fa4d851a0467d520bf20e3bab79ed7b024eadaa334f4317',
    'landmarks/new_campus_south_lane_034.glb.gz': '5cc890205e021cdeefb0146e223e4ec387bd35da0147712195e88a662f317e5a',
    'landmarks/new_campus_west_road_001.glb.gz': '3349b39d6c2631712bc23f2bde24d74d203ec1a57bfaa7ce11cb744d199d42eb',
    'landmarks/new_lakefront_boulevard.glb.gz': 'ee9fa26cf41c0c3f32c8866ca5816343da62c3e8e9af6b1b0bec07d2fe86c608',
    'landmarks/new_street_26_2f.glb.gz': 'e3caa8b4bc387fb3c1b43283cb2beb14784e60d5186f1873ec1151a81d33ee07',
    'landmarks/new_street_37_2f.glb.gz': '47fb75dcbbef786ad2f43bcec9441989af1290ae875e2372cbd1dc2a3e823f79',
    'landmarks/new_street_49_2f.glb.gz': '7fc7bbeff72384c630e197884ab782b0aa3bb85761614524bc4436bd9dffe305',
    'landmarks/new_street_50_4f.glb.gz': '42313d83decc29d1cc5ab0410d9e38524dcabc29fe4a75af19a14502c96c8932',
    'landmarks/new_street_56_2f.glb.gz': '9a73547c2b3708fb5d50ca9d004bad59186793293a399b017c7e7618f42dc843',
    'landmarks/new_street_60_2f.glb.gz': 'c3fa5f5ee6b781cfad8b7a8de2da71165b427533fa8310a536434332ca0ea04d',
    'landmarks/new_street_70_2f.glb.gz': '6c82c6266c76ee6bcc40e6c56bad6c7757fbcc96bc80865c528f6b2f3c73c7af',
    'landmarks/new_street_70_3f.glb.gz': 'bd3e14977f7c208ea6fbec68eb4d848e23042c60d169c587d56c26b1082dda97',
    'landmarks/new_street_70_4f.glb.gz': '56eb9b847a6ccbe926f5469b9f27357ada569358aa91356f200b4d9f9ffbed75',
    'landmarks/north_canteen.glb.gz': '51554b4e6aef97c1053474b7755ba5f786123e269d58de7e1624734a8b6e7470',
    'landmarks/north_track_battered_wall.glb.gz': 'eba772059ad3400a6bbbedc7184054a5821b0d472663aa71260a0c12ef1b9b26',
    'landmarks/north_track_field.glb.gz': '20f55a7491b2e28588dff9468e930a9325a71753332912f6160febaed6a7d5e8',
    'landmarks/north_track_wall_coping_shrubs.glb.gz': 'f264e69f336374a0e28b99fe417860e1d67167373e9a69f46488e84e866543fb',
    'landmarks/old_admin.glb.gz': 'f40bd1e7cee172c6761927796cdd3fdee041558a3868cdfe0a5fe798dc6a5807',
    'landmarks/old_campus_main_road_021.glb.gz': '65f64f7cf29bd8ba907a5be628beabc9e857eb16777e99d948c84249da93f056',
    'landmarks/old_campus_main_road_023.glb.gz': '6db2a9837b9ec52ff1f5ef8ffb016aeb70b7ac1da338f59cfd1060e61a7da4db',
    'landmarks/old_core_granite_walk.glb.gz': '8b0fc5bd45aab2fbb5c415d33ff9a477d61a1bf0169b95d66b6d0d1bc08f01ae',
    'landmarks/old_dorm_east.glb.gz': '545c7fe2d5e396f09f82a3c736a7b94cca26fc4f6cbc7bd8464d16aa796f166d',
    'landmarks/old_dorm_waterside.glb.gz': '3daef8c69141ea4932109790ce95dcde6b3274539e376ab6fffda5afde3d33e2',
    'landmarks/old_faculty_tower.glb.gz': '84ddde687e9abf15d6fe75a52f80cf29244ea709c2023f5ec55b789638bf9b14',
    'landmarks/old_hechang_trefoil.glb.gz': '8e8542addf7979c557222f0919b71ac16b5d901d4e1b8e5ae0644643122bfea7',
    'landmarks/old_lakeside_drive.glb.gz': 'ff7b4da3b4cf6f6a37463399c17802f903c4e658a7ed69883a5bfbb6d62f92bc',
    'landmarks/old_library.glb.gz': '226b4c0a3c6c13c289b53dc5aacd5f89a290d0ff864cee08382464718d7abd78',
    'landmarks/old_street_1_1.glb.gz': 'c1dfbf51d8b347eb111896ede537a4954a7db5181a0dc6c26c768fcc2d3532ed',
    'landmarks/old_street_1_2.glb.gz': 'a6ece2ad51b45c608a3fa9e8f67de928a5a69bdd516af606416b76a791d87977',
    'landmarks/old_street_2_1.glb.gz': 'cb22839db49084d29a7f1f1488e86a24c5ed9045067d53b8c1b5e74f7ea87849',
    'landmarks/old_street_3_1.glb.gz': 'fb8cdfe3192f458d4e3f68ff09879964c941cbbef7d59c44062d32281fa56af5',
    'landmarks/old_street_4_1.glb.gz': '4cb04c9950ea8308fc095ff0f2225ea61274f5607b7b6ba341ff8d01bec55117',
    'landmarks/old_street_4_2.glb.gz': '57e67e948f0fcccfc05acd2a877e3568dda8bddf40f6402a641126c0c4f2d176',
    'landmarks/old_street_shops_arcades.glb.gz': '309accd6deb9d45dc0899e12fccd2d07ea6f6410569895814d95e4dcfb0d5797',
    'landmarks/old_street_south.glb.gz': '2b474e849407942e3bd1d841210c2541c75772b7498baa1624267f902ccf6500',
    'landmarks/old_track_apron_sandpits.glb.gz': 'b4a711770660d591dfc83f87224648b5264fe63ad6915a802b73c9dc60a082cd',
    'landmarks/outer_hillside_road.glb.gz': '8e25b861bfac84e4a4cb85baf779302891b099c8315018e054eae343b7565afa',
    'landmarks/puzhao_admin_apron.glb.gz': '97cb13c7a5c188a02a3e90709563c29a2b5dc9b2f80740b22eb55341524c3f96',
    'landmarks/puzhao_auditorium.glb.gz': 'a45eb27edf9c1648cb8a4235fe0ff27cb704ddafc882bb7c954dc13ecbbaa5b9',
    'landmarks/puzhao_bridge.glb.gz': 'e5f288178b8c3729a5103f87fc1b059ab727d0bdbfaa6fc1f826737498b404da',
    'landmarks/puzhao_courtyard.glb.gz': 'ee01728cd2fc3cefda69f824b0caa3c15006f379baee3800e9d00654fbbf8e92',
    'landmarks/puzhao_courtyard_garden_mep.glb.gz': 'fdf5e3c59ea3514e103fe03e8bd21d01d0c434b34c618686656f89488f69e204',
    'landmarks/puzhao_entry_stones.glb.gz': 'f4fbfe6fdb1c10294efb7931944e004c2d7cc3aed5f418bc92c8fc9a0c1365cc',
    'landmarks/rainbow_bridge.glb.gz': '5bb455e8c3a303f7a786bc1c85fec092a884c889b91215b9867a32cef35438d3',
    'landmarks/residence_coaches.glb.gz': '9f7d58935ad07b8f847fdc46bbd42978939238d8548c9b6c63d1dd74bb8523d0',
    'landmarks/river_pavilion.glb.gz': 'a2ab623546fd34567393aab1cd42702d9ad42dccd993e03d0e24cb6fcc764c97',
    'landmarks/roadshow_hall.glb.gz': 'aedabaf2c1cfca5b6b11908eb6f3ab66dc47a214c81a8ae95f87c5b5a6ea2a24',
    'landmarks/roadshow_recycling_hydrant.glb.gz': '549366b247b1dee0562253359eeaf80b0ae6a9d0e10a678895cb419710b4600c',
    'landmarks/roadshow_roadside_hedge.glb.gz': 'c1e72b9d0ff598d946b8216ac4dadf4d14891c15e12b5374e1a59392be097017',
    'landmarks/school_blue_annex.glb.gz': 'b8d97a51b153f14e92ae9f79cff7f0b11c2d03e65e7f294b7386451e4ad8afff',
    'landmarks/school_blue_gym.glb.gz': '150e27aba634626dd36df33c745964bb20bd8042186dde5e23f8f59dea15a163',
    'landmarks/school_court_gallery.glb.gz': '21e1c7f965be4ea8de1dec45fe6a30d4f41718ef6e6821fc88f33d69d5d492d2',
    'landmarks/school_court_wing.glb.gz': '3b5e027136f784c12bca81b46be6141f322a82382fd5fdbcf45d345d2f98dfa7',
    'landmarks/school_fence.glb.gz': '21bb751d3afcd22f8fdcb33384ee3a5f2089856ba25a6c11298a1013af2071f3',
    'landmarks/school_grove.glb.gz': '6170807cb85a2228d65a99a67c62830c9f06ed9dd4c9286f056a03802c0f5e50',
    'landmarks/school_lake_42.glb.gz': '190c418d215a2d0f23e24f65fca5bab07be15658fceb5cf32378f44101bec114',
    'landmarks/school_lake_48.glb.gz': '33560e4504db42ae5cc36ee64c9e3ab8cf3c73248b68c9af10565d6c18852610',
    'landmarks/school_lake_56.glb.gz': '75c30ad4f93ed81faa02dac64df618b76e4b484986d60e30b9cd6f53da7a4bd2',
    'landmarks/school_lake_white.glb.gz': '812c7444369e6e92e1771de8c7eca1d344f07cedd86419922abf09f3ef1cc3de',
    'landmarks/school_red_roof.glb.gz': 'd50189587232581c33e045f55d8b07d60ad8771c883d175470ae7dba916d9791',
    'landmarks/school_red_sidehall.glb.gz': '631780c7af674025111d890c0984de4b3ecaca41e74c39901371205e1e40eb93',
    'landmarks/school_south_court_east.glb.gz': '1ef70b1a410ce32621401c8a5cf97961dab83612b043f800892a04d2dea976c8',
    'landmarks/school_south_court_gallery.glb.gz': 'e1756f48581794f1bd09320eb6b0852ac7ae6cd30acd329efc072b10ff895e8c',
    'landmarks/school_south_court_west.glb.gz': 'b007edeb38320d394750c5c39c73ed572303c3de6734cdc9366211b10940f348',
    'landmarks/school_track.glb.gz': '02b4d800844f170def9d653bf19a188a54cb780e34f93b9653a1e528fc49d393',
    'landmarks/school_trefoil_hall.glb.gz': '1db1922fcd7bae20c130b6a6ac513605c6c8fc2b2756cd8da867d45b078614b4',
    'landmarks/school_twin_long.glb.gz': '83ce4a8c1251a8e823d78f7f773f1093cc50d47357a302602df5d6d86daf355e',
    'landmarks/school_twin_north.glb.gz': 'c3c11cec63847e925d683477c685107f063e04d77a6ca20686c699f1fe58f107',
    'landmarks/school_twin_short.glb.gz': '22e30dd1c03e3a00f84246ef0ede6ac23c086ea319fbad6a900aa538928c38d1',
    'landmarks/school_twin_south.glb.gz': '792d062466ac0dfcd3fba89754bc7abc7c1646b3efed06ca5b514c6649bfe69e',
    'landmarks/security_office.glb.gz': '9c52c7d7f38e0f9dd37b0bab70d59b3f77225afdeb017519e0b7902f5f1dd64a',
    'landmarks/shunan_bend_stairs_wall.glb.gz': '8115c5c6e445a6567ecd7737b1e218cf97cd1731d2870ecf5646b4dc80cf2da3',
    'landmarks/shunan_hall.glb.gz': 'f20d3987f72c554b02f93a834bac14fb9a871fa3ae06b9852d53cb16845be567',
    'landmarks/south_bank_dorm.glb.gz': '4c742d231b154385b632ed0083dd51643936d1e0253cb68263c11b8bcc4b9cae',
    'landmarks/south_bank_track.glb.gz': '1cb4edce4b6455d4fcfd6d2109cbb1feb7b83e5d7a0f97754137ca1377ea53f5',
    'landmarks/south_gate_curbs_markings_walls.glb.gz': '2c1b1fc3ddec1b32d4cb198b49901f12b928cb5599dcfc496715c15190e5f7e5',
    'landmarks/south_gate_palm_refined.glb.gz': '81524322438711361c73f89c9957bb68742160f009b538de82c61b7a50d5d109',
    'landmarks/south_gate_purple_shrubs.glb.gz': '2011eff53591289f8138ed5201193030782f923e3f26fc7cd0db7da6790e714d',
    'landmarks/south_gate_turnstile.glb.gz': '3fbf754deadcd7d68b6abaedfc676e28fcc1ca17cd6cd04a8c8f36b947fc8cc2',
    'landmarks/south_rear_5f.glb.gz': '9f8f5fd0615ae2e25c0e7e6ef496656506c3af5d80e5fdb8795fab50109dc390',
    'landmarks/south_stadium_bench_board.glb.gz': '9a5c5979bf8b117bd04a81194eb6fa996c7e8e088f84181607c63442477a0b72',
    'landmarks/south_street_6f.glb.gz': '4389a8f533b651e1681cce1044d311241042f510f6a5719eb039fe99677ee491',
    'landmarks/south_street_7f.glb.gz': 'd969334bffb8f2eb8752a9eca617b39978d1f2ce8c5710ded57e1ef4756736f7',
    'landmarks/south_uphill_fork_detail.glb.gz': '7854ddf2c25368caf22c1c5fb919df48666c84e2d38117b7a11428fdfafb5f8a',
    'landmarks/sports_center.glb.gz': '0a3f71c55374d557fefa3be1b66f76ece9920b5fb1397a52e4edebdb30fb963c',
    'landmarks/stadium_stands.glb.gz': '274eecf69edbd14af75affbb29a282bb285713d905557912d050b50d15fe3be0',
    'landmarks/staff_turnover_dorm.glb.gz': 'aa9ff1a4c62400300463a6ac79b2c0f285ec2028dad8adf2156ff50157d71d10',
    'landmarks/stand_top_curb_grates.glb.gz': 'cfed2fd19f1931b97ed14a14485434409926bf335834c55a519c02959acf23e6',
    'landmarks/stand_top_nanyang_gutter.glb.gz': 'd2c467f580e9597a4217b94789bf02d2484dc5ccdea84ee5a8c9c9646113123c',
    'landmarks/student_bus_apron_infill.glb.gz': '179c0fa316ec4b0d3f760a30daee2f9421ab94574b259d604ae7edaf363552b1',
    'landmarks/student_street_slope_junction.glb.gz': '13dbd64505d45fea2b139d923b59f4dbca99b1e834c22b117b18981e12a48cc3',
    'landmarks/student_street_south_roads.glb.gz': '7557f099a7325300a00ee34f0d73d9dd843a4579ac07add43b487850adc5ed17',
    'landmarks/third_zone_signpost_slope.glb.gz': 'b145696dafd32907728c44c305be0d1478ccfa2ef02b6f1d5c85e0105ba7766c',
    'landmarks/west_bay_a.glb.gz': '5f4546ee75e8af5657a54364d323e750d3c96745580d4b11217436b22ca5e76a',
    'landmarks/west_bay_c.glb.gz': '8f1784dce393f8cc2fcfd78fe7e1a67be159242313123cde7658bf21ec6b606e',
    'landmarks/west_bay_causeway.glb.gz': '6d12c87feb32d314cb756acd8e2ba1a42e2fa1071da2b5d83609d10892d2716e',
    'landmarks/west_bay_levee_path.glb.gz': 'bd2f4aa1048d9f93dcc29931dc7ecf34bdfca634029590d3618d70237e8def00',
    'landmarks/west_canteen.glb.gz': '210e7d0cb2a04a9bee9f1cb565f60779d66cd79d94c90883bb237d05fec0c2aa',
    'landmarks/west_canteen_gate16_island.glb.gz': '86b164e34fa9c2dd8bce131ebbab1e294534646255f02bc11248b9985affd534',
    'landmarks/west_gate_street_paving.glb.gz': 'e1f3c09a242ed33507efcadfd2124b013870fb27c70e7a1cb8b380db584227e3',
    'landmarks/west_living_lane_036.glb.gz': '386014e2ad8dd974ed3a83576849c74242541ec6163733f8c09a72dce678aa2a',
    'landmarks/west_pond_walk.glb.gz': 'c12cd8ab014211ec3d19f30b0b083deeb533b07f6f770247358ae507c6f418e4',
    'landmarks/west_reservoir_walk.glb.gz': '051142f1eb90057390999b023d508b07ccbaeb3093784cc73a71b8b7b9bfa564',
    'landmarks/west_strip_157.glb.gz': '588414a68f0e28e87610a97057b910a84ad8d270424776e7c3d39038592cbd0a',
    'landmarks/west_strip_61.glb.gz': '29fc821bb5e04ff60dd9d2d0d7097e52f2151130d4eaa4ea73ce3789849ee37b',
    'landmarks/west_strip_80.glb.gz': '2b4ac29998151be6e9a307b8823ff482f67402ea2c8fb8f3a42ae7f923227335',
    'landmarks/west_strip_86.glb.gz': '70c863fa65553eb69d71e288625c1b29cf1d052f77ce326e68709a26ea7a5e86',
    'landmarks/x304_bridge_and_abutments.glb.gz': 'e47d0215dfd294f04e284151e40f74ccfed54302a1726c25e8136fc92e496a0c',
    'landmarks/xiangxian_hall.glb.gz': '6796f4b2e7f5d9f9f943ed7f2ca86b8d1c240ef5a3e4a3d2bb04d8a451230306',
    'landmarks/xiangxian_road_bridge.glb.gz': 'e78bce18122680c7082e962353b06342032c926b2a2dc3619aa51ff0ba59a965',
    'landmarks/yangen_embankment_tree_belt.glb.gz': '26cb2828dfd79d93fb1acf1e8a5cdfc47377640c1e24b06f2b184bb1158ccbf7',
    'landmarks/yangen_lake_embankment.glb.gz': 'c84e48ec217a1ab939a0c62a143cfb0163c876c3d61629a6a695d62a6ff0ec1a',
    'landmarks/yangen_lake_railings.glb.gz': 'b39f4b8195bd9b7a593e01dc3ff023bdf3ad23e741998490d19f7b770ea3ecb5',
    'landmarks/yangen_pavilion.glb.gz': '6ee0189301ba7609b4b18dc17a9cc6ed650815e6a98e90eb7af3b97f5d57c156',
    'landmarks/yangen_plinth_courts.glb.gz': '4e1952867f5ade232b6d2d95ee77d08f914db9c3bb05c2c8bc995fd442d3d30f',
    'landmarks/yangen_roof_ac_unit.glb.gz': 'a5de977d9c23871e66796e1954fd460c250c0d92ebd3c3dffc28731c6848523e',
    'landmarks/yangen_roof_mep_waterproof.glb.gz': 'baf1737e18bdde5d4a9086b11e073855cf0f1b9276d4e2ed27b7879f94bc2e43',
    'landmarks/yangen_stadium_side_wings.glb.gz': '0cfb500ba5086b0391ffd0a193b18fd6c5e7e6e44d45a21770e05dda732034a7',
    'landmarks/yangguang_mangu_wings.glb.gz': 'fcca1cdb4dad7e85377472cc8b9676538ed49d7dd5edc6a55502b3a869381a80',
    'landmarks/yongan_hall.glb.gz': 'f13cdd6b89afbbc7dafb822e6a22adfc643a31f77e655d50d53a406c10614191',
    'landmarks/yongfu_hall.glb.gz': '9a38c90cace94b7e2c8d63fbc46250218942ab231a26c0725d54ca64a5b8b7e9',
    'landmarks/yongkang_steps_court_edge.glb.gz': '28e982374b1bda9b241ee3b8dd2b4ad88a1d34124899eb5d08a95dedb5e2d5ef',
    'landmarks/zechuan_center.glb.gz': 'fe6ecadb6652193a227dda9a476c414fb26fa902436fbad6811b63f54a57a649',
    'landmarks/zechuan_double_column_portico.glb.gz': 'd3b6931fa9429c718afa8437ce810f2b952b62bd4c51520156f405626db31710',
    'landmarks/zechuan_entry_stones.glb.gz': '56f219cc01493b634980224521b3c828b5a2a4138154413e2489e1c0191ed9f6',
    'landmarks/zechuan_lake_pavilion.glb.gz': 'a80415332e13728fbf212bfb199ba4e6f18f6ab688726dc0dbfeff2f588e71f2',
    'landmarks/zechuan_overlook.glb.gz': '8dc07d1cbcf288aa0b45d52afeee59504db97c1eb2830310d4d67426af9bc35d',
    'landmarks/zechuan_roof_machine_house.glb.gz': '6bbf91eb352022b38a16a4c329b3705c2a5facd61084601fb1a21d3a47c50b77',
    'south/lights.json': '2d4a57319854471a6c115356cfc450aa16d5a5e9596f2c8f4af49c9ecfc25ec8',
    'south/south.glb.gz': '4cd8a8373bf6aa25da22ba80502f2c3ba22b3d0f41d81da1cfb46d1a8374ee17'
  }
  assert.equal(Object.keys(hashes).length, 227)
  const south = readFileSync(root + 'south/south.js', 'utf8')
  const specs = runInNewContext(south.split('const landmarkSpecs=')[1]!.split('\n  ]')[0] + ']') as { id: string, file: string, hideLabels: string[] }[]
  assert.equal(specs.length, 369)
  assert.equal(new Set(specs.map(s => s.id)).size, 369)
  assert.deepEqual(structuredClone(specs.slice(341, 345)), [
    {
      id: 'south_uphill_fork_detail', file: 'south_uphill_fork_detail.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r88_survey', maxDist: 1000,
      hideLabels: [
        '路测43 · 开缝雨箅及井盖',
        '路测43 · 双旗灯、标牌和蓝顶宣传栏',
        '南门47 · 上坡分流口圆角三角绿岛及花岗岩缘石',
        '仰光楼外侧 · 下路与旗台路口',
        '南门47 · 配楼南侧高路',
      ],
    },
    {
      id: 'gonghe_west_wall_road', file: 'gonghe_west_wall_road.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r89_survey', maxDist: 1300,
      hideLabels: [
        '南门47 · 坡顶直行与西侧沿墙长路',
        '南门47 · 石砌挡墙与白墙压顶',
        '南门47 · 西墙压顶、泄水孔及挑台栏杆',
      ],
    },
    {
      id: 'student_bus_apron_infill', file: 'student_bus_apron_infill.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r90_survey', maxDist: 165,
      hideLabels: [], bindVisibility: 'south',
    },
    {
      id: 'library_central_road_surface', file: 'library_central_road_surface.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r91_survey', maxDist: 1600,
      hideLabels: [
        '路网 · 主干路 012',
        '路网 · 车道 017',
      ],
    },
  ])
  assert.deepEqual(structuredClone(specs.slice(345, 348)), [
    {
      id: 'yongkang_steps_court_edge', file: 'yongkang_steps_court_edge.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r92_survey', maxDist: 1000,
      hideLabels: [
        '南门47 · 永康两片篮球场与转角网球场',
        '南门47 · 篮球三分线、网球场界线及中网',
        '南门47 · 球架、玻璃篮板及低位围栏',
        '南门47 · 永康折线白阶与双侧人行踏步',
      ],
    },
    {
      id: 'gonghe_arc_wing_plaza', file: 'gonghe_arc_wing_plaza.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r93_survey', maxDist: 1700,
      hideLabels: [
        '南门47 · 共和楼西南弧楼与连贯外廊',
        '南门47 · 外廊栏板、柱网与瓦檐',
        '南门47 · 共和楼方亭与两翼楼梯塔',
        '南门47 · 弧楼周边石坪',
      ],
    },
    {
      id: 'yangguang_mangu_wings', file: 'yangguang_mangu_wings.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r94_survey', maxDist: 1000,
      hideLabels: [
        '南门47 · 仰光楼双进深平顶红砖楼',
        '南门47 · 仰光楼窗间墙与空调、檐口',
        '南门47 · 曼谷楼双进深平顶红砖楼',
        '南门47 · 曼谷楼窗间墙与空调、檐口',
      ],
    },
  ])
  assert.deepEqual(structuredClone(specs.slice(348, 351)), [
    {
      id: 'outer_hillside_road', file: 'outer_hillside_road.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r95_survey', maxDist: 1300,
      hideLabels: [
        '南门47 · 桥下至新区 · 沿山双向公路',
        '南门47 · 新区接入段 · 沿墙公路至原车道019',
        '南门47 · 新区接入段 · 车道标线',
      ],
    },
    {
      id: 'flag_plaza_terraces', file: 'flag_plaza_terraces.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r96_survey', maxDist: 1000,
      hideLabels: [
        '南门47 · 旗台两侧绿篱分级挡台',
        '南门47 · 层叠常绿花坛与修剪圆篱',
        '南门47 · 校名台、三旗、花岗岩面板与灯座',
      ],
    },
    {
      id: 'lakeside_road_018', file: 'lakeside_road_018.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r97_survey', maxDist: 1600,
      hideLabels: [
        '路网 · 车道 018',
      ],
    },
  ])
  assert.deepEqual(structuredClone(specs.slice(351, 354)), [
    {
      id: 'south_gate_curbs_markings_walls', file: 'south_gate_curbs_markings_walls.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r98_survey', maxDist: 1000,
      hideLabels: [
        '路测43 · 虚线、两组振荡线与三处橡胶带',
        '路测43 · 花岗岩路缘及分流岛',
        '路测43 · 逐块砌石、白瓷砖和分段压顶',
      ],
    },
    {
      id: 'new_campus_lane_walk_junction', file: 'new_campus_lane_walk_junction.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r99_survey', maxDist: 1600,
      hideLabels: [
        '路网 · 车道 013',
        '路网 · 步行道 082',
      ],
    },
    {
      id: 'memorial_octagon_pavilion', file: 'memorial_octagon_pavilion.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r100_survey', maxDist: 1850,
      hideLabels: [
        '后山纪念园 · 八角亭金色飞檐、屋脊和宝顶',
      ],
    },
  ])
  assert.deepEqual(structuredClone(specs.slice(354, 357)), [
    {
      id: 'east_waterfront_road_029', file: 'east_waterfront_road_029.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r101_survey', maxDist: 1800,
      hideLabels: [
        '路网 · 主干路 029',
      ],
    },
    {
      id: 'jilong_plaza_and_alleys', file: 'jilong_plaza_and_alleys.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r102_survey', maxDist: 1200,
      hideLabels: [
        '南门47 · 吉龙前坪大方砖与收边',
        '南门47 · 教学楼间夹道',
        '南门47 · 旗台高路护栏与庭灯',
      ],
    },
    {
      id: 'west_bay_levee_path', file: 'west_bay_levee_path.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r103_survey', maxDist: 1450,
      hideLabels: [
        '岸边路网 · 西湾堤顶小路',
      ],
    },
  ])
  assert.deepEqual(structuredClone(specs.slice(357, 360)), [
    {
      id: 'new_campus_south_lane_034', file: 'new_campus_south_lane_034.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r104_survey', maxDist: 320,
      hideLabels: [
        '路网 · 车道 034',
      ],
    },
    {
      id: 'student_street_south_roads', file: 'student_street_south_roads.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r105_survey', maxDist: 498,
      hideLabels: [
        '路网 · 主干路 027',
        '路网 · 车道 028',
      ],
    },
    {
      id: 'west_living_lane_036', file: 'west_living_lane_036.glb.gz',
      pos: [0, 0, 0], yaw: 0, owner: 'r106_survey', maxDist: 420,
      hideLabels: [
        '路网 · 车道 036',
      ],
    },
  ])
  assert.deepEqual(structuredClone(specs.slice(360, 366)), [
    {
      id: 'old_campus_main_road_023', file: 'old_campus_main_road_023.glb.gz', source: 'L1684',
      pos: [1954, -553, 0], yaw: 0, owner: 'r107_survey', maxDist: 650, hideLabels: ['路网 · 主干路 023'],
    },
    {
      id: 'new_campus_west_road_001', file: 'new_campus_west_road_001.glb.gz', source: 'L1664',
      pos: [0, 0, 0], yaw: 0, owner: 'r108_survey', maxDist: 1350, hideLabels: ['路网 · 主干路 001'],
    },
    {
      id: 'x304_bridge_and_abutments', file: 'x304_bridge_and_abutments.glb.gz', source_ids: ['S201', 'S409', 'S410'],
      pos: [0, 0, 0], yaw: 0, owner: 'r109_survey', maxDist: 520, hideLabels: [], bindVisibility: 'south',
      hideSouthNames: [
        'R49 · X304 · 公交站、学生街和桥下统一的九米双车道',
        'R49 · 沿车道斜交的薄壁桥台',
        'R49 · 连续梁与南门楼梯开口',
      ],
    },
    {
      id: 'student_street_slope_junction', file: 'student_street_slope_junction.glb.gz', source_ids: ['S515', 'S516', 'S517'],
      pos: [0, 0, 0], yaw: 0, owner: 'r110_survey', maxDist: 560, hideLabels: [], bindVisibility: 'south',
      hideSouthNames: [
        'R47 · 03–06 · 沿墙下坡与分岔路基',
        'R47 · 03–04 · 高低岔口、斜砌石墙和钢扶手',
        'R47 · 05–08 · 排水、架空线路、消防通道与路灯',
      ],
    },
    {
      id: 'old_street_shops_arcades', file: 'old_street_shops_arcades.glb.gz', source_ids: ['S518', 'S519', 'S524'],
      pos: [0, 0, 0], yaw: 0, owner: 'r111_survey', maxDist: 560, hideLabels: [], bindVisibility: 'south',
      hideSouthNames: [
        'R47 · 87号与坡顶铺面 · 店面、空调、卷帘门和屋脊',
        'R47 · 七号楼与白石骑楼 · 面砖、分户墙和连续挑檐',
        'R47 · 沿街设施 · 折叠棚、桌椅与路灯',
      ],
    },
    {
      id: 'old_campus_main_road_021', file: 'old_campus_main_road_021.glb.gz', source: 'L1683', source_ids: ['L1683'],
      pos: [0, 0, 0], yaw: 0, owner: 'r112_survey', maxDist: 850, hideLabels: ['路网 · 主干路 021'],
    },
  ])
  assert.deepEqual(structuredClone(specs.slice(366)), ['north', 'mid', 'south'].map(section => ({
    id: 'cross_campus_road_005_' + section, file: 'cross_campus_road_005_' + section + '.glb.gz',
    pos: [1108, -475, 14], yaw: 0, owner: 'r113_survey', maxDist: 1850,
    source: 'L1668', source_ids: ['L1668'], hideLabels: ['路网 · 主干路 005'],
    syncGroup: 'L1668', syncCenter: [1108, -475, 14],
  })))
  const belt = specs.find(s => s.id === 'yangen_embankment_tree_belt')
  assert.ok(belt)
  assert.deepEqual(structuredClone(belt), {
    id: 'yangen_embankment_tree_belt', file: 'yangen_embankment_tree_belt.glb.gz',
    pos: [0, 0, 0], yaw: 0, owner: 'r87_l2652', maxDist: 2900,
    hideLabels: ['仰恩楼湖堤 · 球场外侧草带与弧岸树列'],
  })
  for (const [file, owner, count] of [
    ['hechang_glazed_lobby.glb.gz', 'hechang_glazed_lobby_new', 2],
    ['yangen_roof_ac_unit.glb.gz', 'yangen_roof_ac_01', 8],
  ] as const) {
    const instances = specs.filter(s => s.file === file)
    assert.equal(instances.length, count)
    assert.equal(instances[0]!.id, owner)
    assert.equal(instances[0]!.hideLabels.length, 1)
    assert.ok(instances.slice(1).every(s => s.hideLabels.length === 0))
  }
  const packages = Object.keys(hashes).filter(name => name.startsWith('landmarks/'))
  assert.equal(packages.length, 213)
  assert.deepEqual([...new Set(specs.map(s => 'landmarks/' + s.file))].sort(), packages)
  for (const [file, hash] of Object.entries(hashes)) {
    const data = readFileSync(root + file)
    assert.equal(createHash('sha256').update(data).digest('hex'), hash, file)
    if (file === 'assets/grade.bin') assert.equal(inflateSync(data).length, 7080 * 4380 * 2)
  }
  // 两个入口的机器可读清单均需覆盖发布脚本中的全部对象。
  for (const entry of [page, south]) {
    const release = entry.match(/\/\* campus-objects v8r101 (\[.*?\]) \*\//)
    assert.ok(release, '缺少 v8r101 对象清单')
    assert.deepEqual(JSON.parse(release[1]!), Object.keys(hashes))
  }
  for (const script of ['scripts/optimize-campus-v8.mjs', 'scripts/warm-cdn.sh']) {
    const source = readFileSync(script, 'utf8')
    for (const file of Object.keys(hashes)) assert.ok(source.includes(file), script + ' 缺少 ' + file)
  }
})

test('第 55 轮航拍、湖面、路网和南门使用同一不可变资源目录', () => {
  for (const folder of ['assets', 'south']) {
    assert.ok(page.includes(`https://cdn.huiliyill.cn/campus-3d/v8r101/${folder}/`))
  }
  const hash = createHash('sha256').update(readFileSync(root + 'south/south.js')).digest('hex').slice(0, 12)
  assert.ok(page.includes(`script.src = './south/south.js?v=v8r101-${hash}'`))
  assert.ok(page.includes("['outside','landscape','grade','street43','aerial55','lake55'].map(loadPack)"))
  assert.ok(page.includes('new Pr("aerial55",aerial)'))
  const aerial = inflateSync(readFileSync(root + 'assets/aerial55.bin'))
  assert.equal(JSON.parse(aerial.subarray(4, 4 + aerial.readUInt32LE()).toString()).uses.length, 43)
  assert.ok(readFileSync(root + 'south/south.js', 'utf8').includes("dataset.southVersion='v8r101'"))
  assert.ok(page.includes('new Pr("street43",street)'))
  const street = inflateSync(readFileSync(root + 'assets/street43.bin'))
  const header = JSON.parse(street.subarray(4, 4 + street.readUInt32LE()).toString())
  assert.equal(header.uses.length, 15)
  assert.equal(header.geo.length, 15)
  assert.equal(header.geo[1][4], 1, '标线边缘需要横向 UV')
  assert.ok(page.includes('closed.side=hero.side=FrontSide'))
  assert.ok(page.includes('fwidth(tUV.x)'))
  assert.ok(page.includes('this.environment44[t?0:1].texture'))
  assert.ok(page.includes('this.soft?1024:2048'))
  assert.ok(page.includes('href="/lakeside.html?v=040-r86"'))
  assert.match(header.uses[12][5], /树冠/)
  assert.match(header.uses[13][5], /斜纹灌木坡/)
  assert.ok(readFileSync('nuxt.config.ts', 'utf8').match(/globIgnores: \[[^\]]*'\*\*\/campus-3d\/\*\*'/))
})

test('游戏保留校碑广场落点和按需加载的雷达图', () => {
  assert.ok(page.includes('[440.7947,-358.5953,4,45,25,75]'))
  assert.ok(page.includes('[459.8332,-341.6385,5,59,21,96]'))
  assert.ok(page.includes('campusPlay(st,'))
  assert.doesNotMatch(page, /id="radarTexture"/)
  assert.match(page, /function enter\(\)\{[^}]*assetRoot\s*\+\s*'radar\.webp'/)
  const radar = readFileSync(root + 'assets/radar.webp')
  assert.equal(radar.toString('ascii', 8, 12), 'WEBP')
})

test('反射只用两组轮廓与天空，拖动、转场及不可见时不更新', () => {
  const lake = inflateSync(readFileSync(root + 'assets/lake55.bin'))
  const header = JSON.parse(lake.subarray(4, 4 + lake.readUInt32LE()).toString())
  assert.equal(header.uses.length, 2)
  assert.match(header.uses[0][5], /山脊与岸线/)
  assert.match(header.uses[1][5], /校舍轮廓/)
  assert.ok(header.lake.length > 0)
  assert.ok(page.includes("new Pr('lake55',bytes)"))
  assert.ok(page.includes('minFilter:Tn,magFilter:Tn,generateMipmaps:false'))
  assert.ok(page.includes('innerWidth<760?256:512'))
  const pass = page.slice(page.indexOf('mirrorPass(){'), page.indexOf('shadowPass(t){if(this.forceNoShadow'))
  assert.ok(pass.includes('if(this.forceLow||this.moving||this.transition)return'))
  assert.ok(pass.includes('if(!this.seesLake47())'))
  assert.ok(pass.includes('if(this.mirror.width!==w||this.mirror.height!==h)this.mirror.setSize(w,h)'))
  assert.ok(pass.includes('this.render.render(this.lakeScene,a)'))
  assert.ok(!pass.includes('this.render.render(this.scene'))
})

test('南门复用主入口 Three.js 并按视锥和距离裁剪', () => {
  const south = readFileSync(root + 'south/south.js', 'utf8')
  assert.ok(page.includes('window.__THREE__={REVISION:'))
  assert.ok(south.includes('const T=window.__THREE__'))
  assert.doesNotMatch(south, /Multiple instances of Three\.js|from ['"]three/)
  assert.ok(south.includes('compileAsync(root,h.cam,h.scene)'))
  assert.ok(south.includes('cam.position.z<275'))
  assert.ok(south.includes('intersectsBox(bounds)'))
})

test('南门独立模型实际使用网站提供的资源地址', () => {
  assert.ok(page.includes('window.CAMPUS_3D_ASSET_BASE'))
  assert.ok(readFileSync(root + 'south/south.js', 'utf8').includes('window.CAMPUS_3D_ASSET_BASE'))
})

test('航拍关系库按同一地点关联原图、三维控制点和机位', () => {
  const db = JSON.parse(readFileSync(root + 'relations-round42.json', 'utf8'))
  assert.equal(db.version, 42)
  assert.equal(Object.keys(db.photos).length, 30)
  for (const key of Object.keys(db.photos)) {
    const photo = db.photos[key]
    assert.match(photo.sha256, /^[0-9a-f]{64}$/)
    assert.equal(db.cameras[key].flat().length, 8)
    for (const id of photo.shared) assert.ok(db.landmarks[id].photos.includes(key))
    for (const xy of Object.values(photo.anchors) as number[][]) {
      assert.equal(xy.length, 2)
      assert.ok(xy.every(v => v >= 0 && v <= 1))
    }
  }
  assert.ok(db.photos[8].shared.includes('court_group'))
  assert.ok(!db.photos[11].shared.includes('court_group'))
  assert.ok(db.photos[11].shared.includes('bay_courts'))
  assert.ok(db.photos[23].shared.includes('shop_blocks'))
  assert.deepEqual(db.landmarks.water_pavilion.photos, ['28', '29'])
  assert.deepEqual(db.viewport, [900, 1200])
  const fitted = Object.keys(db.photos).filter(k => db.photos[k].controls.length)
  assert.equal(fitted.length, 25)
  assert.deepEqual(db.mirrorX, ['2'])
  for (const k of fitted) {
    const [eye, aim, fov, yaw] = db.cameras[k]
    const angle = yaw * Math.PI / 180
    const delta = aim.map((v: number, i: number) => v - eye[i])
    const [fx, fy, fz] = delta.map((v: number) => v / Math.hypot(...delta))
    const right = [Math.cos(angle), Math.sin(angle)]
    const roll = (db.roll[k] ?? 0) * Math.PI / 180
    const focal = 600 / Math.tan(fov * Math.PI / 360)
    const errors: number[] = []
    for (const { world, pixel, errorPx } of db.photos[k].controls) {
      const [x, y, z] = world.map((v: number, i: number) => v - eye[i])
      const depth = x * fx + y * fy + z * fz
      assert.ok(depth > 0)
      const horizontal = x * right[0] + y * right[1]
      const vertical = fz * (x * right[1] - y * right[0]) + z * (right[0] * fy - right[1] * fx)
      const u = 450 + (db.mirrorX.includes(k) ? -1 : 1) * focal * (horizontal * Math.cos(roll) + vertical * Math.sin(roll)) / depth
      const v = 600 + (db.principalShiftY[k] ?? 0) - focal * (vertical * Math.cos(roll) - horizontal * Math.sin(roll)) / depth
      const error = Math.hypot(u - pixel[0], v - pixel[1])
      assert.ok(Math.abs(error - errorPx) < .02)
      errors.push(error)
    }
    assert.ok(errors.length >= 4)
    errors.sort((a, b) => a - b)
    const mid = Math.floor(errors.length / 2)
    const median = (errors[mid] + errors[Math.floor((errors.length - 1) / 2)]) / 2
    assert.ok(median < 17 && Math.abs(median - db.photos[k].medianErrorPx) < .02, k)
  }
  assert.ok(readFileSync('app/pages/campus-3d.vue', 'utf8').includes('/campus-3d/v8/?embed=1'))
})

test('原生合批逐实例让位并还原，覆盖附校、对岸和同名锚点', async () => {
  const south = readFileSync(root + 'south/south.js', 'utf8')
  const records = (file: string) => inflateSync(readFileSync(root + 'assets/' + file + '.bin'))
  const pack = page.slice(page.indexOf('var Pr=class'), page.indexOf('function Os(i)'))
  const grouping = page.slice(page.indexOf('const sourceIds='), page.indexOf('migration44(this)'))
  const native = south.slice(south.indexOf('const byLabel='), south.indexOf('const batches=[]'))
  const specs = runInNewContext(south.split('const landmarkSpecs=')[1]!.split('\n  ]')[0] + ']')
  const check = await runInNewContext(`(async function(){
    ${pack}
    const yc=${page.split('yc=')[1]!.split(';//')[0]}
    const e=new Pr('landscape',landscape),resume=Infinity
    const variants=[]
    for(const [prefix,data] of Object.entries(packs)){
      const model=new Pr(prefix,data)
      for(const [i,[n,owner,,,k,label,pos]] of model.records.entries()){
        const mesh=Fs(this.site,model.read(n),undefined,[pos],{owner,k,label})
        variants.push({mesh,native:[[prefix+i,label,pos]]})
      }
    }
    const h=this
    h.variants=variants
    ${grouping}
    ${native}
    const sources={},items=new Map()
    for(const spec of landmarkSpecs){
      const refs=nativeFor(spec)
      if(spec.bindVisibility)continue
      sources[spec.id]=refs.map(x=>x.source)
      for(const {target} of refs)if(target.batch)nativeBatches.add(target.batch)
      items.set(spec.id,refs)
    }
    const mask=(sample,hide)=>{
      for(const batch of nativeBatches)batch.mesh.visible=true
      for(const name of hide)for(const {target} of items.get(name))target.visible=false
      applyNativeMasks()
      const {mesh}=items.get(sample)[0]
      return Array.from({length:mesh.count},(_,i)=>{
        const m=new ae()
        mesh.getMatrixAt(i,m)
        return Math.round(m.elements[12]*1000)
      })
    }
    return {sources,mask,batches:h.things.length+variants.length}
  }).call(viewer)`, {
    landscape: records('landscape'), packs: { O: records('outside'), S: records('street43'), A: records('aerial55') },
    viewer: { site: new Group(), details: new Group(), things: [], clickables: [], mats: {} },
    landmarkSpecs: specs, od: new TextDecoder(), T: { Matrix4 }, ae: Matrix4, rn: BufferGeometry,
    Te: BufferAttribute, hr: InstancedMesh, Ee: Mesh, ce: Math.PI / 180, performance, openHero: undefined,
    isHero: () => false,
  })
  assert.equal(check.batches, 1197)
  const sources = structuredClone(check.sources) as Record<string, string[]>
  assert.equal(Object.keys(sources).length, 365)
  for (const [id, refs] of Object.entries(sources)) assert.ok(refs.length && refs.every(Boolean), id)
  assert.deepEqual(sources.library, ['O79', 'O80', 'O81'])
  assert.deepEqual(sources.nanyang_hall, ['O95'])
  assert.deepEqual(sources.gonghe_hall, ['O97'])
  assert.deepEqual(sources.bike_shed_304, ['L304'])
  assert.deepEqual(sources.school_l1798, ['L1798'])
  assert.deepEqual(sources.south_rear_05, ['L1858'])
  const active = (id: string, ...hidden: string[]) => Array.from(check.mask(id, hidden))
  const court = (n: number) => 'school_basketball_0' + n
  assert.deepEqual(active(court(1), court(5), court(6), court(7)), [872353, 880167, 887982, 895797, 999814])
  assert.deepEqual(active(court(1), court(1)), [880167, 887982, 895797, 976370, 984184, 991999, 999814])
  assert.deepEqual(active(court(1), ...Array.from({ length: 8 }, (_, i) => court(i + 1))), [])
  assert.deepEqual(active(court(1)), [872353, 880167, 887982, 895797, 976370, 984184, 991999, 999814])
  assert.deepEqual(active('school_l1797', 'school_l1798'), [684460])
  assert.deepEqual(active('school_l1798', 'school_l1797'), [748194])
  assert.equal(active('south_rear_01', 'south_rear_05').length, 4)
  assert.equal(active('south_rear_05', 'south_rear_01').at(-1), 1062522)
})

function landmarkRegistration(south: string) {
  const mount = south.match(/const lm=\{id:spec\.id,[\s\S]+?(?=\n    }\n    h\.canvas\.dataset\.landmarks=)/)
  assert.ok(mount)
  return mount[0]
}

test('公交前场增补在南门层隐藏或超过 165 米时同步退出，独立路面不受影响', () => {
  const south = readFileSync(root + 'south/south.js', 'utf8')
  const mount = landmarkRegistration(south)
  const select = south.match(/const show=h\.world\.visible[\s\S]+?(?=\n      if\(lm\.group\.visible)/)
  assert.ok(select)
  const c = new Vector3(1654.675, -777.958, 2.086)
  const b = new Box3().setFromCenterAndSize(c, new Vector3(46, 26, 3))
  const cam = new PerspectiveCamera(45, 16 / 9, 0.1, 2000)
  const frustum = new Frustum()
  for (const [distance, visible, expected] of [[40, true, true], [40, false, false], [166, true, false], [40, true, true]] as const) {
    cam.position.copy(c).add(new Vector3(0, 0, distance))
    cam.lookAt(c)
    cam.updateMatrixWorld()
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))
    const context = { cam, frustum, c, b, visible, h: { world: { visible: true } }, inRoom: '' }
    for (const bound of [true, false]) {
      const spec = { maxDist: 165, owner: 'survey', bindVisibility: bound ? 'south' : undefined }
      const show = runInNewContext([
        'const loadedLandmarks=[],group={},oldMeshes=[],nativeBounds=b',
        '{', mount, '}', 'const lm=loadedLandmarks[0]', select[0], 'show',
      ].join('\n'), { ...context, spec, southFallback: undefined })
      assert.equal(show, bound ? expected : distance < 165)
    }
  }
})

test('主干路 005 等三段到齐，共用视锥和 1850 米阈值切回原路', () => {
  const south = readFileSync(root + 'south/south.js', 'utf8')
  const mount = landmarkRegistration(south)
  const selection = south.match(/const southView=\['ground'[\s\S]+?(?=\n    applyNativeMasks\(\))/)
  assert.ok(selection)
  const center = new Vector3(1108, -475, 14)
  const bounds = new Box3().setFromCenterAndSize(center, new Vector3(4, 4, 1))
  const cam = new PerspectiveCamera(40, 16 / 9, 0.1, 4000)
  const native = { visible: true }
  const road005: unknown[] = []
  const loadedLandmarks: unknown[] = []
  const groups = [0, 1, 2].map(() => ({ visible: true }))
  const h = { view: 'campus', world: { visible: true }, canvas: { dataset: {} } }
  for (const i of [2, 0, 1]) {
    const c = center.clone().add(new Vector3((i - 1) * 500, 0, 0))
    const b = new Box3().setFromCenterAndSize(c, new Vector3(10, 10, 2))
    const spec = { id: i, syncGroup: 'L1668', syncCenter: center.toArray(), maxDist: 1850 }
    runInNewContext(mount, {
      T: { Vector3, Box3 }, spec, b, c, group: groups[i], road005, road005Count: 3, loadedLandmarks,
      oldMeshes: [native], nativeBounds: b, southFallback: undefined,
    })
    assert.equal(loadedLandmarks.length, i === 1 ? 3 : 0)
    for (const distance of [40, 1849.999, 1850, 1850.001, 40]) {
      cam.position.copy(center).add(new Vector3(0, 0, distance))
      cam.lookAt(center)
      cam.updateMatrixWorld()
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))
      runInNewContext(selection[0], { h, cam, frustum, bounds, center, root: {}, loadedLandmarks })
      const show = i === 1 && distance < 1850
      for (const j of [2, 0, 1].slice(0, road005.length)) assert.equal(groups[j]!.visible, show)
      assert.equal(native.visible, !show)
    }
  }
})

test('X304 在 520 米切换三件南门原件，不受整层 430 米和 275 米裁剪影响', () => {
  const south = readFileSync(root + 'south/south.js', 'utf8')
  const selection = south.match(/const southView=\['ground'[\s\S]+?(?=\n    applyNativeMasks\(\))/)
  assert.ok(selection)
  const center = new Vector3(1584, -712, 1)
  const bounds = new Box3().setFromCenterAndSize(center, new Vector3(60, 90, 15))
  const cam = new PerspectiveCamera(45, 16 / 9, 0.1, 2000)
  const southFallback = { visible: true, children: Array.from({ length: 3 }, () => ({ visible: true })) }
  const lm = { bindVisibility: 'south', center, bounds, maxDist: 520, group: { visible: false }, southFallback, hideMeshes: [] }
  for (const view of ['ground', 'campus', 'overview', 'room']) {
    for (const distance of [40, 430, 519.98, 520, 520.02, 612, 40]) {
      cam.position.copy(center).add(new Vector3(0, 0, distance))
      cam.lookAt(center)
      cam.updateMatrixWorld()
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))
      const h = { view, world: { visible: true }, canvas: { dataset: {} } }
      runInNewContext(selection[0], { h, cam, frustum, bounds, center, root: {}, loadedLandmarks: [lm] })
      assert.equal(lm.group.visible, view !== 'room' && distance < 520)
      for (const child of southFallback.children) {
        assert.equal(southFallback.visible && child.visible, view !== 'room' && distance >= 520)
      }
    }
  }
})
