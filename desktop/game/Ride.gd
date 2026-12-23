extends Node3D

const FROG=preload("res://assets/Rider.glb")
const CUES=[[1.32,0.0],[1.678,.44],[2.05,.77],[3.85,3.05],[5.58,5.44],[7.9,7.75],[9.26,9.04],[11.52,10.47],[11.77,10.94],[11.96,11.45],[12.56,12.21],[14.0,13.14],[14.42,14.0]]
var hero: Node3D
var guard: Node3D
var bike := Node3D.new()
var laugh := AudioStreamPlayer.new()
var on_bike := false
var phase := "foot"
var distance := 0.0
var chase_pos := 0.0
var gap := 0.0
var elapsed := 0.0
var walk_phase := 0.0
var previous_heading := 0.0
var landing:=0.0
var was_airborne:=false
var steering:=0.0
var ray := Vector3.FORWARD
var track: Array[Vector4]=[]
var cursor := 0
var drive=preload("res://Drive.gd").new()
var shuttle=preload("res://Vehicle.gd").new()
var vehicle=shuttle
var cars:Array[Node3D]=[]
var car_index:=-1
var posture=preload("res://Posture.gd").new()
var skeleton:Skeleton3D
var poses: Array=[]
var transfer:=0
var seated:=0.
var outside:=Vector3.ZERO
var parked:=false
var greet:=0.
var gait_speed:=0.
var head_turn:=0.
var last_pace:=0.
var wheel_phase:=0.
var passenger:=false
var route:Array[Vector3]=[]
var route_stops:Array=[]
var route_cursor:=0.0
var route_direction:=1
var route_pause:=0.0
var route_station:=0
var route_speed:=6.4

func setup(land):
    hero=FROG.instantiate()
    guard=FROG.instantiate()
    add_child(hero)
    add_child(guard)
    add_child(bike)
    add_child(laugh)
    laugh.stream=preload("res://assets/laugh.wav")
    laugh.volume_db=-5.5
    for clip in ["idle","run","walk"]:
        hero.get_node("AnimationPlayer").get_animation(clip).loop_mode=Animation.LOOP_LINEAR
    var head := BoneAttachment3D.new()
    var rig = guard.find_children("*","Skeleton3D")[0]
    rig.add_child(head)
    head.bone_name="head"
    var cap := Node3D.new()
    head.add_child(cap)
    cap.transform=rig.get_bone_global_rest(rig.find_bone("head")).affine_inverse()
    for piece in [[.223,.199,.119,1.625,0.0,"183148",.93],[.204,.204,.026,1.578,0.0,"f5b94e",.97],[.179,.183,.024,1.55,.191,"142938",.69],[.052,.048,.021,1.637,.216,"f9c65d",1.0]]:
        var part := MeshInstance3D.new()
        var shape := CylinderMesh.new()
        shape.top_radius=piece[0]
        shape.bottom_radius=piece[1]
        shape.height=piece[2]
        part.mesh=shape
        part.position=Vector3(0,piece[3],piece[4])
        part.scale.z=piece[6]
        if piece[4]>.2:part.rotation.x=PI*.5
        var mat := StandardMaterial3D.new()
        mat.albedo_color=Color(piece[5])
        mat.roughness=.44
        part.material_override=mat
        cap.add_child(part)
    var bmat=land.surface.duplicate()
    bmat.set_shader_parameter("is_bike",true)
    var f=FileAccess.open("res://assets/bike.bin",FileAccess.READ)
    for i in 4:
        var pos=f.get_buffer(12).to_vector3_array()[0]
        var part=land.read_part(f,bmat)
        part.position=pos
        bike.add_child(part)
    guard.visible=false
    bike.visible=false
    drive.setup(bike)
    bike.add_child(shuttle)
    shuttle.original(get_parent().ui.SANS)
    var bus_route=JSON.parse_string(FileAccess.get_file_as_string("res://assets/bus_route.json"))
    route_speed=float(bus_route.speed_mps)
    route_stops=bus_route.stops
    for point in bus_route.points:
        route.append(Vector3(point[0],point[1],point[2]))
    for stop in route_stops:
        add_station_sign(land,stop)
    var bays=JSON.parse_string(FileAccess.get_file_as_string("res://assets/bays.json"))
    # 长春楼下坪和新区和昌楼靠通道一侧预留的四个车位。
    for slot in [[1757.14,521.65,.6332,"ac3432"],[1756.68,502.10,-2.5084,"a8beca"],[483.965,300.149,.9076,"227976"],[499.036,280.859,.9076,"ece8dc"]]:
        var car=preload("res://Sedan.gd").new()
        land.add_child(car)
        car.setup(get_parent().ui.SANS,slot[3],cars.size())
        car.position=Vector3(slot[0],land.ground(slot[0],slot[1]),slot[1])
        car.rotation.y=slot[2]
        var group=bays.filter(func(row):return int(row[4])==cars.size())
        if not group.is_empty():car.scenery(land,group)
        cars.append(car)
    skeleton=hero.find_children("*","Skeleton3D")[0]
    var player=hero.get_node("AnimationPlayer")
    for name in ["idle","ride"]:
        player.play(name)
        player.advance(0.)
        player.seek(.5,true)
        var sample=[]
        for i in skeleton.get_bone_count():
            sample.append([skeleton.get_bone_pose_position(i),skeleton.get_bone_pose_rotation(i)])
        poses.append(sample)
    skeleton.add_child(posture)
    animate(hero,"idle")

