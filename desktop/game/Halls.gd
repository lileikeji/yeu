extends Node3D

var rooms: Array
var index:=498
var park:=MultiMeshInstance3D.new()
var sunlight:=DirectionalLight3D.new()
var places: Array[int]=[]
var lights: Array[OmniLight3D]=[]
var mesh: MeshInstance3D
var surface: ShaderMaterial
var eye:=Vector3.ZERO
var angle:=Vector2.ZERO
var app
var file: FileAccess
var previous_fov:float

func setup(campus):
    app=campus
    rooms=JSON.parse_string(FileAccess.get_file_as_string("res://assets/halls.json"))
    file=FileAccess.open("res://assets/halls.bin",FileAccess.READ)
    surface=app.land.surface.duplicate()
    surface.set_shader_parameter("night",.0)
    surface.set_shader_parameter("wetness",.0)
    add_child(park)
    add_child(sunlight)
    sunlight.rotation_degrees=Vector3(-49,-32,0)
    sunlight.shadow_enabled=true
    sunlight.light_energy=1.35
    sunlight.light_color=Color("fff1da")
    for i in rooms.size():
        if not i or rooms[i][0]!=rooms[i-1][0]:places.append(i)
    for i in 6:
        var lamp:=OmniLight3D.new()
        lamp.light_color=Color("fff4e4")
        lights.append(lamp)
        add_child(lamp)
    hide()

func enter():
    previous_fov=app.camera.fov
    app.land.hide()
    app.ride.hide()
    app.people.hide()
    app.weather.hide()
    app.ui.set_panel("room")
    Input.mouse_mode=Input.MOUSE_MODE_CAPTURED
    show()
    visit(index)

func leave():
    hide()
    app.land.show()
    app.people.show()
    app.weather.show()
    app.ride.visible=not app.flying
    app.camera.fov=previous_fov
    app.ui.set_panel("")

func visit(i:int):
    index=posmod(i,rooms.size())
    var room=rooms[index]
    if mesh:mesh.queue_free()
    file.seek(room[2])
    mesh=app.land.read_part(file,surface)
    add_child(mesh)
    var auditorium=room[5]
    var garden=room[0]=="山坡纪念园"
    park.visible=garden or room[1]=="网球场"
    sunlight.visible=park.visible
    if park.visible:
        var rng=RandomNumberGenerator.new()
        rng.seed=612
        var group=MultiMesh.new()
        group.transform_format=MultiMesh.TRANSFORM_3D
        group.mesh=app.land.tree_meshes[0]
        group.instance_count=380 if garden else 78
        for k in group.instance_count:
            var x=rng.randf_range(-37.,37.)
            var z=rng.randf_range(15.,24.)*(1 if k%2==0 else -1)
            if garden:
                var a=rng.randf_range(0.,TAU)
                var radius=rng.randf_range(1.,2.9)
                x=cos(a)*radius*22.
                z=sin(a)*radius*33.
            var scale=rng.randf_range(.58,1.57)
            group.set_instance_transform(k,Transform3D(Basis(Vector3.UP,rng.randf_range(0,TAU)).scaled(Vector3.ONE*scale),Vector3(x,0,z)))
        park.multimesh=group
    for j in 6:
        var lamp=lights[j]
        lamp.position=Vector3((-.23 if j%2==0 else .23)*room[3],4.6 if auditorium else 2.88,(floori(j/2.)-1.)*room[4]*.322)
        lamp.omni_range=clampf(maxf(room[4]*.55,room[3]*.6),6.,15.)
        lamp.light_energy=1.72 if auditorium else 1.04
    app.camera.fov=70.
    eye=Vector3(0,3.66 if auditorium else 1.62,room[4]*.39)
    angle=Vector2(-.235 if auditorium else -.085,0.)
    if room[0]=="学生宿舍":
        for lamp in lights:lamp.light_energy=.48
        app.camera.fov=72.
    elif room[1]=="室内篮球馆":
        for lamp in lights:
            lamp.position.y=8.3
            lamp.light_energy=5.
            lamp.omni_range=20.
        eye=Vector3(-8.8,1.7,7.95)
        angle=Vector2(.135,-.69)
    elif room[1]=="网球场":
        eye=Vector3(5.1,1.75,7.45)
        angle=Vector2(-.095,.34)
        for lamp in lights:lamp.light_energy=.16
    elif garden:
        eye=Vector3(9.2,11.,26.)
        angle=Vector2(-.403,.414)
        for lamp in lights:lamp.light_energy=0.
    tick(.0)
    app.ui.queue_redraw()

func handle(event):
    if event is InputEventMouseMotion:
        angle.y-=event.relative.x*.0026
        angle.x=clampf(angle.x-event.relative.y*.0023,-1.32,1.32)
    if not event is InputEventKey or not event.pressed or event.echo:return
    match event.keycode:
        KEY_LEFT:visit(index-1)
        KEY_RIGHT:visit(index+1)
        KEY_UP,KEY_DOWN:
            var building=places.bsearch(index,false)-1
            visit(places[posmod(building+(1 if event.keycode==KEY_DOWN else -1),places.size())])
        KEY_H:
            app.ui.clean=not app.ui.clean
            app.ui.queue_redraw()
        KEY_C:
            if not app.photo_busy:app.photo()
        KEY_I,KEY_ESCAPE:leave()

func tick(dt):
    var room=rooms[index]
    var dir=Vector3(app.key(KEY_D)-app.key(KEY_A),app.key(KEY_SPACE)-app.key(KEY_CTRL),app.key(KEY_S)-app.key(KEY_W))
    eye+=dir.limit_length().rotated(Vector3.UP,angle.y)*dt*3.3
    eye.x=clampf(eye.x,-room[3]*.42,room[3]*.42)
    eye.z=clampf(eye.z,-room[4]*.42,room[4]*.42)
    eye.y=clampf(eye.y,1.38,26. if room[0]=="山坡纪念园" else 4.8 if room[5] else 2.7)
    app.camera.position=eye
    app.camera.rotation=Vector3(angle.x,angle.y,0)
