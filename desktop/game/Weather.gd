extends Node3D

var land
var rain_particles: GPUParticles3D
var state := 0
var active := false
var flash_left := 0.0
var elapsed := 0.0
var particle_scale:=1.
const NAMES = ["晴天", "阴天", "小雨", "暴雨", "山雾"]
const LIGHT_SCALE = [1.0, .76, .68, .50, .62]
const AMBIENT_SCALE = [1.0, .86, .82, .72, .65]
const FOG_DENSITY = [.000126, .00055, .00068, .00105, .00152]
const WETNESS = [0.0, .16, .68, 1.0, .22]

func setup(surface) -> void:
    land=surface
    rain_particles=GPUParticles3D.new()
    rain_particles.name="Rain"
    rain_particles.amount=2600
    rain_particles.lifetime=1.05
    rain_particles.visibility_aabb=AABB(Vector3(-28,-16,-28),Vector3(56,38,56))
    var process:=ParticleProcessMaterial.new()
    process.emission_shape=ParticleProcessMaterial.EMISSION_SHAPE_BOX
    process.emission_box_extents=Vector3(25,1,25)
    process.direction=Vector3(0,-1,0)
    process.spread=4.0
    process.initial_velocity_min=18.0
    process.initial_velocity_max=25.0
    process.gravity=Vector3(0,-6,0)
    rain_particles.process_material=process
    var streak:=QuadMesh.new()
    streak.size=Vector2(.009,.33)
    var streak_mat:=StandardMaterial3D.new()
    streak_mat.transparency=BaseMaterial3D.TRANSPARENCY_ALPHA
    streak_mat.shading_mode=BaseMaterial3D.SHADING_MODE_UNSHADED
    streak_mat.billboard_mode=BaseMaterial3D.BILLBOARD_ENABLED
    streak_mat.albedo_color=Color(.62,.79,1.0,.32)
    streak_mat.emission_enabled=true
    streak_mat.emission=Color(.18,.27,.42)
    streak_mat.emission_energy_multiplier=.32
    streak.material=streak_mat
    rain_particles.draw_pass_1=streak
    add_child(rain_particles)
    active=true
    apply()

func label() -> String:
    return NAMES[state]

func next() -> void:
    state=posmod(state+1,NAMES.size())
    apply()

func refresh() -> void:
    if active:apply()

func apply() -> void:
    if not active:return
    var light_base: float=[1.58,1.27,.34][land.hour]
    var ambient_base: float=[.41,.34,.37][land.hour]
    land.sun.light_energy=light_base*LIGHT_SCALE[state]
    land.env.ambient_light_energy=ambient_base*AMBIENT_SCALE[state]
    land.env.fog_density=FOG_DENSITY[state]*(4.7 if state==4 else 1.0)
    land.env.fog_height_density=.00002 if state<4 else .00013
    land.env.fog_light_color=Color(["c6dceb","e4b8a1","455f88"][land.hour]).lerp(Color("8094a8"),[0.,.57,.72,.87,.95][state])
    land.env.fog_light_energy=[.89,.34,.28][land.hour]*AMBIENT_SCALE[state]
    land.sky_mat.set_shader_parameter("overcast",[0.,.67,.77,.94,.84][state])
    land.surface.set_shader_parameter("wetness",WETNESS[state])
    land.water_mat.set_shader_parameter("rain",1.0 if state==3 else .5 if state==2 else .0)
    land.sun.shadow_opacity=[.94,.54,.42,.29,.48][state]
    land.sun.light_specular=[.84,.65,.44,.33,.42][state]
    update_rain()

func update_rain():
    var count=roundi((9200 if state==3 else 4300)*particle_scale)
    if count!=rain_particles.amount:rain_particles.amount=count
    rain_particles.emitting=state==2 or state==3

func tick(dt: float, focus: Vector3) -> void:
    if not active:return
    elapsed+=dt
    rain_particles.position=focus+Vector3(0,18,0)
    if state==3:
        if flash_left<=0.0 and fmod(elapsed,13.0)>12.88:
            flash_left=.11
            land.sun.light_energy*=2.7
        elif flash_left>0.0:
            flash_left-=dt
            if flash_left<=0.0:apply()