func add_station_sign(land,stop):
    var base=Vector3(stop.position[0],stop.position[1],stop.position[2])
    var pole=MeshInstance3D.new()
    var post=CylinderMesh.new()
    post.top_radius=.026
    post.bottom_radius=.034
    post.height=2.35
    pole.mesh=post
    pole.position=base+Vector3(0,1.18,0)
    var metal=StandardMaterial3D.new()
    metal.albedo_color=Color("cad8cf")
    metal.metallic=.52
    metal.roughness=.31
    pole.material_override=metal
    land.add_child(pole)
    var plate=MeshInstance3D.new()
    var board=BoxMesh.new()
    board.size=Vector3(.72,.38,.045)
    plate.mesh=board
    plate.position=base+Vector3(0,2.18,0)
    var paint=StandardMaterial3D.new()
    paint.albedo_color=Color("0b6662")
    paint.emission_enabled=true
    paint.emission=Color("063c39")
    paint.emission_energy_multiplier=.55
    plate.material_override=paint
    land.add_child(plate)
    var label=Label3D.new()
    label.text="叮叮车站\n"+str(stop.name)
    label.font=get_parent().ui.SANS
    label.font_size=44
    label.pixel_size=.0042
    label.modulate=Color("fff1b9")
    label.outline_size=5
    label.outline_modulate=Color("082d31")
    label.position=base+Vector3(0,2.18,-.028)
    label.rotation_degrees.y=180
    land.add_child(label)

func animate(who: Node3D,clip: String,at: float=-1.0):
    var player: AnimationPlayer=who.get_node("AnimationPlayer")
    if player.current_animation!=clip:
        player.play(clip,.18 if at<0 else 0.)
    player.speed_scale=1.0 if at<0 else 0.0
    if at>=0:
        player.seek(at,true)

func reset():
    hero.scale=Vector3.ONE
    if vehicle.sedan:
        vehicle.roll(0.,0.,false)
        vehicle.reparent(get_parent().land)
        vehicle.rotation.z=0.
        vehicle=shuttle
    shuttle.driver.visible=true
    drive.stop()
    parked=false
    transfer=0
    seated=0.
    passenger=false
    route_cursor=0.
    route_direction=1
    route_pause=0.
    route_station=0
    greet=0.
    posture.wave=0.
    posture.tuck=0.
    posture.glance=0.
    posture.tilt=0.
    posture.counter=0.
    gait_speed=0.
    last_pace=0.
    phase="foot"
    on_bike=false
    guard.visible=false
    bike.visible=false
    laugh.stop()
    track.clear()
    distance=0
    chase_pos=0
    elapsed=0
    walk_phase=0
    steering=0
    was_airborne=false
    landing=0.
    hero.rotation.x=0
    hero.rotation.z=0
    previous_heading=0
    cursor=0

