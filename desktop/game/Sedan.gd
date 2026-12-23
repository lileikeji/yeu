extends "res://Vehicle.gd"

# 沿车长放样车身和座舱，坐标单位为米。车轮与方向盘围绕各自的本地轴转动。
func finish(hex:String,rough:=.38,metal:=0.):
    var mat=StandardMaterial3D.new()
    mat.albedo_color=Color(hex)
    mat.roughness=rough
    mat.metallic=metal
    mat.cull_mode=BaseMaterial3D.CULL_DISABLED
    return mat

func part(mesh:Mesh,at:Vector3,material:Material,parent:Node3D=self):
    var node=MeshInstance3D.new()
    node.mesh=mesh
    node.material_override=material
    node.position=at
    parent.add_child(node)
    return node

func box(at:Vector3,dim:Vector3,mat:Material,parent:Node3D=self):
    var mesh=BoxMesh.new()
    mesh.size=dim
    return part(mesh,at,mat,parent)

func strip(a:Vector3,b:Vector3,width:float,depth:float,mat:Material):
    var beam=box((a+b)*.5,Vector3(width,depth,a.distance_to(b)),mat)
    beam.look_at_from_position((a+b)*.5,b,Vector3.RIGHT)
    return beam

func skin(rows:Array,mat:Material):
    var surface=SurfaceTool.new()
    surface.begin(Mesh.PRIMITIVE_TRIANGLES)
    for j in range(1,rows.size()):
        var a=rows[j-1]
        var b=rows[j]
        for i in range(1,a.size()):
            for vertex in [a[i-1],a[i],b[i],a[i-1],b[i],b[i-1]]:
                surface.add_vertex(vertex)
    surface.generate_normals()
    surface.index()
    part(surface.commit(),Vector3.ZERO,mat)

