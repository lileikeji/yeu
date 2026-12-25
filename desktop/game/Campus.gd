extends Node3D

# 前十二项为漫游镜头，随后依工作地图源行顺序追加。末列为航拍高度。
const TOURS=12
var north:Vector2
var PLACES=[
    ["吉龙楼 · 校训墙",1698.1,688.1,1698.4,660.9,0],
    ["旧区操场",1588.9,549.7,1644.2,485.0,0],
    ["林荫大道",1659.9,598.6,1666.1,558.4,0],
    ["南洋楼",1611.3,664.0,1609.5,648.0,0],
    ["南门桥",1591.5,717.3,1582.5,711.0,0],
    ["旧区学生街",1652.7,751.6,1640.0,768.0,0],
    ["和昌楼",1936.0,535.0,1974.0,486.0,0],
    ["仰恩教学楼",769.0,682.0,744.0,650.0,0],
    ["彩虹桥 · 航拍",1910.3,856.1,2025.9,712.2,61],
    ["仰恩湖 · 航拍",1811.0,980.0,1580.0,577.0,29],
    ["新区 · 航拍",613.4,278.7,669.2,519.2,146],
    ["全校 · 航拍",2230.0,1335.0,1415.0,552.0,545]
]
var land=preload("res://Terrain.gd").new()
var ride=preload("res://Ride.gd").new()
var people=preload("res://People.gd").new()
var weather=preload("res://Weather.gd").new()
var halls=preload("res://Halls.gd").new()
var ui=preload("res://Overlay.gd").new()
var graphics=preload("res://Graphics.gd").new()
var camera:=Camera3D.new()
var feet:=Vector3(1701.3,16.4,689.2)
var yaw:=0.0
var pitch:=-.12
var facing:=0.0
var speed:=0.0
var height:=0.0
var lift:=0.0
var flight:=Vector3.ZERO
var flying:=false
var first:=false
var started:=false
var progress:=.02
var ready_game:=false
var angle:=0.0
var last_place:=0
var view_height:=0.0
var photo_busy:=false
var ambient:=AudioStreamPlayer.new()
var step_sound:=AudioStreamPlayer.new()
var stride:=0.0
var goal:=-1
var visited: Array[int]=[]
var momentum:=Vector3.ZERO
var orbit_time:=0.
var camera_arm:=4.1
var camera_zoom:=0.
var shoulder:=1.
var framing:=.32
var focus_amount:=0.
var bank:=0.
var cam_lag:=Vector3.ZERO
var pending_jump:=0.
var impact:=0.
var stick_look:=Vector2.ZERO
var pad_move:=Vector2.ZERO
var triggers:=Vector2.ZERO
var pad_buttons:Dictionary={}
var pad_active:=false
var energy:=1.0
var exhausted:=false
var amap_markers:Array=[]
var amap_payload:Dictionary={}
const PHONE_KEYS=[KEY_M,KEY_T,KEY_Y,KEY_E,KEY_V,KEY_C,KEY_B,KEY_F,KEY_I,KEY_J,KEY_K,KEY_P]
var fly_index:=-1
var OVERLOOKS:Array=JSON.parse_string(FileAccess.get_file_as_string("res://assets/lenses.json"))
const SCENIC_STOPS=[
    ["吉龙楼 · 永康球场",1645,89,757,1697,20,674],
    ["长春楼 · 两级停车场",1793,74,418,1766,14,507],
    ["礼堂后坡 · 三岔口",2004,68,639,1918,8,627],
    ["湖边校门",1817,20,757,1784,2,757],
    ["新区和昌 · 蓝顶天窗",488,68,277,517,10,307],
    ["新区运动场 · 仰恩楼",595,128,387,693,5,507],
    ["生活区 · 球场与雨棚",203,127,206,297,1,277],
    ["新区商业街",308,90,309,387,5,204],
    ["普照教学楼 · 内院",764,54,504,741,21,372],
    ["泽钏楼 · 湖岸",1041,57,513,1158,4,459],
    ["石坊与山坡步道",1196,78,453,1331,21,472]
]

