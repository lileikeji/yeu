extends Node3D

# 本地程序化行人。动作采用连续速度、转向惯性、步态相位和简单注视变化，保持轻量且不依赖外部角色包。
var land
var people: Array = []
var active := false
var elapsed := 0.0

var anchors: Array[Vector3]=[]
var last_eye:=Vector3(-999,0,-999)
const POOL_SIZE=36
const SHIRTS = [Color("c85f4e"), Color("336d9b"), Color("d39a3c"), Color("4c8a68"), Color("845a9f"), Color("d5d0bd")]

func mesh_part(mesh: Mesh, material: Material, parent: Node3D, at: Vector3) -> MeshInstance3D:
    var item := MeshInstance3D.new()
    item.mesh = mesh
    item.material_override = material
    item.position = at
    item.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
    parent.add_child(item)
    return item

func capsule(radius: float, height: float) -> CapsuleMesh:
    var mesh := CapsuleMesh.new()
    mesh.radius = radius
    mesh.height = height
    mesh.radial_segments = 10
    mesh.rings = 4
    return mesh

func box(material: Material, size: Vector3, parent: Node3D, at: Vector3) -> MeshInstance3D:
    var mesh := BoxMesh.new()
    mesh.size = size
    return mesh_part(mesh, material, parent, at)

func pivot_limb(parent: Node3D, material: Material, at: Vector3, length: float, radius:float) -> Node3D:
    var pivot := Node3D.new()
    pivot.position = at
    parent.add_child(pivot)
    mesh_part(capsule(radius,length+radius*1.48),material,pivot,Vector3(0,-length*.5,0))
    return pivot

func material(color: Color, roughness := .78) -> StandardMaterial3D:
    var result := StandardMaterial3D.new()
    result.albedo_color = color
    result.roughness = roughness
    return result

func oval(parent:Node3D,mat:Material,at:Vector3,dims:Vector3):
    var ball:=SphereMesh.new()
    ball.radial_segments=14
    ball.rings=8
    var node=mesh_part(ball,mat,parent,at)
    node.scale=dims
    return node

func make_person(index: int):
    var root:=Node3D.new()
    root.name="Student_%02d"%index
    add_child(root)
    root.visible=false
    root.scale=Vector3.ONE*(.94+float(index%6)*.021)
    var skin=material(Color(["dda684","cb9071","efbd99"][index%3]))
    var shirt=material(SHIRTS[index%SHIRTS.size()])
    var trousers=material(Color(["2a3341","415167","746656","22272e"][index%4]))
    var shoes=material(Color("30323c") if index%2 else Color("fff5df"))
    var hair=material(Color("271c19") if index%3 else Color("443129"))
    var trim=material(Color("e8ece9"))
    var body=Node3D.new()
    root.add_child(body)
    body.position.y=.90
    oval(body,shirt,Vector3(0,.274,0),Vector3(.415,.664,.282))
    oval(body,trousers,Vector3(0,.025,0),Vector3(.355,.238,.254))
    oval(body,skin,Vector3(0,.578,0),Vector3(.134,.23,.13))
    var head=Node3D.new()
    head.position=Vector3(0,.715,0)
    body.add_child(head)
    oval(head,skin,Vector3.ZERO,Vector3(.211,.276,.232))
    oval(head,hair,Vector3(0,.077,.027),Vector3(.239,.193,.256))
    oval(head,hair,Vector3(0,.011,.081),Vector3(.216,.195,.125))
    if index%3==1:
        oval(head,hair,Vector3(0,-.059,.151),Vector3(.118,.275,.123)).rotation.x=-.34
    oval(head,skin,Vector3(0,-.017,-.109),Vector3(.038,.046,.039))
    var limbs=[]
    for side in [-1.,1.]:
        oval(head,hair,Vector3(.046*side,.002,-.105),Vector3(.019,.013,.013))
        oval(head,skin,Vector3(.103*side,-.009,.012),Vector3(.038,.064,.044))
        var arm=pivot_limb(body,shirt,Vector3(.191*side,.48,0),.295,.067)
        arm.rotation.z=.107*side
        var elbow=pivot_limb(arm,skin,Vector3(0,-.295,0),.262,.047)
        oval(elbow,skin,Vector3(0,-.293,-.008),Vector3(.082,.139,.093))
        var thigh=pivot_limb(root,trousers,Vector3(.092*side,.89,0),.399,.086)
        var calf=pivot_limb(thigh,trousers,Vector3(0,-.399,0),.401,.064)
        var foot=Node3D.new()
        calf.add_child(foot)
        foot.position=Vector3(0,-.411,-.042)
        oval(foot,shoes,Vector3.ZERO,Vector3(.135,.124,.264))
        box(trim,Vector3(.115,.029,.221),foot,Vector3(0,-.046,-.006))
        limbs.append([arm,elbow,thigh,calf,foot])
    if index%3!=0:
        var bag=material(Color(["23424c","946132","29304b","623b3e"][index%4]))
        oval(body,bag,Vector3(0,.29,.17),Vector3(.346,.457,.194))
        oval(body,bag,Vector3(0,.212,.237),Vector3(.276,.22,.102))
        for side in [-1.,1.]:
            oval(body,bag,Vector3(side*.129,.38,-.069),Vector3(.05,.365,.108))
    if index%4==1:
        box(hair,Vector3(.079,.151,.014),limbs[1][1],Vector3(0,-.32,-.055)).rotation.x=.28
    var umbrella=Node3D.new()
    body.add_child(umbrella)
    umbrella.position=Vector3(-.216,.17,-.264)
    umbrella.rotation=Vector3(.197,0,-.166)
    var fabric=material(Color(["824953","328787","3c5c81","cf9946","d7c6ac"][index%5]))
    fabric.cull_mode=BaseMaterial3D.CULL_DISABLED
    var canopy=SphereMesh.new()
    canopy.is_hemisphere=true
    canopy.radius=.655
    canopy.height=.274
    canopy.radial_segments=12
    canopy.rings=4
    mesh_part(canopy,fabric,umbrella,Vector3(0,.851,0))
    box(hair,Vector3(.017,1.235,.017),umbrella,Vector3(0,.553,0))
    umbrella.visible=false
    people.append({"root":root,"body":body,"head":head,"limbs":limbs,"umbrella":umbrella,"anchor":-1,"phase":index*.72,
        "wait":0.,"speed":0.,"goal":Vector3.ZERO,"mode":index%4,"time":index*.43,"direction":0.,"wave":0.,"dodge":0.})

