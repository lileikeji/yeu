extends RefCounted

# 油门和车头独立于视角。速度带符号，倒车时方向和轮轴反转。
var steer:=0.
var skid:=0.
var braking:=false
var stopping:=false
var acceleration:=0.
var horn:=AudioStreamPlayer.new()
var motor:=AudioStreamPlayer.new()
var tyres:=AudioStreamPlayer.new()
var lamp:=SpotLight3D.new()
var brake:=OmniLight3D.new()
var rear:=StandardMaterial3D.new()
var spray:=GPUParticles3D.new()
var lights:=true
var lens:=MeshInstance3D.new()
var shuttle:=false
var sedan:=false

func setup(bike):
    for sound in [motor,horn,tyres]:bike.add_child(sound)
    motor.stream=preload("res://assets/traction.wav")
    horn.stream=preload("res://assets/bell.wav")
    tyres.stream=preload("res://assets/tyre.wav")
    horn.volume_db=-12.
    for sound in [motor,tyres]:
        sound.stream.loop_mode=AudioStreamWAV.LOOP_FORWARD
        sound.stream.loop_end=roundi(sound.stream.get_length()*sound.stream.mix_rate)
    bike.add_child(lamp)
    lamp.position=Vector3(0,1.10,-.725)
    lamp.rotation.x=-.165
    lamp.spot_range=22
    lamp.spot_angle=26
    lamp.spot_angle_attenuation=1.35
    lamp.light_color=Color("ffefd6")
    lamp.light_energy=8.
    lamp.visible=false
    bike.add_child(brake)
    brake.position=Vector3(0,.69,.84)
    brake.light_color=Color("ff3321")
    brake.omni_range=1.64
    brake.visible=false
    var form=SphereMesh.new()
    form.radial_segments=18
    form.rings=6
    lens.mesh=form
    lens.scale=Vector3(.188,.065,.047)
    lens.position=Vector3(0,.704,.741)
    rear.albedo_color=Color("93130e")
    rear.emission_enabled=true
    rear.emission=Color("ff1c09")
    lens.material_override=rear
    bike.add_child(lens)
    var mist=ParticleProcessMaterial.new()
    mist.direction=Vector3(0,.44,1.)
    mist.spread=34.
    mist.initial_velocity_min=1.25
    mist.initial_velocity_max=3.7
    mist.gravity=Vector3(0,-7.8,0)
    mist.scale_min=.35
    mist.scale_max=1.1
    var drop=QuadMesh.new()
    drop.size=Vector2(.024,.044)
    var water=StandardMaterial3D.new()
    water.transparency=BaseMaterial3D.TRANSPARENCY_ALPHA
    water.albedo_color=Color(.68,.82,.92,.35)
    water.billboard_mode=BaseMaterial3D.BILLBOARD_ENABLED
    drop.material=water
    spray.emitting=false
    spray.lifetime=.32
    spray.amount=90
    spray.local_coords=false
    spray.process_material=mist
    spray.draw_pass_1=drop
    spray.position=Vector3(0,.055,.69)
    bike.add_child(spray)

func configure(cart:bool,small:=false):
    shuttle=cart
    sedan=small
    lens.visible=not cart
    lamp.position=Vector3(0,.84,-2.32 if small else -2.64) if cart else Vector3(0,1.10,-.725)
    brake.position=Vector3(0,.72,2.32 if small else 2.54) if cart else Vector3(0,.69,.84)
    spray.position=Vector3(.79,.055,1.52 if small else 1.78) if cart else Vector3(0,.055,.69)

func stop():
    steer=0.
    skid=0.
    braking=false
    stopping=false
    acceleration=0.
    motor.stop()
    tyres.stop()
    horn.stop()
    lamp.visible=false
    brake.visible=false
    rear.emission_energy_multiplier=0.
    spray.emitting=false

func tick(app,dt:float,throttle:float,wheel:float,boost:bool,handbrake:bool) -> Vector3:
    var v:float=app.speed
    var wet:bool=app.weather.state in [2,3]
    var grip:=.84 if wet else 1.
    steer=move_toward(steer,wheel,dt*(4.6 if absf(wheel)>.04 else 6.7))
    braking=stopping or handbrake or throttle*v<-.15
    if stopping or handbrake:
        v=move_toward(v,0.,dt*(15.6 if stopping else 17.4)*grip)
    elif throttle*v<-.15:
        v=move_toward(v,0.,dt*12.8*grip)
    elif absf(throttle)>.02:
        var top:float=(14.6 if boost else 9.6) if throttle>0 else 3.3
        if shuttle:top=(10.8 if boost else 7.7) if throttle>0 else 3.1
        if sedan:top=(18.8 if boost else 12.3) if throttle>0 else 4.
        v=move_toward(v,throttle*top,dt*(8.6 if boost else 6.7)*grip*(.64 if shuttle and not sedan else 1.))
    else:
        v=move_toward(v,0.,dt*(1.52+.016*v*v))
    var yaw_rate:float=steer*clampf(v*.49,-1.94,1.94)/(1.+.054*absf(v))
    if shuttle:yaw_rate=steer*clampf(v*.235,-1.28,1.28)/(1.+.045*absf(v))
    if sedan:yaw_rate=steer*clampf(v*.286,-1.68,1.68)/(1.+.052*absf(v))
    var drift:float=steer*smoothstep(3.5,10.,absf(v)) if handbrake else 0.
    skid=lerpf(skid,drift*(.52 if wet else .37)*(.38 if shuttle else 1.),1.-exp(-dt*(9. if handbrake else 4.9)))
    app.facing+=yaw_rate*dt*(1.48 if handbrake else 1.)
    acceleration=lerpf(acceleration,(v-app.speed)/dt,1.-exp(-dt*9.))
    app.speed=v
    lamp.visible=lights and (app.land.hour>0 or app.weather.state>=2)
    lamp.rotation.y=steer*.23
    rear.emission_energy_multiplier=5.3 if braking else 1.05 if lamp.visible else .2
    brake.visible=braking or lamp.visible
    brake.light_energy=1.4 if braking else .16
    spray.emitting=wet and absf(v)>3.1
    if not motor.playing:motor.play()
    motor.pitch_scale=.63+absf(v)*.089
    motor.volume_db=-36.+minf(absf(v)*1.85,15.)+2.*absf(throttle)
    if not tyres.playing:tyres.play()
    tyres.pitch_scale=.78+absf(v)*.04
    tyres.volume_db=clampf(-55.+absf(v)*2.3+(11. if wet else 0.)+(13. if handbrake else 0.),-55.,-15.)
    return Vector3.FORWARD.rotated(Vector3.UP,app.facing-skid)*v*dt