func _ready():
    OVERLOOKS.append_array(SCENIC_STOPS)
    Input.joy_connection_changed.connect(func(_id,connected):
        if not connected:reset_pad())
    DisplayServer.window_set_min_size(Vector2i(960,540))
    amap_payload=JSON.parse_string(FileAccess.get_file_as_string("res://assets/amap_markers.json"))
    amap_markers=amap_payload.markers
    var n=amap_payload.north
    north=Vector2(n[0],n[1]).normalized()
    for m in amap_markers:
        PLACES.append([m.name,m.arrive[0],m.arrive[1],m.look[0],m.look[1],0])
    add_child(camera)
    camera.near=.075
    camera.far=4800
    camera.fov=60
    camera.current=true
    camera.position=Vector3(1811,24,980)
    camera.look_at(Vector3(1591,13,577))
    var layer:=CanvasLayer.new()
    add_child(layer)
    layer.add_child(ui)
    ui.app=self
    add_child(land)
    await get_tree().process_frame
    await RenderingServer.frame_post_draw
    await land.setup()
    progress=.9
    add_child(people)
    people.setup(land)
    add_child(ride)
    ride.setup(land)
    ride.visible=false
    add_child(ambient)
    ambient.stream=preload("res://assets/breeze.wav")
    ambient.stream.loop_mode=AudioStreamWAV.LOOP_FORWARD
    ambient.stream.loop_end=roundi(ambient.stream.get_length()*ambient.stream.mix_rate)
    ambient.volume_db=-12
    ambient.play()
    add_child(step_sound)
    step_sound.stream=preload("res://assets/step.wav")
    step_sound.volume_db=-14
    land.set_time(1)
    add_child(weather)
    weather.setup(land)
    add_child(halls)
    halls.setup(self)
    ride.visible=true
    ride.bike.visible=true
    ride.bike.position=Vector3(1701.52,16.32,684.6)
    ride.bike.rotation.y=-1.18
    ride.hero.position=Vector3(1700.4,16.32,685.68)
    ride.hero.rotation.y=-.46
    land.surface.set_shader_parameter("wetness",.89)
    progress=1
    await get_tree().process_frame
    ready_game=true
    ui.set_panel("menu")
    add_child(graphics)
    graphics.setup(self)
    print("READY ",RenderingServer.get_video_adapter_name()," / ",DisplayServer.window_get_size())

func choose(i: int):
    if ui.panel=="graphics":
        graphics.adjust(i,1)
    elif ui.panel=="phone":
        phone_action(PHONE_KEYS[i])
    elif ui.panel=="map":
        move_to(i)
    elif ui.panel=="menu":
        match i:
            0:
                if started:
                    ui.set_panel("")
                else:move_to(0)
            1:
                ui.back_panel="menu"
                ui.set_panel("map")
            2:ui.set_panel("help")
            3:
                ui.graphics_back="menu"
                ui.set_panel("graphics")
            4:get_tree().quit()

func mark_destination():
    goal=-1 if goal==ui.selected else ui.selected
    ui.set_panel("")
    ui.toast("取消标记" if goal<0 else "已标记  "+PLACES[goal][0])

func phone_action(code):
    ui.set_panel("")
    if code==KEY_ESCAPE:return
    var action:=InputEventKey.new()
    action.keycode=code
    action.pressed=true
    _input(action)

func move_to(i: int):
    free_lens()
    var p=PLACES[i]
    last_place=i
    if not started:
        land.set_time(0)
        weather.refresh()
    momentum=Vector3.ZERO
    orbit_time=0.
    cam_lag=Vector3.ZERO
    camera_arm=4.1+camera_zoom
    focus_amount=0.
    impact=0.
    pending_jump=0.
    stride=0.
    bank=0.
    energy=1.
    exhausted=false
    started=true
    ride.reset()
    flying=p[5]>0
    ride.visible=not flying
    yaw=atan2(p[1]-p[3],p[2]-p[4])
    pitch=-.035 if i>=TOURS else -.125
    if flying:
        flight=Vector3(p[1],p[5],p[2])
        pitch=atan2(11.-p[5],Vector2(p[3]-p[1],p[4]-p[2]).length())
    else:
        feet=Vector3(p[1],land.ground(p[1],p[2]),p[2])
        view_height=feet.y
    height=0
    lift=0
    speed=0
    facing=yaw
    ride.previous_heading=facing
    ui.clean=false
    ui.set_panel("")
    ui.toast(p[0])
    print("ARRIVE ",i," ",flight if flying else feet)

func place_name():
    var pos=flight if flying else feet
    var closest="仰恩大学"
    var dist=105.0
    for i in PLACES.size():
        var p=PLACES[i]
        if p[5]>0 and not flying:continue
        var d=Vector2(pos.x-p[1],pos.z-p[2]).length()
        if d<dist:
            closest=p[0].trim_suffix(" · 航拍")
            dist=d
    return closest