func setup(face:Font,paint:String,variant:int):
    font=face
    sedan=true
    seat=Vector3(-.36,-.111,-.21)
    axle=1.34
    radius=.335
    title=["赤陶","海盐","松石","月白"][variant]+"  ·  "+["长春楼","长春楼","新区和昌","新区和昌"][variant]
    var body=finish(paint,.24,.39)
    body.clearcoat_enabled=true
    body.clearcoat=.65
    body.clearcoat_roughness=.19
    var rubber=finish("151d23",.78)
    var dark=finish("192329",.32,.16)
    var alloy=finish("b6c1c4",.21,.81)
    var glass=finish("1f3e4d",.13,.22)
    glass.transparency=BaseMaterial3D.TRANSPARENCY_ALPHA
    glass.albedo_color=Color(.12,.21,.26,.48)
    headlamps=finish("e6f4fb",.18)
    tail=finish("991b23",.23)
    headlamps.emission_enabled=true
    tail.emission_enabled=true
    headlamps.emission=Color("fcf8ed")
    tail.emission=Color("ff2114")
    var rows=[]
    for rec in [[-2.215,.67,.60],[-2.16,.79,.71],[-1.98,.86,.785],[-1.62,.894,.854],[-1.32,.89,.887],[-1.04,.882,.904],[-.62,.887,.913],[.42,.89,.937],[1.06,.9,.982],[1.42,.909,1.01],[1.72,.89,.993],[2.03,.83,.936],[2.14,.77,.89],[2.185,.68,.79]]:
        var z=rec[0];var w=rec[1];var h=rec[2]
        var side=[Vector3(0,h+.028,z),Vector3(w*.71,h+.012,z),Vector3(w*.89,h-.012,z),Vector3(w*.96,h-.056,z),Vector3(w,h-.115,z),Vector3(w,.411,z),Vector3(w*.961,.268,z),Vector3(w*.9,.204,z),Vector3(0,.2,z)]
        var ring=[]
        for i in range(side.size()-2,0,-1):ring.append(side[i]*Vector3(-1,1,1))
        ring.append_array(side)
        ring.append(ring[0])
        rows.append(ring)
    skin(rows,body)
    box(Vector3(0,.426,-2.18),Vector3(1.39,.42,.075),body)
    box(Vector3(0,.39,-2.226),Vector3(1.05,.195,.023),dark)
    for i in 3:box(Vector3(0,.334+.051*i,-2.241),Vector3(.94,.011,.012),alloy)
    box(Vector3(0,.493,2.15),Vector3(1.38,.565,.072),body)
    box(Vector3(0,.288,2.164),Vector3(1.39,.091,.07),dark)
    box(Vector3(0,.768,2.187),Vector3(1.38,.042,.022),tail)
    box(Vector3(0,.842,2.135),Vector3(1.39,.024,.068),alloy)
    var roof=[]
    var panes=[]
    for sec in [[-1.14,.903,.765],[-.5,1.393,.67],[-.32,1.445,.658],[.46,1.464,.659],[.82,1.413,.662],[1.585,1.005,.738]]:
        var z=sec[0];var y=sec[1];var w=sec[2]
        var arch=[]
        for t in [-1.,-.92,-.72,0.,.72,.92,1.]:arch.append(Vector3(t*w,y+.056*(1.-pow(absf(t),3.)),z))
        panes.append(arch)
        if z> -1. and z<1.:roof.append(arch)
    skin([panes[0],panes[1]],glass)
    skin([panes[4],panes[5]],glass)
    skin(roof,body)
    for s in [-1.,1.]:
        var top=[Vector3(s*.765,.903,-1.14),Vector3(s*.67,1.393,-.5),Vector3(s*.658,1.445,-.32),Vector3(s*.659,1.464,.46),Vector3(s*.662,1.413,.82),Vector3(s*.738,1.005,1.585)]
        var side=[]
        for i in top.size():
            var b=Vector3(s*.825,.897+.035*(top[i].z+1.),top[i].z)
            side.append([top[i],b])
            if i>0:
                strip(top[i-1],top[i],.053,.053,body)
                strip(side[i-1][1],b,.023,.024,alloy)
        skin(side,glass)
        strip(Vector3(s*.812,.913,.181),Vector3(s*.655,1.455,.181),.08,.086,dark)
        strip(Vector3(s*.79,.96,1.325),Vector3(s*.667,1.416,.815),.081,.115,body)
        box(Vector3(s*.88,.262,.03),Vector3(.05,.079,1.93),dark)
        box(Vector3(s*.887,.322,.03),Vector3(.019,.016,1.92),alloy)
        for z in [-.004,.937]:
            box(Vector3(s*.892,.797,z),Vector3(.021,.033,.17),alloy)
        for z in [-.91,.18,.952]:
            box(Vector3(s*.89,.604,z),Vector3(.009,.517,.012),dark)
        box(Vector3(s*.598,.637,-2.181),Vector3(.426,.108,.077),headlamps).rotation.y=-s*.25
        box(Vector3(s*.591,.745,2.161),Vector3(.438,.121,.064),tail).rotation.y=s*.18
        box(Vector3(s*.866,1.021,-.761),Vector3(.237,.051,.08),dark)
        var mirror=part(SphereMesh.new(),Vector3(s*.974,1.069,-.769),body)
        mirror.scale=Vector3(.262,.157,.224)
        box(Vector3(s*.972,1.077,-.683),Vector3(.171,.081,.018),alloy)
        for z in [-axle,axle]:
            var hub=Node3D.new()
            add_child(hub)
            hub.position=Vector3(s*.848,radius,z)
            wheels.append(hub)
            for item in [[.361,.014,.046,rubber],[radius,.225,0.,rubber],[.224,.231,0.,alloy],[.199,.235,0.,dark],[.074,.26,0.,alloy]]:
                var drum=CylinderMesh.new()
                drum.top_radius=item[0];drum.bottom_radius=item[0]
                drum.height=item[1];drum.radial_segments=36
                part(drum,Vector3(item[2]*s,0,0),item[3],hub).rotation.z=PI*.5
            for j in 6:
                var a=TAU*j/6.
                box(Vector3(.122*s,cos(a)*.113,sin(a)*.113),Vector3(.024,.175,.032),alloy,hub).rotation.x=a+.13
        for z in [.142,.97]:
            box(Vector3(s*.37,1.047,z),Vector3(.51,.41,.16),dark).rotation.x=.14
            box(Vector3(s*.37,1.269,z+.035),Vector3(.263,.196,.115),rubber)
    box(Vector3(0,.947,-.947),Vector3(1.48,.129,.34),rubber)
    var ring=TorusMesh.new()
    ring.inner_radius=.152
    ring.outer_radius=.183
    steering_wheel=part(ring,Vector3(-.38,1.024,-.638),dark)
    box(Vector3.ZERO,Vector3(.317,.047,.048),rubber,steering_wheel)
    box(Vector3.ZERO,Vector3(.121,.065,.105),alloy,steering_wheel)
    signboard(Vector3(0,.567,2.201),0.,Vector2(.473,.143),"YEU · 0%d"%(variant+1),"20578c","f5f7f3")
    roll(0.,0.,false)

# 将同一停车场的静止车按材质合并。每组只提交一次实例绘制。
func scenery(land,rows):
    var batches={}
    for piece in find_children("*","MeshInstance3D",true,false):
        if piece.mesh is QuadMesh:continue
        var mat=piece.material_override
        if not batches.has(mat):
            var surface=SurfaceTool.new()
            surface.begin(Mesh.PRIMITIVE_TRIANGLES)
            surface.set_material(mat)
            batches[mat]=surface
        var local=global_transform.affine_inverse()*piece.global_transform
        for pt in piece.mesh.get_faces():
            batches[mat].add_vertex(local*pt)
    var combined=ArrayMesh.new()
    for surface in batches.values():
        surface.generate_normals()
        surface.index()
        surface.commit(combined)
    for section in [510,512]:
        var places=rows.filter(func(row):return int(row[5])==section)
        if places.is_empty():continue
        var group=MultiMesh.new()
        group.transform_format=MultiMesh.TRANSFORM_3D
        group.mesh=combined
        group.instance_count=places.size()
        for j in places.size():
            var row=places[j]
            var basis=Basis(Vector3.UP,row[3]).scaled_local(Vector3(1.,.971+.043*(j%3),.97+.019*(j%4)))
            group.set_instance_transform(j,Transform3D(basis,Vector3(row[0],row[1],row[2])))
        var fleet=MultiMeshInstance3D.new()
        fleet.multimesh=group
        fleet.visibility_range_end=470.
        land.add_child(fleet)
