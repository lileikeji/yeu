extends Node3D

var surface := ShaderMaterial.new()
var sky_mat := ShaderMaterial.new()
var water_mat := ShaderMaterial.new()
var env := Environment.new()
var sun := DirectionalLight3D.new()
var grid: PackedByteArray
var lights := Node3D.new()
var leaves:Array[MeshInstance3D]=[]
var south: Node3D
var foliage := Node3D.new()
var tree_meshes := []
var hour := 0
var tiles: Dictionary
var detail := Texture2DArray.new()
var origins := PackedVector2Array()
var last_tile := Vector2i(-99,-99)
var pending: Array[Vector2i] = []
var tile_reader:=Thread.new()
var reading:Vector2i
const TIME_NAMES = ["晴昼", "暮色", "月夜"]

func setup():
    var world_env := WorldEnvironment.new()
    env.background_mode = Environment.BG_SKY
    env.sky = Sky.new()
    env.sky.radiance_size = Sky.RADIANCE_SIZE_256
    sky_mat.shader = preload("res://Horizon.gdshader")
    env.sky.process_mode=Sky.PROCESS_MODE_INCREMENTAL
    sky_mat.set_shader_parameter("clouds", preload("res://assets/Cloud.png"))
    env.sky.sky_material = sky_mat
    env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
    env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
    env.tonemap_mode = Environment.TONE_MAPPER_ACES
    env.tonemap_white = 5.0
    env.ssao_enabled = true
    env.ssao_radius = 2.1
    env.ssao_intensity = 2.1
    env.ssao_power = 1.48
    env.ssao_light_affect = 0.17
    env.ssr_enabled = true
    env.ssr_max_steps = 48
    env.glow_enabled = true
    env.glow_intensity = 0.43
    env.glow_bloom = 0.04
    env.fog_enabled = true
    env.fog_sky_affect = 0.07
    env.fog_height = 6.0
    env.fog_height_density = 0.0
    env.adjustment_enabled = true
    env.adjustment_saturation = 1.06
    world_env.environment = env
    add_child(world_env)
    add_child(sun)
    sun.shadow_enabled = true
    sun.directional_shadow_max_distance = 225
    sun.directional_shadow_blend_splits = true
    sun.directional_shadow_split_1 = 0.065
    sun.directional_shadow_split_2 = 0.18
    sun.directional_shadow_split_3 = 0.43
    sun.shadow_bias = 0.025
    sun.shadow_normal_bias = 0.82
    sun.light_angular_distance = 0.78
    surface.shader = preload("res://Campus.gdshader")
    tiles=JSON.parse_string(FileAccess.get_file_as_string("res://assets/tiles.json"))
    var blank=Image.create_empty(2048,2048,true,Image.FORMAT_RGBA8)
    var layers: Array[Image]=[]
    for i in 9:
        layers.append(blank)
        origins.append(Vector2(-99,-99))
    detail.create_from_images(layers)
    surface.set_shader_parameter("ground_detail",detail)
    surface.set_shader_parameter("tile_origins",origins)
    surface.set_shader_parameter("shade",preload("res://assets/Shade.png"))
    surface.set_shader_parameter("infield",preload("res://assets/Infield.png"))
    surface.set_shader_parameter("exit_mark",preload("res://assets/ExitMark.png"))
    var name_map = {"atlas":"atlas.png","survey":"survey28.png","fold_map":"fold29.png","grain":"GrainHD.jpg","relief":"ReliefHD.jpg","crown":"Crown.jpg","noise_map":"Cloud.png"}
    for key in name_map:
        surface.set_shader_parameter(key,load("res://assets/"+name_map[key]))
    var lake := MeshInstance3D.new()
    var plane := PlaneMesh.new()
    plane.size = Vector2(4900,3900)
    lake.mesh = plane
    lake.position = Vector3(1180,-2.52,641)
    water_mat.shader = preload("res://Lake.gdshader")
    water_mat.set_shader_parameter("waves",preload("res://assets/Cloud.png"))
    water_mat.set_shader_parameter("shoreline",preload("res://assets/Shore.png"))
    lake.material_override = water_mat
    lake.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(lake)
    grid = FileAccess.get_file_as_bytes("res://assets/navigation.bin").decompress(62020800,FileAccess.COMPRESSION_DEFLATE)
    var f := FileAccess.open("res://assets/world.bin",FileAccess.READ)
    var count := f.get_32()
    for i in count:
        var close := f.get_8()
        var m := read_part(f,surface)
        if close:
            m.visibility_range_end = 610
        add_child(m)
        if i%55 == 0:
            await get_tree().process_frame
    var turnstiles=FileAccess.open("res://assets/turnstiles.bin",FileAccess.READ)
    for i in 10:
        var pivot=Vector3(turnstiles.get_float(),turnstiles.get_float(),turnstiles.get_float())
        var panel=read_part(turnstiles,surface)
        panel.position=pivot
        panel.visibility_range_end=110.
        leaves.append(panel)
        add_child(panel)
    var finishes=FileAccess.open("res://assets/finishes.bin",FileAccess.READ)
    for i in finishes.get_32():
        var trim=read_part(finishes,surface)
        trim.visibility_range_end=280 if i>=2 else 160
        add_child(trim)
    south = preload("res://assets/South.glb").instantiate()
    south.position = Vector3(1584,1.148879,712)
    south.rotation.y = deg_to_rad(55)
    add_child(south)
    for tree in south.find_children("*","MeshInstance3D"):
        if tree.name.begins_with("香樟") or tree.name.begins_with("龙柏"):
            tree.hide()
    add_child(lights)
    var fixtures=JSON.parse_string(FileAccess.get_file_as_string("res://assets/path_lights.json"))
    for row in fixtures+[[1699.2,18.82,688.05,6.9,3.9],[1693.,19.86,680.4,10.,5.1],[1708.,19.86,679.4,10.,5.0],[1701.,18.45,678.1,9.,4.7],[1608.,19.9,661.,10.,4.4],[1615.,20.7,662.,9.,4.3],[1660.3,24.5,598.,11.,4.],[1659.,23.9,614.,11.,4.]]:
        var fill:=OmniLight3D.new()
        fill.position=Vector3(row[0],row[1],row[2])
        fill.light_color=Color(row[5]) if row.size()>5 else Color("ffdcaa")
        fill.omni_range=row[3]
        fill.light_energy=row[4]
        fill.omni_attenuation=1.26
        fill.distance_fade_enabled=true
        fill.distance_fade_begin=90
        fill.distance_fade_length=55
        lights.add_child(fill)
    for row in JSON.parse_string(FileAccess.get_file_as_string("res://assets/lamps.json")):
        var light := OmniLight3D.new()
        light.position = Vector3(row[0],row[1],row[2])
        light.light_color = Color("ffcca1")
        light.light_energy = 3.8
        light.omni_range = 9.0
        light.distance_fade_enabled = true
        light.distance_fade_begin = 100
        light.distance_fade_length = 70
        lights.add_child(light)
    add_child(foliage)
    grow_trees()
    set_time(0)
    print("WORLD cells=",count," grade_bytes=",grid.size()," grove_cells=",foliage.get_child_count()," lamps=",lights.get_child_count())