func board_bus(app):
    if route.is_empty():
        app.ui.toast("叮叮车线路还在加载")
        return
    if app.flying or app.height>.02 or transfer!=0 or phase=="caught":
        return
    var best:=0
    var best_distance:=INF
    for i in route_stops.size():
        var stop=route_stops[i]
        var point=Vector3(stop.position[0],stop.position[1],stop.position[2])
        var distance=Vector2(point.x,point.z).distance_to(Vector2(app.feet.x,app.feet.z))
        if distance<best_distance:
            best=i
            best_distance=distance
    var stop=route_stops[best]
    var at=clampi(int(stop.at),0,route.size()-1)
    route_direction=-1 if best==route_stops.size()-1 else 1
    route_cursor=at
    route_station=best
    var next=route[clampi(at+route_direction,0,route.size()-1)]
    var point=route[at]
    var direction:=atan2(-(next.x-point.x),-(next.z-point.z))
    if best_distance>18.:
        var approach=point+Vector3(1.72,0,0).rotated(Vector3.UP,direction)
        approach.y=app.land.ground(approach.x,approach.z,point.y)
        if is_finite(approach.y):
            app.feet=approach
            app.view_height=approach.y
    outside=app.feet
    reset()
    route_cursor=at
    route_direction=-1 if best==route_stops.size()-1 else 1
    route_station=best
    bike.position=point
    bike.rotation=Vector3(0,direction,0)
    app.facing=direction
    previous_heading=direction
    vehicle=shuttle
    drive.configure(true,false)
    for i in 4:bike.get_child(i).visible=false
    shuttle.visible=true
    shuttle.driver.visible=true
    passenger=true
    transfer=1
    on_bike=true
    phase="bus"
    parked=false
    bike.visible=true
    app.speed=0.
    app.ui.toast("上车  司机正在驾驶  ·  "+str(stop.name))

func passenger_tick(app,dt:float):
    if not passenger or route.is_empty():return
    if route_pause>0.:
        route_pause=maxf(0.,route_pause-dt)
    else:
        route_cursor+=route_direction*route_speed*dt/.5
        if route_cursor>=route.size()-1:
            route_cursor=route.size()-1
            route_direction=-1
            route_pause=1.8
            route_station=route_stops.size()-1
        elif route_cursor<=0.:
            route_cursor=0.
            route_direction=1
            route_pause=1.8
            route_station=0
        for i in route_stops.size():
            var stop_at=float(route_stops[i].at)
            if absf(route_cursor-stop_at)<.7 and route_station!=i:
                route_station=i
                route_pause=1.15
                break
    var index=clampi(floori(route_cursor),0,route.size()-2)
    var fraction=clampf(route_cursor-index,0.,1.)
    var point=route[index].lerp(route[index+1],fraction)
    var ahead=route[clampi(index+route_direction,0,route.size()-1)]
    var direction:=atan2(-(ahead.x-point.x),-(ahead.z-point.z))
    bike.position=point
    bike.rotation.y=direction
    app.feet=point
    app.view_height=point.y
    app.height=0.
    app.speed=0. if route_pause>0. else route_speed
    app.facing=direction
    if app.orbit_time<=0.:
        app.yaw=lerp_angle(app.yaw,direction,1.-exp(-dt*3.))
    vehicle.roll(0.,route_speed*dt,drive.lamp.visible,false)

func passenger_status():
    if route_stops.is_empty():return "叮叮车"
    var current=route_stops[route_station].name
    var next_index=clampi(route_station+route_direction,0,route_stops.size()-1)
    return "叮叮车  ·  "+str(current)+"  →  "+str(route_stops[next_index].name)

func nearby(p:Vector3):
    var pick=null
    var best=3.22
    for car in cars:
        var distance=car.global_position.distance_to(p)
        if distance<best:
            pick=car
            best=distance
    return pick

func exit_point(app,at:Vector3,direction:float,kind):
    var gaps=[-1.36,1.36,-1.17,1.17] if kind else [-.82,.82,-.57,.57]
    for gap in gaps:
        var spot=at+Vector3(gap,0,kind.seat.z if kind else 0.).rotated(Vector3.UP,direction)
        spot.y=app.land.ground(spot.x,spot.z,at.y)
        if is_finite(spot.y) and absf(spot.y-at.y)<.3:return spot
    return null

func mount_at(app,cart:=false):
    var origin:Vector3=app.feet
    var car=null if cart else nearby(origin)
    var reuse=parked and drive.shuttle==cart and bike.visible and bike.position.distance_to(origin)<(2.55 if cart else 1.55)
    var seat:Vector3=bike.position
    var direction:float=bike.rotation.y if reuse else app.facing
    if car:
        seat=car.position
        direction=car.rotation.y
    elif not reuse:
        var found:=false
        for gap in ([1.37,-1.37] if cart else [.78,-.78,.59,-.59]):
            seat=origin+Vector3(gap,0,-shuttle.seat.z if cart else 0.).rotated(Vector3.UP,direction)
            seat.y=app.land.ground(seat.x,seat.z,origin.y)
            if is_finite(seat.y) and absf(seat.y-origin.y)<.29:
                found=true
                break
        if not found:
            app.ui.toast("请到旁边的平地上车")
            return
    reset()
    if car:
        vehicle=car
        car.reparent(bike,false)
        car.transform=Transform3D.IDENTITY
        cart=true
    drive.configure(cart,vehicle.sedan)
    for i in 4:bike.get_child(i).visible=not cart
    shuttle.visible=cart and not car
    shuttle.driver.visible=not shuttle.visible
    if cart:vehicle.roll(0.,0.,false)
    outside=origin
    transfer=1
    app.facing=direction
    previous_heading=direction
    bike.position=seat
    bike.rotation=Vector3(0,direction,0)
    on_bike=true
    phase="shuttle" if cart else "ride"
    bike.visible=true
    track.append(Vector4(seat.x,seat.y,seat.z,0.))