func setup(surface):
    land=surface
    for row in JSON.parse_string(FileAccess.get_file_as_string("res://assets/students.json")):
        var h=land.ground(row[0],row[1])
        if is_finite(h) and h>-.5:anchors.append(Vector3(row[0],h,row[1]))
    for pos in [Vector2(1696.8,682.7),Vector2(1703.7,684.1),Vector2(1705.8,680.5),Vector2(1694.6,681.7),Vector2(1662.3,583.6),Vector2(1614,663),Vector2(1561,779),Vector2(1589,557)]:
        var h=land.ground(pos.x,pos.y)
        if is_finite(h):anchors.append(Vector3(pos.x,h,pos.y))
    for i in POOL_SIZE:make_person(i)
    print("CROWD anchors=",anchors.size()," slots=",POOL_SIZE)
    active=true

func populate(eye:Vector3):
    last_eye=eye
    var nearby=[]
    for i in anchors.size():
        if eye.distance_squared_to(anchors[i])<10000.:nearby.append(i)
    nearby.sort_custom(func(a,b):return eye.distance_squared_to(anchors[a])<eye.distance_squared_to(anchors[b]))
    if nearby.size()>POOL_SIZE:nearby.resize(POOL_SIZE)
    var vacant=[]
    for p in people:
        if p.anchor in nearby:nearby.erase(p.anchor)
        else:
            p.root.visible=false
            p.anchor=-1
            vacant.append(p)
    for i in nearby.size():
        var p=vacant[i]
        p.anchor=nearby[i]
        p.root.position=anchors[p.anchor]
        p.root.visible=true
        p.direction=sin(float(p.anchor)*5.39)*PI
        p.root.rotation.y=p.direction
        p.goal=p.root.position
        p.wait=0.
        p.speed=0.
        p.wave=0.
        p.dodge=0.

func greet(at:Vector3):
    var closest=6.5
    var student
    for p in people:
        if p.anchor<0:continue
        var d=p.root.position.distance_to(at)
        if d<closest:
            student=p
            closest=d
    if student!=null:
        student.wave=1.85
        student.wait=1.9