func mode_name():
    if flying:return "自由航拍"
    if ride.on_bike:return ("小车" if ride.vehicle.sedan else "叮叮车") if ride.drive.shuttle else "骑行"
    return "第一人称" if first else "第三人称"

func free_lens():
    if camera.projection==Camera3D.PROJECTION_FRUSTUM:
        var center=camera.basis*Vector3(0,camera.frustum_offset.y,-camera.near)
        yaw=atan2(-center.x,-center.z)
        pitch=atan2(center.y,Vector2(center.x,center.z).length())
        camera.set_perspective(64.,camera.near,camera.far)

func toggle_flight():
    free_lens()
    if not flying:
        ride.reset()
        ride.visible=false
        flight=camera.position+Vector3.UP*4
        flying=true
    else:
        var h=land.ground(flight.x,flight.z)
        if not is_finite(h):
            ui.toast("下方没有可步行地面，请移至道路或按 M 选择地点")
            return
        feet=Vector3(flight.x,h,flight.z)
        view_height=h
        facing=yaw
        ride.visible=true
        flying=false
        pitch=-.13
    speed=0
    height=0
    lift=0
    momentum=Vector3.ZERO
    cam_lag=Vector3.ZERO
    pending_jump=0.
    orbit_time=0.

func photo():
    photo_busy=true
    ui.visible=false
    await RenderingServer.frame_post_draw
    var folder=OS.get_system_dir(OS.SYSTEM_DIR_PICTURES).path_join("YEU Lakeside")
    DirAccess.make_dir_recursive_absolute(folder)
    var filename=Time.get_datetime_string_from_system().replace(":","-")+"-"+str(Time.get_ticks_msec()%1000)+".png"
    var err=get_viewport().get_texture().get_image().save_png(folder.path_join(filename))
    ui.visible=true
    ui.toast("已保存至图片文件夹  /  YEU Lakeside" if err==OK else "照片保存失败")
    photo_busy=false