func dismount(app):
    drive.stopping=false
    var spot=exit_point(app,app.feet,app.facing,vehicle if drive.shuttle else null)
    if spot==null:
        app.ui.toast("两侧空间不足，请向前挪车")
        return
    outside=spot
    transfer=-1
    drive.stop()
    guard.visible=false
    phase="shuttle" if drive.shuttle else "ride"
    app.speed=0.

func board_pose(app,dt:float):
    seated=clampf(seated+transfer*dt/.68,0.,1.)
    var u=smoothstep(0.,1.,seated)
    var step=sin(u*PI)
    var side=signf((outside-bike.position).dot(bike.basis.x))
    var player:AnimationPlayer=hero.get_node("AnimationPlayer")
    player.pause()
    app.feet=outside.lerp(bike.position,smoothstep(.1,.96,seated))
    app.view_height=app.feet.y
    hero.visible=not app.first
    hero.position=app.feet+Vector3.UP*.079*step
    if drive.shuttle:hero.position+=bike.basis*(vehicle.passenger_seat if passenger else vehicle.seat)*u
    if passenger:hero.scale=Vector3.ONE*lerpf(1.,vehicle.passenger_scale,u)
    if vehicle.sedan:
        hero.scale=Vector3.ONE*lerpf(1.,.746,u)
        var door=bike.position+bike.basis*Vector3(side*1.19,0,-.23)
        hero.position=outside.lerp(door,smoothstep(0.,.48,u)).lerp(bike.position+bike.basis*vehicle.seat,smoothstep(.46,1.,u))
    hero.rotation=Vector3(.14*step,app.facing+PI+side*.3*step,side*.115*step)
    bike.rotation.z=0. if drive.shuttle else side*.048*step
    for i in skeleton.get_bone_count():
        var n=skeleton.get_bone_name(i)
        var a=poses[0][i]
        var b=poses[1][i]
        var t=u
        if n.begins_with("arm") or n.begins_with("forearm") or n.begins_with("hand"):t=smoothstep(.02,.67,seated)
        if n.begins_with("thigh") or n.begins_with("shin") or n.begins_with("foot"):
            t=smoothstep(.09,.67,seated) if n.ends_with(".L")== (side>0) else smoothstep(.35,.97,seated)
        skeleton.set_bone_pose_position(i,a[0].lerp(b[0],t))
        skeleton.set_bone_pose_rotation(i,a[1].slerp(b[1],t))
    if seated==1. or seated==0.:
        transfer=0
        if seated==0.:
            var small=vehicle.sedan
            reset()
            parked=not small
            bike.visible=parked
            bike.rotation.z=0. if drive.shuttle else -.042
            player.play("idle")
        else:animate(hero,"ride",.5)