func animate_person(p:Dictionary,dt:float,focus:Vector3):
    var root:Node3D=p.root
    var phase:float=p.phase
    var gait=sin(phase)
    var walk=clampf(p.speed/.98,0.,1.)
    var run=clampf((p.speed-1.55)/1.45,0.,1.)
    var sway=sin(p.time*1.7)
    var idle=1.-walk
    var phone=p.mode==1 and p.wave<=0. and p.dodge<.1
    p.body.position.y=.9+idle*.007*sway+walk*(.029*absf(gait)-.022)+run*.035*sin(2.*phase)
    p.body.rotation=Vector3(-.06*walk-.21*run,-.123*gait*walk,.038*gait*walk+.025*idle*sway)
    var v=focus-root.position
    var look=wrapf(atan2(-v.x,-v.z)-root.rotation.y,-PI,PI)
    var glance=look if v.length()<6.5 and absf(look)<1.1 else sin(p.time*.73)*.24
    p.head.rotation.y=lerp_angle(p.head.rotation.y,glance,1.-exp(-dt*4.5))
    p.head.rotation.x=-.34 if phone else sin(p.time*.92)*.046
    p.body.rotation.z+=p.dodge*.125
    for j in 2:
        var a=p.limbs[j]
        a[0].rotation.z=.107*(-1. if j==0 else 1.)
        var cycle=phase+j*PI
        var swing=sin(cycle)
        var flex=maxf(0.,cos(cycle))
        var knee=walk*(.12+.61*flex*flex+run*.52*flex)
        var hip=walk*swing*(.41+run*.29)+knee*.55
        a[2].rotation.x=hip
        a[3].rotation.x=-knee
        a[4].rotation.x=(knee-hip)*.8
        a[0].rotation.x=-swing*walk*(.32+.43*run)-.095+idle*.06*sway
        a[1].rotation.x=.24+run*.9+.10*walk*(1.-swing)
        if p.wave>0. and j==(0 if p.mode==1 and not p.umbrella.visible else 1):
            var lift=smoothstep(0.,.28,p.wave)*(1.-smoothstep(1.48,1.85,p.wave))
            a[0].rotation.z=(1. if j==1 else -1.)*(.12+lift*(1.92+.19*sin(p.wave*13.)))
            a[0].rotation.x=.35*lift
            a[1].rotation.x=.36+lift*.68
        elif j==1 and phone:
            a[0].rotation.x=.41
            a[1].rotation.x=1.78+.075*sway
        elif j==0 and p.umbrella.visible:
            a[0].rotation.x=.035
            a[0].rotation.z=-.094
            a[1].rotation.x=1.52
        elif j==0 and p.mode==0:
            a[1].rotation.x+=idle*(.75+.52*sway)
            a[0].rotation.z=-.12-idle*.24

func tick(dt:float,focus:Vector3,raining:bool):
    if not active:return
    elapsed+=dt
    if focus.distance_squared_to(last_eye)>144.:populate(focus)
    var app=get_parent()
    var hero:Vector3=app.ride.hero.position
    var moving=app.ride.on_bike and absf(app.speed)>2.
    var path=Vector3.FORWARD.rotated(Vector3.UP,app.facing)*signf(app.speed)
    for p in people:
        if p.anchor<0:continue
        var root:Node3D=p.root
        p.umbrella.visible=raining and p.mode!=3
        p.time+=dt
        p.wait=maxf(p.wait-dt,0.)
        p.wave=maxf(p.wave-dt,0.)
        if p.wave>0:
            var to=hero-root.position
            root.rotation.y=lerp_angle(root.rotation.y,atan2(-to.x,-to.z),1.-exp(-dt*7.))
        var rel=root.position-hero
        var ahead=rel.dot(path)
        var avoid=Vector3.ZERO
        if moving and absf(rel.y)<1.7 and ahead>-.65 and ahead<minf(9.,absf(app.speed)*.81):
            var lateral=rel-path*ahead
            lateral.y=0
            if lateral.length_squared()<2.45:
                avoid=lateral.normalized() if lateral.length()>.06 else path.cross(Vector3.UP)
                p.wave=0.
                p.wait=0.
        p.dodge=move_toward(p.dodge,0. if avoid.is_zero_approx() else 1.,dt*5.8)
        var dest:Vector3=p.goal-root.position
        dest.y=0.
        if dest.length()<.22 and p.wait<=0.:
            var from_home=root.position-anchors[p.anchor]
            if from_home.length()>5.:p.goal=anchors[p.anchor]
            else:
                p.direction+=2.38
                p.goal=anchors[p.anchor]+Vector3.FORWARD.rotated(Vector3.UP,p.direction)*(6.8+p.mode*1.45)
            p.wait=1.45+sin(p.time)*.85 if p.mode==0 else .14
        var walking=p.wait<=0. and dest.length()>.2
        p.speed=move_toward(p.speed,([1.1,.91,1.44,3.05][p.mode] if walking else 0.),dt*4.)
        if not avoid.is_zero_approx():p.speed=move_toward(p.speed,3.3,dt*10.)
        if p.speed>.01:
            var direction=dest.normalized()+avoid*2.65
            var offset=root.position-hero
            if absf(offset.y)<1.5:
                offset.y=0.
                var room=1.52 if raining else 1.24
                if offset.length_squared()<room*room:
                    direction+=offset.normalized()*(room-offset.length())*2.8
            for other in people:
                if other.anchor<0 or other.anchor==p.anchor:continue
                var away:Vector3=root.position-other.root.position
                var space=1.32 if raining else .9
                if away.length_squared()<space*space:
                    away.y=0
                    direction+=away.normalized()*(space-away.length())*2.1
            direction=direction.normalized()
            var pos=root.position+direction*p.speed*dt
            var h=land.ground(pos.x,pos.z,root.position.y)
            if is_finite(h) and absf(h-root.position.y)<.31:
                root.rotation.y=lerp_angle(root.rotation.y,atan2(-direction.x,-direction.z),1.-exp(-dt*6.))
                root.position=Vector3(pos.x,lerpf(root.position.y,h,1.-exp(-dt*18.)),pos.z)
                p.phase+=p.speed*dt*(3.42 if p.mode==3 else 4.56)
            else:
                p.goal=root.position
                p.wait=1.1
                p.speed=0.
        animate_person(p,dt,hero if not app.flying else focus)