func _input(e):
    if not ready_game:return
    if e is InputEventJoypadMotion:
        var raw=e.axis_value
        var value=signf(raw)*clampf((absf(raw)-.16)/.84,0.,1.)
        match e.axis:
            JOY_AXIS_LEFT_X:pad_move.x=value
            JOY_AXIS_LEFT_Y:pad_move.y=value
            JOY_AXIS_RIGHT_X:stick_look.x=value
            JOY_AXIS_RIGHT_Y:stick_look.y=value
            JOY_AXIS_TRIGGER_LEFT:triggers.x=maxf(value,0.)
            JOY_AXIS_TRIGGER_RIGHT:triggers.y=maxf(value,0.)
        if absf(value)>.18:pad_active=true
        return
    if e is InputEventJoypadButton:
        pad_active=true
        pad_buttons[e.button_index]=e.pressed
        if not e.pressed:return
        var bindings={JOY_BUTTON_START:KEY_ESCAPE,JOY_BUTTON_BACK:KEY_M,JOY_BUTTON_DPAD_LEFT:KEY_LEFT,JOY_BUTTON_DPAD_RIGHT:KEY_RIGHT,JOY_BUTTON_DPAD_UP:KEY_UP,JOY_BUTTON_DPAD_DOWN:KEY_DOWN,JOY_BUTTON_A:KEY_ENTER,JOY_BUTTON_B:KEY_ESCAPE,JOY_BUTTON_Y:KEY_E,JOY_BUTTON_X:KEY_SPACE,JOY_BUTTON_RIGHT_STICK:KEY_V,JOY_BUTTON_LEFT_STICK:KEY_G}
        if ui.panel=="":
            bindings[JOY_BUTTON_DPAD_UP]=KEY_N
            bindings[JOY_BUTTON_DPAD_DOWN]=KEY_M
            bindings[JOY_BUTTON_DPAD_RIGHT]=KEY_K
            bindings[JOY_BUTTON_B]=KEY_Q
            bindings[JOY_BUTTON_LEFT_SHOULDER]=KEY_J
            bindings[JOY_BUTTON_RIGHT_SHOULDER]=KEY_Z
            if ride.phase=="caught":bindings[JOY_BUTTON_A]=KEY_SPACE
        if not bindings.has(e.button_index):return
        var input=InputEventKey.new()
        input.keycode=bindings[e.button_index]
        input.pressed=true
        e=input
    elif e is InputEventKey or e is InputEventMouseButton:pad_active=false
    if ui.panel=="room":
        halls.handle(e)
        return
    if e is InputEventMouseMotion:
        if ui.panel!="":
            ui.pointer(e.position,false)
        elif ride.phase!="caught":
            free_lens()
            orbit_time=1.25
            yaw-=e.relative.x*.0025
            pitch=clampf(pitch-e.relative.y*.0022,-1.5 if flying else -.89,1.4 if flying else .63)
    if e is InputEventMouseButton and e.pressed and ui.panel=="" and not flying:
        if e.button_index in [MOUSE_BUTTON_WHEEL_UP,MOUSE_BUTTON_WHEEL_DOWN]:
            camera_zoom=clampf(camera_zoom+(.48 if e.button_index==MOUSE_BUTTON_WHEEL_DOWN else -.48),-1.38,2.4)
        if e.button_index==MOUSE_BUTTON_MIDDLE:shoulder=-shoulder
    if e is InputEventMouseButton and e.pressed and ui.panel!="":
        if e.button_index==MOUSE_BUTTON_LEFT:ui.pointer(e.position,true)
        elif ui.panel=="map" and e.button_index in [MOUSE_BUTTON_WHEEL_UP,MOUSE_BUTTON_WHEEL_DOWN]:
            ui.scroll_map(1 if e.button_index==MOUSE_BUTTON_WHEEL_DOWN else -1,e.position)
    if not e is InputEventKey or not e.pressed or e.echo:return
    var code=e.keycode
    if code==KEY_F2 and ui.panel in ["","menu","graphics"]:
        if ui.panel=="graphics":ui.set_panel(ui.graphics_back)
        else:
            ui.graphics_back=ui.panel
            ui.set_panel("graphics")
        return
    if code==KEY_F3:
        graphics.adjust(2,1)
        return
    if code==KEY_F11:
        DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED if DisplayServer.window_get_mode()==DisplayServer.WINDOW_MODE_FULLSCREEN else DisplayServer.WINDOW_MODE_FULLSCREEN)
        return
    if ui.panel!="":
        if ui.panel=="graphics":
            if code==KEY_ESCAPE:ui.set_panel(ui.graphics_back)
            elif code in [KEY_UP,KEY_DOWN,KEY_W,KEY_S]:
                ui.selected=posmod(ui.selected+(-1 if code in [KEY_UP,KEY_W] else 1),graphics.OPTIONS.size())
            elif code in [KEY_LEFT,KEY_RIGHT,KEY_A,KEY_D] and ui.selected<3:
                graphics.adjust(ui.selected,-1 if code in [KEY_LEFT,KEY_A] else 1)
            elif code in [KEY_ENTER,KEY_KP_ENTER,KEY_SPACE]:graphics.adjust(ui.selected,1)
            return
        if ui.panel=="phone" and (code==KEY_N or code in PHONE_KEYS):
            phone_action(KEY_ESCAPE if code==KEY_N else code)
            return
        if ui.panel=="map":
            if code==KEY_G and started:
                mark_destination()
                return
            if code in [KEY_LEFT,KEY_RIGHT,KEY_TAB]:
                ui.map_group(ui.group+(-1 if code==KEY_LEFT else 1))
                return
            if code in [KEY_UP,KEY_DOWN,KEY_W,KEY_S,KEY_PAGEUP,KEY_PAGEDOWN]:
                ui.scroll_map(-9 if code==KEY_PAGEUP else 9 if code==KEY_PAGEDOWN else 1 if code in [KEY_DOWN,KEY_S] else -1)
                return
            if code in [KEY_EQUAL,KEY_MINUS,KEY_KP_ADD,KEY_KP_SUBTRACT]:
                ui.zoom_map(-1 if code in [KEY_MINUS,KEY_KP_SUBTRACT] else 1)
                return
        if code==KEY_ESCAPE or (code==KEY_M and ui.panel=="map"):
            if ui.panel=="menu" and started:ui.set_panel("")
            elif ui.panel=="help":ui.set_panel("menu")
            elif ui.panel=="map":ui.set_panel(ui.back_panel)
            elif ui.panel=="phone":ui.set_panel("")
        elif code in [KEY_UP,KEY_DOWN,KEY_W,KEY_S]:
            var count=PHONE_KEYS.size() if ui.panel=="phone" else 5
            ui.selected=posmod(ui.selected+(1 if code in [KEY_DOWN,KEY_S] else -1),count)
            ui.queue_redraw()
        elif code in [KEY_ENTER,KEY_KP_ENTER,KEY_SPACE]:
            if ui.panel=="help":ui.set_panel("menu")
            else:choose(ui.selected)
        return
    match code:
        KEY_ESCAPE:ui.set_panel("menu")
        KEY_M,KEY_TAB:
            ui.back_panel=""
            ui.set_panel("map")
        KEY_H:ui.clean=not ui.clean
        KEY_T:
            land.set_time((land.hour+1)%3)
            weather.refresh()
            ui.toast(land.TIME_NAMES[land.hour])
        KEY_Y:
            weather.next()
            ui.toast(weather.label())
        KEY_N:ui.set_panel("phone")
        KEY_O:
            if ride.passenger:
                ui.toast(ride.passenger_status())
            elif ride.phase=="foot":
                ride.board_bus(self)
            else:
                ui.toast("请先下车")
        KEY_P:
            if ride.on_bike or ride.transfer!=0 or ride.phase=="caught":
                ui.toast("请先下车或结束追逐")
                return
            if not flying:toggle_flight()
            free_lens()
            fly_index=posmod(fly_index+(-1 if e.shift_pressed else 1),OVERLOOKS.size())
            var view=OVERLOOKS[fly_index]
            flight=Vector3(view[1],view[2],view[3])
            var look=Vector3(view[4],view[5],view[6])-flight
            yaw=atan2(-look.x,-look.z)
            pitch=atan2(look.y,Vector2(look.x,look.z).length())
            if view.size()==10:
                var span=2.*camera.near*tan(deg_to_rad(view[7]*.5))
                camera.set_frustum(span,Vector2(0,view[8]*span),camera.near,camera.far)
            ui.toast(view[0]+"    P 下一站    Shift + P 上一站")
        KEY_K:
            if ride.on_bike or ride.phase!="foot" or ride.transfer!=0:
                ui.toast("请先下车")
                return
            ride.car_index=(ride.car_index+1)%ride.cars.size()
            var car=ride.cars[ride.car_index]
            var spot=car.position+car.basis*Vector3(-1.34,0,-2.71)
            spot.y=land.ground(spot.x,spot.z,car.position.y)
            if not is_finite(spot.y) or absf(spot.y-car.position.y)>.35:
                spot=ride.exit_point(self,car.position,car.rotation.y,car)
            if spot==null:
                ui.toast("车旁没有落脚点，按 K 查看下一辆")
                return
            move_to(last_place)
            flying=false
            ride.visible=true
            first=false
            feet=spot
            view_height=feet.y
            yaw=atan2(spot.x-car.position.x,spot.z-car.position.z)
            facing=yaw
            ride.previous_heading=facing
            pitch=-.235
            camera_arm=4.2
            ui.toast(car.title+"     E 上车     K 下一辆")
        KEY_I:
            free_lens()
            if ride.phase=="foot":halls.enter()
            else:ui.toast("请先下车或结束追逐")
        KEY_V:
            first=not first
            pitch=-.025 if first else -.125
        KEY_Z:shoulder=-shoulder
        KEY_L:
            ride.drive.lights=not ride.drive.lights
            ui.toast("夜间自动车灯" if ride.drive.lights else "车灯关闭")
        KEY_G:
            if flying or ride.transfer!=0 or ride.phase=="caught":return
            if ride.on_bike:ride.drive.horn.play()
            elif height==0.:
                ride.greet=1.36
                people.greet(feet)
        KEY_E,KEY_J:
            if flying or height>.02 or ride.transfer!=0:return
            momentum=Vector3.ZERO
            pending_jump=0.
            if ride.phase=="caught":ride.reset()
            elif ride.on_bike:
                if ride.passenger:ride.dismount(self)
                elif absf(speed)>.35:ride.drive.stopping=true
                else:ride.dismount(self)
            else:
                speed=0.
                ride.mount_at(self,code==KEY_J)
        KEY_SPACE:
            if ride.phase=="caught":ride.reset()
            elif not flying and not ride.on_bike:pending_jump=.15
        KEY_C:
            if not photo_busy:photo()
        KEY_F:toggle_flight()
        KEY_R:move_to(last_place)
        KEY_B:
            AudioServer.set_bus_mute(0,not AudioServer.is_bus_mute(0))
            ui.toast("声音已关闭" if AudioServer.is_bus_mute(0) else "声音已开启")

