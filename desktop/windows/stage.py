"""在临时目录建立公开构建，保持本地工程和原始音轨不变。"""
from importlib.metadata import distribution
from pathlib import Path
import json, shutil, sys, subprocess
from PIL import Image

source, target = (Path(p).resolve() for p in sys.argv[1:])
game = target / 'game'
bundle = target / 'pack'
app = bundle / 'game'
notices = app / '许可说明'
notices.mkdir(parents=True, exist_ok=True)
data = bundle / 'datas'
data.mkdir(exist_ok=True)
# 发布使用和资产一起验收的 Godot 工程，保留全部七套装备与实时材质。
runtime = source / 'game'
# Terrain.gd 将 world.bin 的第 329、358 块拆为主干路 005、021 和相邻物件，碰撞页按拆分后的顺序读取。
with (runtime/'assets/world.bin').open('rb') as world, (runtime/'assets/SandboxCells.bin').open('rb') as cells:
    if int.from_bytes(world.read(4),'little') + 2 != int.from_bytes(cells.read(4),'little'):
        raise ValueError('碰撞索引与拆分后的地形网格数不一致，请运行 game/sandbox/source/cells.py 后重新验收')
game.mkdir(exist_ok=True)
for path in runtime.iterdir():
    if path.is_file() and path.suffix in ('.gd', '.gdshader', '.gdshaderinc', '.godot', '.tscn', '.cfg', '.uid'):
        shutil.copy2(path, game / path.name)
shutil.copytree(runtime/'sandbox', game/'sandbox',
                ignore=shutil.ignore_patterns('source', 'tests', 'record.ps1', 'README.md', 'Director.gd*', 'Shots.gd*'))
# 只在暂存副本移除实录工具的入口，编辑工程仍可按镜头清单录制。
campus = game / 'Campus.gd'
code = campus.read_bytes()
start = code.index(b'    for arg in OS.get_cmdline_user_args():')
end = code.index(b'    if not sandbox.director:DisplayServer.window_set_min_size', start)
assert b'preload("res://sandbox/Director.gd")' in code[start:end]
with campus.open('r+b') as script:
    script.seek(start)
    script.write(code[end:])
    script.truncate()
shutil.copytree(source/'game/assets',game/'assets',dirs_exist_ok=True,
                ignore=shutil.ignore_patterns('detail_*.bin','laugh.wav','*.tmp'))
shutil.copytree(source/'game/.godot/imported',game/'.godot/imported',dirs_exist_ok=True,
                ignore=shutil.ignore_patterns('laugh.wav-*','*.tmp'))
subprocess.run([sys.executable, Path(__file__).with_name('chase_sound.py'), game/'assets/laugh.wav'],check=True)
for name in ('navigation.bin','groves.bin','tiles.json'):
    shutil.copyfile(game/'assets'/name,data/name)
tiles=json.loads((data/'tiles.json').read_text())
assert len(tiles) == 144
with (bundle/'tiles.iss').open('w', encoding='utf-8-sig') as table:
    for key in tiles:
        print(rf'Source: "{{tmp}}\baked\detail_{key}.bin"; DestDir: "{{app}}\ground"; ExternalSize: 22369620; Flags: external ignoreversion',file=table)
Image.open(game/'assets/Lake.png').save(bundle/'Lake.ico', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])
notes=source/'notes'
for name in ('Fonts-OFL.txt','Godot-COPYRIGHT.txt','Godot-LICENSE.txt','Three-LICENSE.txt','actors-LICENSE.txt'):
    shutil.copy2(notes/name,notices)
(notices/'本次移植说明.txt').write_text('本游戏仅供非商业体验。奶蛙模型作者 lanlanyangyang，修改情况和许可见 actors-LICENSE.txt。追逐音效由程序合成。安装期间临时使用 Python、NumPy 和 OpenCV 生成地表。', encoding='utf-8-sig')
for package in ('numpy','opencv-python','pyinstaller'):
    dist=distribution(package)
    license_text=[]
    for path in dist.files:
        if path.name.lower().startswith(('license','copying','notice')) and '.dist-info' in str(path):
            license_text.append(str(path)+'\n'+path.locate().read_text(encoding='utf8',errors='replace'))
    assert license_text,package
    (notices/(package+'-LICENSE.txt')).write_text('\n\n'.join(license_text),encoding='utf8')
shutil.copy2(Path(sys.base_prefix)/'LICENSE.txt',notices/'python-LICENSE.txt')
readme=(notes/'使用说明.txt').read_text(encoding='utf-8-sig')
readme='湖畔 · 仰恩  0.40\n'+readme.split('\n',1)[1]
readme=readme.replace('解压整个文件夹，双击 YEU-Lakeside.exe。','在开始菜单中打开「湖畔 · 仰恩」，也可在安装目录中双击 YEU-Lakeside.exe。')
readme=readme.split('范围与来源')[0]+'范围与来源\n校园包含 369 处精模，使用 213 份独立模型。地形和建筑依据照片与地图估建。\n'
readme+='仅供非商业体验。角色作者 lanlanyangyang，追逐音效由程序合成。详见许可说明目录。\n'
readme+='\n破坏沙盒模式\n关闭地图后，按 Tab 在漫游与破坏沙盒之间切换，按 R 一键复原。\n'
readme+='1 双翼背包，2 敞篷跑车，3 履带推土机，5 火箭筒，6 连发冲击炮，7 重力榴弹炮，8 夜鸢。\n'
(app/'使用说明.txt').write_text(readme,encoding='utf-8-sig')
templates=target/'tools/templates'
templates.mkdir(parents=True,exist_ok=True)
shutil.copy2(source/'tools/templates/windows_release_x86_64.exe',templates)
godot=next((source/'tools').glob('Godot*console.exe'))
for command in [['--import'],['--export-release','Windows Desktop',str(app/'YEU-Lakeside.exe')]]:
    subprocess.run([godot,'--headless','--path',game,*command],check=True)
