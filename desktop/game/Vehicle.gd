extends Node3D

const ORIGINAL=preload("res://assets/DingDing.glb")
var wheels:Array[Node3D]=[]
var wheel_angle:=0.
var seat:=Vector3(-.41,.04,-1.72)
var passenger_seat:=Vector3(.18,.20,.72)
var passenger_scale:=.82
var axle:=1.586
var sedan:=false
var title:="校园叮叮车"
var driver:Node3D
var headlamps:=StandardMaterial3D.new()
var tail:=StandardMaterial3D.new()
var radius:=.337
var font:Font
var steering_wheel:MeshInstance3D

func signboard(where:Vector3,turn:float,size:Vector2,caption:String,back:String,ink:String):
    var board=MeshInstance3D.new()
    board.mesh=QuadMesh.new()
    board.mesh.size=size
    var material=StandardMaterial3D.new()
    material.albedo_color=Color(back)
    board.material_override=material
    board.position=where
    board.rotation.y=turn
    add_child(board)
    var plate=Label3D.new()
    plate.font=font
    plate.font_size=72
    plate.outline_size=0
    plate.pixel_size=minf(size.y*.0104,size.x*.91/font.get_string_size(caption,HORIZONTAL_ALIGNMENT_LEFT,-1,72).x)
    plate.text=caption
    plate.modulate=Color(ink)
    plate.position.z=.006
    board.add_child(plate)

func original(face:Font):
    font=face
    var source=ORIGINAL.instantiate()
    add_child(source)
    driver=source.find_child("驾驶员")
    for i in 4:wheels.append(source.find_child("车轮%d"%i))
    for side in [-1.,1.]:
        signboard(Vector3(.914*side,.385,.032),PI*.5*side,Vector2(1.52,.102),"仰恩大学   ·   校园叮叮车","155248","ffefcf")
    signboard(Vector3(0,.691,-2.596),PI,Vector2(.716,.104),"仰 恩 大 学","f6f6ed","1a5554")
    signboard(Vector3(0,2.052,2.368),0.,Vector2(1.32,.125),"校园叮叮车","155248","fff6cc")
    visible=false

func roll(steer:float,meters:float,lit:bool,braking:=false):
    wheel_angle=wrapf(wheel_angle-meters/radius,-PI,PI)
    for wheel in wheels:
        wheel.basis=Basis(Vector3.UP,steer*.43 if wheel.position.z<0. else 0.)*Basis(Vector3.RIGHT,wheel_angle)
    if sedan:
        steering_wheel.basis=Basis(Vector3.RIGHT,1.15)*Basis(Vector3.UP,steer*2.3)
        headlamps.emission_energy_multiplier=3. if lit else .07
        tail.emission_energy_multiplier=4. if braking else 1.2 if lit else .12