func key(code):
    return 1.0 if Input.is_physical_key_pressed(code) else 0.0

func _process(delta):
    if not ready_game:
        progress=clampf(.08+land.get_child_count()/550.,.03,.9)
        return
    var dt=minf(.066,delta)
    graphics.sample()
    if flying or ui.panel=="room" or ui.panel=="survey" or first or not started:
        RenderingServer.global_shader_parameter_set("follow_target",Vector4.ZERO)
    if ui.panel=="room":
        halls.tick(dt)
        return
    land.stream_ground(camera.position)
    people.tick(dt,camera.position,weather.state in [2,3])
    weather.tick(dt,camera.position)
    if ui.panel!="":
        if ui.panel=="menu" and not started:
            angle+=dt*.23
            camera.fov=46.+sin(angle*.58)*1.5
            camera.position=Vector3(1699.3+sin(angle)*.85,17.26+sin(angle*.61)*.14,688.94+cos(angle)*.3)
            camera.look_at(Vector3(1699.27+sin(angle)*.1,17.18,685.55))
        return
    if goal>=0 and ui.goal_delta().length()<7.:
        if not visited.has(goal):visited.append(goal)
        ui.toast("抵达  "+PLACES[goal][0]+"     "+str(visited.size())+" / "+str(PLACES.size()))
        goal=-1
    var forward: float=clampf(key(KEY_W)-key(KEY_S)+(triggers.y-triggers.x if ride.on_bike else -pad_move.y),-1.,1.)
    var sideways: float=clampf(key(KEY_D)-key(KEY_A)+pad_move.x,-1.,1.)
    var fast=key(KEY_SHIFT)>.0 or pad_buttons.get(JOY_BUTTON_A,false)
    var look=key(KEY_LEFT)-key(KEY_RIGHT)-stick_look.x*1.46
    orbit_time=maxf(0.,orbit_time-dt)
    if absf(look)+absf(stick_look.y)>.001:
        free_lens()
        yaw+=look*dt*1.96
        pitch=clampf(pitch-stick_look.y*dt*1.74,-1.5 if flying else -.89,1.4 if flying else .63)
        orbit_time=1.25
    if ride.transfer!=0:
        ride.board_pose(self,dt)
        update_camera(dt)
        return
    if flying:
        if absf(sideways)+absf(forward)+key(KEY_SPACE)+key(KEY_CTRL)>.001:free_lens()
        if camera.projection==Camera3D.PROJECTION_PERSPECTIVE:camera.fov=64
        camera.rotation=Vector3(pitch,yaw,0)
        if camera.projection==Camera3D.PROJECTION_FRUSTUM:
            camera.rotate_object_local(Vector3.BACK,deg_to_rad(OVERLOOKS[fly_index][9]))
        var dir=camera.basis*Vector3(sideways,0,-forward)+Vector3.UP*(key(KEY_SPACE)-key(KEY_CTRL))
        flight+=dir.limit_length()*(67.0 if fast else 18.0)*dt
        flight.y=clampf(flight.y,-.9,910.)
        camera.position=flight
        return
    if ride.passenger:
        var old_bus:=feet
        ride.passenger_tick(self,dt)
        var bus_travelled:=feet.distance_to(old_bus)
        ride.head_turn=clampf(wrapf(yaw-facing,-PI,PI),-.75,.75)*.74 if orbit_time>0 else 0.
        ride.tick(dt,feet,facing,bus_travelled,0.,first,0.,0.)
        update_camera(dt)
        return
    var old:=feet
    var motion:=Vector3.ZERO
    var steer:=0.
    if ride.phase=="caught":
        speed=0.
    elif ride.on_bike:
        motion=ride.drive.tick(self,dt,forward,-sideways,fast,key(KEY_SPACE)>0 or pad_buttons.get(JOY_BUTTON_X,false))
        steer=ride.drive.steer
        if ride.drive.stopping and absf(speed)<.1:
            ride.dismount(self)
            if ride.transfer!=0:return
        if orbit_time<=0 and absf(speed)>.5:
            yaw=lerp_angle(yaw,facing,1.-exp(-dt*(5.85 if not first else 16.)))
            pitch=lerpf(pitch,-.135,1.-exp(-dt*1.85))
    else:
        var dir=Vector3(sideways,0,-forward).limit_length(1.).rotated(Vector3.UP,yaw)
        var slow=key(KEY_ALT)>0 or focus_amount>.42
        var sprint=fast and not slow and not exhausted and dir.length_squared()>.01
        if pending_jump>0. and height==0.:
            lift=4.27
            pending_jump=0.
            ride.greet=0.
        pending_jump=maxf(0.,pending_jump-dt)
        energy=clampf(energy+dt*(-.075 if sprint else .125),0.,1.)
        if energy<=0.:exhausted=true
        elif energy>.23:exhausted=false
        var reversal=momentum.dot(dir)<-.5
        var force=5. if height>0. else 24. if reversal or dir.is_zero_approx() else 14.3
        momentum=momentum.move_toward(dir*(6.45 if sprint else 1.36 if slow else 2.7),dt*force)
        speed=momentum.length()
        if speed>.1:
            var direction=atan2(-momentum.x,-momentum.z)
            facing=rotate_toward(facing,direction,dt*(6.2 if height>0. else 11.8 if reversal else 9.85))
        motion=momentum*dt
    var steps=maxi(1,ceili(motion.length()/.135))
    for i in steps:
        var step=motion/steps
        if step.length_squared()<.0000001:break
        if not advance(step):
            if not advance(Vector3(step.x,0,0)) and not advance(Vector3(0,0,step.z)):
                impact=maxf(impact,minf(absf(speed)*.011,.105))
                momentum=Vector3.ZERO
                speed=0.
                break
    var travelled=feet.distance_to(old)
    if not ride.on_bike and height<=0. and travelled>0:
        stride+=travelled/lerpf(.63,1.24,smoothstep(1.2,6.,speed))
        if stride>=1.:
            step_sound.pitch_scale=randf_range(.9,1.08)
            step_sound.volume_db=-17.+minf(speed,6.)
            step_sound.play()
            stride-=1.
    var previous_height=height
    lift-=dt*10.5
    height=maxf(0.,height+lift*dt)
    if height==0.:
        if previous_height>0:
            impact=.095
            step_sound.volume_db=-8.
            step_sound.pitch_scale=.73
            step_sound.play()
        lift=0.
    view_height=lerpf(view_height,feet.y,1.-exp(-dt*16))
    ride.head_turn=clampf(wrapf(yaw-facing,-PI,PI),-.75,.75)*.74 if orbit_time>0 else steer*.21
    land.open_gates(feet,ride.on_bike,dt)
    ride.tick(dt,feet+Vector3.UP*height,facing,travelled,steer,first,height,lift)
    var slope:=0.0
    if ride.on_bike:
        var half_length=ride.vehicle.axle if ride.drive.shuttle else .5835
        var axle=Vector3.FORWARD.rotated(Vector3.UP,facing)*half_length
        var front=land.ground(feet.x+axle.x,feet.z+axle.z,feet.y)
        var rear=land.ground(feet.x-axle.x,feet.z-axle.z,feet.y)
        if is_finite(front) and is_finite(rear):
            slope=clampf(atan2(front-rear,half_length*2.),-.45,.45)
    ride.bike.rotation.x=lerpf(ride.bike.rotation.x,slope,1.-exp(-dt*19.))
    if ride.on_bike:ride.hero.rotation.x=-ride.bike.rotation.x
    update_camera(dt)