static func read_tile(page:Vector2i) -> Image:
    var folder=OS.get_executable_path().get_base_dir().path_join("ground") if OS.has_feature("separate_ground") else "res://assets"
    var data=FileAccess.get_file_as_bytes(folder.path_join("detail_%d_%d.bin"%[page.x,page.y]))
    return Image.create_from_data(2048,2048,true,Image.FORMAT_RGBA8,data)

func _exit_tree():
    if tile_reader.is_started():tile_reader.wait_to_finish()

func stream_ground(eye: Vector3):
    if eye.y>102.:
        pending.clear()
        last_tile=Vector2i(-99,-99)
        return
    var tile=Vector2i(floori(eye.x/64.),floori(eye.z/64.))
    if tile!=last_tile:
        last_tile=tile
        pending.clear()
        for offset in [Vector2i.ZERO,Vector2i.LEFT,Vector2i.RIGHT,Vector2i.UP,Vector2i.DOWN,Vector2i(-1,-1),Vector2i(1,1),Vector2i(-1,1),Vector2i(1,-1)]:
            var key=tile+offset
            if tiles.has("%d_%d"%[key.x,key.y]) and not origins.has(Vector2(key)):
                pending.append(key)
    if tile_reader.is_alive():return
    if tile_reader.is_started():
        var texture:Image=tile_reader.wait_to_finish()
        if absi(reading.x-tile.x)<=1 and absi(reading.y-tile.y)<=1:
            pending.erase(reading)
            var slot=reading.x%3+3*(reading.y%3)
            detail.update_layer(texture,slot)
            origins[slot]=Vector2(reading)
            surface.set_shader_parameter("tile_origins",origins)
    if not pending.is_empty():
        reading=pending.pop_front()
        tile_reader.start(read_tile.bind(reading),Thread.PRIORITY_LOW)

