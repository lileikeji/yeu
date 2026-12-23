extends Node

const MODES=["自动","流畅","均衡","高画质","极致"]
const CAPS=[-1,30,45,60,72,90,120,144,0]
const PROFILES=["流畅","均衡","高画质","极致"]
const OPTIONS=["渲染画质","帧率上限","性能显示","重新检测","恢复自动","返回"]
var settings_path="user://graphics.cfg"
var gpu:=RenderingServer.get_video_adapter_name()
var model:=OS.get_model_name().strip_edges()
var cpu:=OS.get_processor_name().strip_edges()
var ram:=float(OS.get_memory_info().physical)/1073741824.
var screen:=-1
var hz:=60
var pixels:=Vector2i.ZERO
var mode:=0
var limit:=0
var show_fps:=false
var profile:=-1
var suggested:=2
var recommended:=60
var cap:=60
var sample_fps:=0.
var measuring:=false
var intervals:Array[int]=[]
var last:int
var start:int
var next_check:=0
var app
var config=ConfigFile.new()

func setup(campus):
    app=campus
    if OS.has_environment("YEU_QA"):settings_path=OS.get_environment("YEU_QA").path_join("graphics.cfg")
    if config.load(settings_path)==OK:
        mode=clampi(config.get_value("video","quality",0),0,MODES.size()-1)
        limit=clampi(config.get_value("video","cap",0),0,CAPS.size()-1)
        show_fps=config.get_value("video","counter",false)
    detect()

func detect():
    screen=DisplayServer.window_get_current_screen()
    hz=roundi(DisplayServer.screen_get_refresh_rate(screen))
    if hz<1:hz=60
    pixels=DisplayServer.window_get_size()
    var onboard=RenderingServer.get_video_adapter_type()==RenderingDevice.DEVICE_TYPE_INTEGRATED_GPU
    var area=pixels.x*pixels.y
    suggested=0 if onboard or ram<7.5 else 1 if area>2600000 or ram<11. else 2
    recommended=mini(60,hz)
    sample_fps=0.
    apply_quality()
    if limit==0 or mode==0:begin()
    else:apply_limit()
    print("DISPLAY ",model," / ",gpu," / ",cpu," usable GiB=",snappedf(ram,.1)," screen=",screen," ",hz,"Hz window=",pixels)

func apply_quality():
    var value=suggested if mode==0 else mode-1
    if value==profile:return
    profile=value
    var vp=get_viewport()
    vp.scaling_3d_mode=Viewport.SCALING_3D_MODE_FSR if profile<2 else Viewport.SCALING_3D_MODE_BILINEAR
    vp.scaling_3d_scale=[.70,.86,1.,1.15][profile]
    var world=app.land
    world.env.ssao_enabled=profile>=1
    world.env.ssr_enabled=profile>=2
    world.env.ssr_max_steps=72 if profile==3 else 40
    world.sun.directional_shadow_max_distance=[85.,145.,215.,290.][profile]
    world.sun.directional_shadow_mode=DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS if profile<2 else DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
    world.sun.directional_shadow_blend_splits=profile>=2
    world.env.glow_enabled=profile>0
    world.sun.light_angular_distance=[.0,.28,.63,.91][profile]
    app.weather.particle_scale=[.35,.66,1.,1.2][profile]
    app.weather.update_rain()

func apply_limit():
    cap=recommended if limit==0 else CAPS[limit]
    Engine.max_fps=0 if cap==hz else cap
    DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_ENABLED if cap==hz else DisplayServer.VSYNC_DISABLED)

func begin():
    measuring=true
    intervals.clear()
    start=Time.get_ticks_usec()
    last=start
    DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
    Engine.max_fps=0

static func pick(speed:float,refresh:int) -> int:
    var target=mini(30,refresh)
    for fps in [40,45,48,60,72,90,120,144,165,180,240]:
        if fps<=refresh and fps<=speed*.91:target=fps
    if refresh<=speed*.91:return refresh
    return target

func sample():
    var now=Time.get_ticks_usec()
    if now>=next_check:
        next_check=now+750000
        var monitor=DisplayServer.window_get_current_screen()
        var rate=roundi(DisplayServer.screen_get_refresh_rate(monitor))
        if screen!=monitor or pixels!=DisplayServer.window_get_size() or (rate>0 and hz!=rate):
            detect()
            return
    if not measuring:return
    if not DisplayServer.window_is_focused():
        start=now
        last=now
        intervals.clear()
        return
    if now-start>650000:intervals.append(now-last)
    last=now
    if now-start<2400000 and intervals.size()<155:return
    if intervals.size()<12:return
    intervals.sort()
    sample_fps=1000000./float(intervals[floori(intervals.size()*.80)])
    if mode==0 and sample_fps<51. and suggested>0:
        suggested-=1
        apply_quality()
        begin()
        return
    recommended=pick(sample_fps,hz)
    measuring=false
    apply_limit()
    print("AUTO quality=",PROFILES[profile]," P80-equivalent=",snappedf(sample_fps,.1)," recommended=",recommended," cap=",cap," hz=",hz)

func adjust(row:int,step:int):
    match row:
        0:
            mode=posmod(mode+step,MODES.size())
            apply_quality()
            begin()
        1:
            limit=posmod(limit+step,CAPS.size())
            measuring=false
            apply_limit()
        2:show_fps=not show_fps
        3:
            begin()
            return
        4:
            mode=0
            limit=0
            show_fps=false
            detect()
        5:
            app.ui.set_panel(app.ui.graphics_back)
            return
    config.set_value("video","quality",mode)
    config.set_value("video","cap",limit)
    config.set_value("video","counter",show_fps)
    var err=config.save(settings_path)
    if err!=OK:push_error("保存画质设置失败 "+error_string(err))