func advance(step: Vector3):
    if step.length_squared()<.0000001:return false
    var p=feet+step
    # 两组闸机共用底座局部坐标，桥下街道单独通行。
    var bridge=p.y>5.8 and p.y<7.5 and absf(p.x-1584.)<6. and absf(p.z-712.)<6.
    var lake=p.y<2. and absf(p.x-1784.)<9. and absf(p.z-755.)<9.
    if bridge or lake:
        var gate=Vector2(p.x-1584.,712.-p.z).rotated(deg_to_rad(-55.)) if bridge else Vector2(p.x-1828.457725,557.974198-p.z).rotated(deg_to_rad(-126.280257))+Vector2(132.39,-150.94)
        var radius=.56
        if lake:
            if gate.x>2.14-radius and gate.x<6.14+radius and gate.y>.46-radius and gate.y<4.66+radius:return false
            if gate.x> -1.69-radius and gate.x<1.37+radius and minf(absf(gate.y+.69),absf(gate.y-4.91))<radius+.04:return false
        var end_y=4.234 if lake else 3.228
        var start_y=-.57 if lake else -.27
        if gate.x> -2.23-radius and gate.x< -.57+radius and gate.y>start_y-radius and gate.y<end_y+radius:
            var centers=[.309,1.836,3.363] if lake else [.609,2.356]
            if ride.on_bike or not centers.any(func(y):return absf(gate.y-y)<=.64-radius):return false
        if absf(gate.y-end_y)<radius+.042 and gate.x> -.69-radius and gate.x<1.963+radius:return false
        if bridge and gate.x>.746-radius and gate.x<1.077+radius and gate.y>.041-radius and gate.y<.535+radius:return false
    var g=land.ground(p.x,p.z,feet.y)
    if not is_finite(g) or absf(g-feet.y)>.48:return false
    if ride.on_bike and ride.drive.shuttle:
        for side in [-.8,.8]:
            var wheel=p+Vector3(side,0,-ride.vehicle.axle*signf(speed)).rotated(Vector3.UP,facing)
            var ahead=land.ground(wheel.x,wheel.z,g)
            if not is_finite(ahead) or absf(ahead-g)>.55:return false
    feet=Vector3(p.x,g,p.z)
    return true