func read_part(f: FileAccess, mat: Material) -> MeshInstance3D:
    var n := f.get_32()
    var elements := f.get_32()
    var raw_size := f.get_32()
    var raw := f.get_buffer(f.get_32()).decompress(raw_size,FileAccess.COMPRESSION_DEFLATE)
    var arrays := []
    arrays.resize(Mesh.ARRAY_MAX)
    arrays[Mesh.ARRAY_VERTEX] = raw.slice(0,n*12).to_vector3_array()
    arrays[Mesh.ARRAY_COLOR] = raw.slice(n*12,n*28).to_color_array()
    arrays[Mesh.ARRAY_TEX_UV] = raw.slice(n*28,n*36).to_vector2_array()
    arrays[Mesh.ARRAY_INDEX] = raw.slice(n*36,n*36+elements*4).to_int32_array()
    var mesh := ArrayMesh.new()
    mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES,arrays,[],{},0)
    var inst := MeshInstance3D.new()
    inst.mesh = mesh
    inst.material_override = mat
    return inst

func open_gates(feet:Vector3,riding:bool,dt:float):
    for i in range(0,leaves.size(),2):
        var a=leaves[i]
        var b=leaves[i+1]
        var center=a.position.lerp(b.position,.5)
        var delta=feet+Vector3.UP*.49-center
        var open=not riding and delta.length_squared()<3.61 and absf(delta.dot((b.position-a.position).normalized()))<.69
        var angle=move_toward(a.rotation.y,1.56 if open else 0.,dt*9.8)
        if angle!=a.rotation.y:
            a.rotation.y=angle
            b.rotation.y=-angle

func ground(x: float,z: float,feet:=20.0) -> float:
    if x<0.4 or z<0.4 or x>=2359.6 or z>=1459.6:
        return NAN
    if x>1435.0 and x<1695.0 and z>480.0 and z<860.0:
        var dx := x - 1584.0
        var dy := 712.0 - z
        var lx := 0.573576436351046 * dx + 0.819152044288992 * dy
        var ly := 0.573576436351046 * dy - 0.819152044288992 * dx
        var bx := 0.8571673007021123 * dx + 0.5150380749100542 * dy
        var by := 0.8571673007021123 * dy - 0.5150380749100542 * dx
        var low := 1.148879
        var bridge := low + 5.135
        var outer := bridge - 2.1
        var deck := by >= 0.0 and by < 9.97 and bx >= -6.4 and bx <= 11.85
        if lx >= 2.0 and lx <= 11.0 and ly >= -93.0 and ly <= 11.0 and (not deck or feet < low + 2.0):
            return low
        if deck and not (ly < 0.038 and lx >= -1.33 and lx <= 2.028):
            return bridge
        if ly < 0.0 and ly >= -4.95 and absf(lx) < 1.025:
            return outer + 0.14 * minf(15.0, 1.0 + floorf((ly + 4.95) / 0.31))
        if lx >= -6.0 and lx <= 1.63 and ly >= -42.0 and ly < -4.95:
            return low + 2.86 + 0.175 * minf(1.0, (ly + 42.0) / 29.0)
        if lx >= -2.7 and lx <= 1.63 and ly >= -57.18 and ly < -42.0:
            return low + 2.86
        if ly >= -67.0 and ly < -57.18 and lx > -1.24 and lx < 1.67:
            var t1 := minf(12.0, maxf(0.0, 1.0 + floorf((ly + 67.0) / 0.32)))
            var t2 := minf(5.0, maxf(0.0, 1.0 + floorf((ly + 61.46) / 0.32)))
            var t3 := minf(5.0, maxf(0.0, 1.0 + floorf((ly + 58.78) / 0.32)))
            return low + 0.13 * (t1 + t2 + t3)
        if ly >= -93.0 and ly < -67.0 and lx >= -10.68 and lx < 2.0:
            return low
        if feet < 3.14 and bx > -9.0 and bx < 17.0 and by > 8.0 and by < 227.0:
            var h0 := grid.decode_s16((int(z*3)*7080+int(x*3))*2)
            if h0: return (h0 - 64) * 0.04
            return low
    if absf(x-1784.)<12. and absf(z-755.)<12.:
        var apron=Vector2(x-1828.457725,557.974198-z).rotated(deg_to_rad(-126.280257))
        if apron.x>=-138. and apron.x<=-130.35 and apron.y>=148. and apron.y<=156.82:return .408
    if absf(x-1647.)<5. and absf(z-633.)<5.:
        var rim=Vector2(x-1647.05,633.-z).rotated(deg_to_rad(-103.85))
        if rim.x>=-3.39 and rim.x<1.45 and rim.y>=-3.2 and rim.y<=.14:
            return 20.35 if rim.y>-.151 else 20.12
    if absf(x-651.)<111. and absf(z-476.)<111.:
        var s=Vector2(x-651.,476.-z).rotated(deg_to_rad(-129.))
        var ax=absf(s.x)
        var radial=Vector2(maxf(0.,ax-41.),s.y).length()
        if radial>=45.55 and radial<56.8:
            if ax<6.5 and s.y<0.:
                return 2.46 if -s.y>=46.65+1.12*pow(ax/6.5,2.) else .19
            var stair=ax<8.3 or (ax>=32.9 and ax<34.7)
            if ax>41.:
                var segment=floori((atan2(-s.y,ax-41.)/PI+.5)*56.)
                stair=segment in [9,27,46]
            var step=.54 if stair else 1.08
            return minf(2.46,.22+(floorf((radial-45.55)/step)+1.)*step*(.32/1.08))
        if ax>=6.5 and ax<8.3 and s.y<=-56.8 and s.y> -62.54:
            return 2.46-.165*floorf((-s.y-56.8)/.41)
    var h := grid.decode_s16((int(z*3)*7080+int(x*3))*2)
    return (h-64)*0.04 if h else NAN