func tick(dt: float,p: Vector3,heading: float,meters: float,steer: float,first_person: bool,height: float,lift: float):
    hero.position=p
    var turn=wrapf(heading-previous_heading,-PI,PI)
    previous_heading=heading
    var pace=meters/maxf(dt,.001)
    if height<=0.:walk_phase+=meters*PI/lerpf(.63,1.24,smoothstep(1.2,6.,pace))
    greet=maxf(0.,greet-dt)
    posture.wave=1.-greet/1.36 if greet>0. else 0.
    posture.tuck=lerpf(posture.tuck,clampf(height*1.65,0.,1.),1.-exp(-dt*15.))
    posture.glance=lerpf(posture.glance,head_turn,1.-exp(-dt*8.))
    posture.counter=lerpf(posture.counter,clampf(turn/maxf(dt,.001)*.045,-.28,.28),1.-exp(-dt*10.))
    posture.nod=sin(walk_phase*2.)*.022*minf(pace,1.) if not on_bike else -.035
    var accel=(pace-last_pace)/maxf(dt,.001)
    last_pace=pace
    var lean=clampf(accel*.008+pace*.014,-.12,.2) if not on_bike else clampf(drive.acceleration*.009,-.13,.08)
    posture.tilt=lerpf(posture.tilt,lean,1.-exp(-dt*8.))
    hero.visible=not first_person or phase=="caught"
    if phase=="caught":
        elapsed+=dt
        var clock := laugh.get_playback_position()+AudioServer.get_time_since_last_mix()-AudioServer.get_output_latency()
        if not laugh.playing and elapsed>.3:
            reset()
            return
        var clip := "stifle"
        var at := (maxf(clock,0.0)+.6)/1.92*(8.0/3)
        if clock>=CUES[0][0]:
            clip="laugh"
            at=14
            for i in range(1,CUES.size()):
                if clock<=CUES[i][0]:
                    var a=CUES[i-1]
                    var b=CUES[i]
                    at=lerpf(a[1],b[1],(clock-a[0])/(b[0]-a[0]))
                    break
        animate(hero,clip,at)
        animate(guard,clip,at)
        return
    hero.rotation.y=heading+PI
    steering=lerpf(steering,steer,1.-exp(-dt*7.8))
    hero.rotation.z=lerpf(hero.rotation.z,clampf(-turn/maxf(dt,.001)*.019-steering*.095,-.18,.18),1.-exp(-dt*9.0))
    if not on_bike:
        if was_airborne and height==0:landing=.21
        was_airborne=height>0
        landing=maxf(0,landing-dt)
        var flex=sin(PI*landing/.21)
        hero.position.y+=(-.062*flex if landing>0 else sin(walk_phase*2.)*.011*minf(1.,pace))
        hero.rotation.x=lerpf(hero.rotation.x,clampf(-lift*.046-.2*flex,-.25,.17),1.-exp(-dt*14.))
        if height>0:
            var length=hero.get_node("AnimationPlayer").get_animation("run").length
            animate(hero,"run",length*clampf(.25-lift*.037,.08,.46))
        else:
            gait_speed=lerpf(gait_speed,pace,1.-exp(-dt*19.))
            var clip="run" if gait_speed>3.43 else "walk" if gait_speed>.15 else "idle"
            animate(hero,clip)
            if clip!="idle":
                var cycle=lerpf(1.26,2.48,smoothstep(1.2,6.,pace))
                hero.get_node("AnimationPlayer").speed_scale=clampf(pace/cycle*(.5 if clip=="run" else 1.),.5,1.7)
        return
    animate(hero,"ride",.5+.47*steering)
    if passenger:hero.scale=Vector3.ONE*vehicle.passenger_scale
    bike.position=p
    bike.rotation.y=heading
    if drive.shuttle:
        bike.rotation.z=lerpf(bike.rotation.z,steering*.031*minf(1.,pace/7.),1.-exp(-dt*6.))
        hero.rotation.z=-bike.rotation.z
        hero.position=p+bike.basis*(vehicle.passenger_seat if passenger else vehicle.seat)
        vehicle.roll(steering,meters*signf(get_parent().speed),drive.lamp.visible,drive.braking)
        distance+=meters
        return
    bike.rotation.z=lerpf(bike.rotation.z,steering*.21*minf(1.,pace/7.),1.-exp(-dt*7.8))
    hero.rotation.z=-bike.rotation.z
    bike.get_child(1).rotation.y=.34*steering
    wheel_phase=wrapf(wheel_phase-meters/.233*signf(get_parent().speed),-PI,PI)
    bike.get_child(2).rotation.x=wheel_phase
    bike.get_child(3).basis=Basis(Vector3.UP,.34*steering)*Basis(Vector3.RIGHT,wheel_phase)
    distance+=meters
    if phase=="won":
        elapsed+=dt
        return
    if distance-track.back().w>.055:
        track.append(Vector4(p.x,p.y,p.z,distance))
    if phase=="ride" and distance>=10.0:
        phase="chase"
        guard.visible=true
        animate(guard,"run")
    if phase!="chase": return
    chase_pos=minf(chase_pos+dt*6.5,track.back().w)
    while cursor+2<track.size() and track[cursor+1].w<=chase_pos:cursor+=1
    var a:=track[cursor]
    var b:=track[cursor+1]
    var v:=a.lerp(b,(chase_pos-a.w)/(b.w-a.w))
    guard.position=Vector3(v.x,v.y,v.z)
    guard.rotation.y=atan2(b.x-a.x,b.z-a.z)
    gap=guard.position.distance_to(p)
    if gap>=30:
        phase="won"
        guard.visible=false
    elif gap<1.38:
        drive.stop()
        seated=0.
        hero.rotation.z=0
        hero.rotation.x=0
        phase="caught"
        on_bike=false
        bike.visible=false
        ray=(p-guard.position).slide(Vector3.UP).normalized()
        guard.rotation.y=atan2(ray.x,ray.z)
        hero.rotation.y=guard.rotation.y+PI
        hero.visible=true
        laugh.play()