func update_camera(dt:=.01667):
    if not first:
        var wide=ride.drive.shuttle and ride.on_bike
        RenderingServer.global_shader_parameter_set("follow_target",Vector4(feet.x,feet.y+height+(.98 if wide else .9),feet.z,1.54 if wide else 1.04))
    var focus=Input.is_mouse_button_pressed(MOUSE_BUTTON_RIGHT) or (not ride.on_bike and triggers.x>.36)
    focus_amount=lerpf(focus_amount,1. if focus else 0.,1.-exp(-dt*11.))
    var velocity=absf(speed)
    var zoom=ride.seated
    var cart=zoom if ride.drive.shuttle else 0.
    var target=60.+zoom*3.+smoothstep(2.65,6.3,velocity)*4.6+smoothstep(7.,14.,velocity)*6.4
    camera.fov=lerpf(camera.fov,target-focus_amount*13.5,1.-exp(-dt*6.))
    if ride.phase=="caught":
        var aim=(feet+ride.guard.position)*.5+Vector3.UP*.85
        var side=ride.ray.rotated(Vector3.UP,PI*.5+.18*sin(ride.elapsed*.86))
        camera.position=aim+side*2.18+Vector3.UP*.38
        camera.look_at(aim)
        return
    var base=Vector3(feet.x,view_height+height,feet.z)
    var rear=PI if Input.is_physical_key_pressed(KEY_Q) or pad_buttons.get(JOY_BUTTON_B,false) else 0.
    var turn=ride.drive.steer*smoothstep(1.,9.,velocity)
    bank=lerpf(bank,turn*.024,1.-exp(-dt*5.8))
    impact=move_toward(impact,0.,dt*.62)
    camera.rotation=Vector3(pitch-impact*.18,yaw+rear,bank)
    var bob=sin(ride.walk_phase*2.)*.022*minf(1.,velocity)*(1.-zoom) if height==0. else 0.
    if first:
        camera.position=base+Vector3.UP*(1.48+zoom*.24+bob-impact)
        if cart>0:
            var seat=ride.vehicle.passenger_seat if ride.passenger else ride.vehicle.seat
            camera.position+=ride.bike.basis*(seat+Vector3(0,-.36 if ride.vehicle.sedan else -.1,-.095))*cart
    else:
        var blend=1.-exp(-dt*6.8)
        var drift=Vector3.FORWARD.rotated(Vector3.UP,facing)*speed if ride.on_bike else momentum
        cam_lag=cam_lag.lerp(drift*.054,blend)
        framing=lerpf(framing,shoulder*lerpf(.33,.58,focus_amount)*(1.-zoom*.85),blend)
        var aim=base+Vector3.UP*(1.20+zoom*.17+cart*.31+bob*.34-impact-height*.24)
        var offset=camera.basis.x*framing-cam_lag
        var dist=lerpf(3.65+zoom*1.12+camera_zoom+velocity*.033,2.01+zoom*1.46,focus_amount)+cart*2.08
        var reach=dist
        for i in range(1,17):
            var trial=aim+(camera.basis.z*dist+offset)*float(i)/16.
            var floor_h=land.ground(trial.x,trial.z,feet.y)
            if not is_finite(floor_h) or floor_h+.28>trial.y:
                reach=maxf(.68,dist*float(i-1)/16.)
                break
        camera_arm=minf(reach,lerpf(camera_arm,reach,1.-exp(-dt*6.6)))
        camera.position=aim+(camera.basis.z*dist+offset)*(camera_arm/dist)
        if camera_arm<1.08:
            ride.hero.visible=false
            camera.position=base+Vector3.UP*1.57

func _notification(what):
    if what==NOTIFICATION_APPLICATION_FOCUS_OUT and ready_game:
        reset_pad()
        if ui.panel=="":ui.set_panel("menu")

func reset_pad():
    pad_move=Vector2.ZERO
    stick_look=Vector2.ZERO
    triggers=Vector2.ZERO
    pad_buttons.clear()