func grow_trees():
    var src := FileAccess.open("res://assets/wood.bin",FileAccess.READ)
    for i in 10:
        var n := src.get_32()
        var k := src.get_32()
        var a := []
        a.resize(Mesh.ARRAY_MAX)
        a[Mesh.ARRAY_VERTEX] = src.get_buffer(12*n).to_vector3_array()
        a[Mesh.ARRAY_TEX_UV] = src.get_buffer(8*n).to_vector2_array()
        a[Mesh.ARRAY_INDEX] = src.get_buffer(4*k).to_int32_array()
        var mesh := ArrayMesh.new()
        mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES,a)
        var mat := ShaderMaterial.new()
        mat.shader = preload("res://Leaves.gdshader")
        mat.set_shader_parameter("leaves",preload("res://assets/Grove.png") if i%2 else preload("res://assets/Twig.png"))
        mat.set_shader_parameter("distant",bool(i%2))
        mesh.surface_set_material(0,mat)
        tree_meshes.append(mesh)
    var pts := FileAccess.get_file_as_bytes("res://assets/groves.bin").to_float32_array()
    var cells := {}
    for i in range(0,pts.size(),8):
        var pos := Vector3(pts[i],pts[i+1],pts[i+2])
        var basis := Basis(Vector3.UP,pts[i+3]).scaled_local(Vector3(pts[i+4],pts[i+5],pts[i+6]))
        var key := Vector3i(floori(pos.x/100),int(pts[i+7]),floori(pos.z/100))
        if not cells.has(key):
            cells[key] = []
        cells[key].append(Transform3D(basis,pos))
    for key in cells:
        for level in 2:
            var group := MultiMesh.new()
            group.transform_format = MultiMesh.TRANSFORM_3D
            group.mesh = tree_meshes[key.y*2+level]
            group.instance_count = cells[key].size()
            for i in group.instance_count:
                group.set_instance_transform(i,cells[key][i])
            var item := MultiMeshInstance3D.new()
            item.multimesh = group
            item.visibility_range_begin = 255.0 if level else 0.0
            item.visibility_range_end = 2030.0 if level else 256.0
            if level:
                item.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
            foliage.add_child(item)

func set_time(t: int):
    hour = t
    var light_dir: Vector3 = [Vector3(-.58,.87,.62),Vector3(-.8134,.06034,-.57855),Vector3(.56,.7,-.33)][t].normalized()
    sun.look_at(-light_dir)
    sun.light_color = Color(["fff2da","ffbd83","b5ceff"][t])
    sun.light_energy = [1.58,1.27,.34][t]
    env.ambient_light_color = Color(["c4ddfc","b1b7d8","8ea9de"][t])
    env.ambient_light_energy = [.41,.34,.28][t]
    env.tonemap_exposure = [.76,.77,1.04][t]
    env.fog_light_color = Color(["c6dceb","e4b8a1","455f88"][t])
    env.fog_light_energy = [.89,.34,.38][t]
    env.fog_density = [.000126,.00045,.00079][t]
    sky_mat.set_shader_parameter("high",[Vector3(.035,.172,.45),Vector3(.064,.114,.29),Vector3(.002,.009,.027)][t])
    sky_mat.set_shader_parameter("horizon",[Vector3(.54,.75,.95),Vector3(.53,.29,.143),Vector3(.047,.082,.155)][t])
    sky_mat.set_shader_parameter("sunlight",[Vector3(1.18,1.08,.91),Vector3(1.55,.64,.24),Vector3(.088,.13,.22)][t])
    sky_mat.set_shader_parameter("sun_dir",light_dir)
    for mat in [surface,sky_mat,water_mat]:
        mat.set_shader_parameter("night",[0.0,.35,1.0][t])
    lights.visible = t!=0
