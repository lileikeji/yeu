extends Control
var SANS=FontVariation.new()
var SERIF=FontVariation.new()
const MAP=preload("res://assets/CampusChart.png")
const WORLD=Vector2(2360,1460)
const GROUPS=["漫游","全部","楼宇","宿舍","生活"]
var group:=0
var entries:Array[int]=[]
var hits=[]
var plot:Rect2
var view:Rect2
var zoom:=0
var focus:=WORLD*.5
const IVORY=Color("fff9e9")
const GOLD=Color("ffd88f")
const DEEP=Color("0c2326")
const HINT=Color("bed0cb")
var app
var panel="loading"
var selected=0
var targets=[]
var notice=""
var notice_left=0.0
var fade_tex:=GradientTexture2D.new()
var vignette:=GradientTexture2D.new()
var halo:=GradientTexture2D.new()
var clean=false
var back_panel="menu"
var graphics_back=""
var graphics_shortcut:Rect2
var weather_phase:=0.0

func _ready():
    for font in [SANS,SERIF]:
        var file=FontFile.new()
        file.data=FileAccess.get_file_as_bytes("res://assets/Campus%s.bin"%("Sans" if font==SANS else "Serif"))
        font.base_font=file
        font.variation_opentype={2003265652:480.}
    set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
    mouse_filter=Control.MOUSE_FILTER_IGNORE
    for tex in [fade_tex,vignette,halo]:
        tex.width=512
        tex.height=512
        tex.gradient=Gradient.new()
        tex.gradient.offsets=PackedFloat32Array([0,.32,.76,1])
    fade_tex.gradient.colors=PackedColorArray([Color("04191bf5"),Color("06191cbe"),Color("05181921"),Color("07181900")])
    vignette.gradient.colors=PackedColorArray([Color("00121b99"),Color("00121b12"),Color("00121b00"),Color("00121b00")])
    vignette.fill_to=Vector2(0,1)
    halo.gradient.colors=PackedColorArray([Color("03191ad6"),Color("03191a4b"),Color("03191a00"),Color("03191a00")])
    halo.fill_from=Vector2(0,1)
    halo.fill_to=Vector2(0,0)

func word(x,y,text,sz=20,color=IVORY,font=SANS):
    if panel=="":
        draw_string(font,Vector2(x+1,y+2),text,HORIZONTAL_ALIGNMENT_LEFT,-1,sz,Color("071716cd"))
    draw_string(font,Vector2(x,y),text,HORIZONTAL_ALIGNMENT_LEFT,-1,sz,color)

func block(x,y,w,h,c):
    draw_rect(Rect2(x,y,w,h),c)

func seal(x,y,s):
    draw_circle(Vector2(x+36*s,y-31*s),7*s,GOLD)
    draw_polyline(PackedVector2Array([Vector2(x,y-12*s),Vector2(x+17*s,y-34*s),Vector2(x+33*s,y-12*s)]),IVORY,2.5*s,true)
    for j in 3:
        var pts:=PackedVector2Array()
        for i in 51:pts.append(Vector2(x+i*s,y+(sin(i*.13)*2+j*6-8)*s))
        draw_polyline(pts,IVORY,2*s,true)

func toast(text):
    notice=text
    notice_left=2.5

func set_panel(next):
    panel=next
    selected=0
    targets.clear()
    if next=="map":
        zoom=0
        map_group(1 if app.goal>=app.TOURS or (app.goal<0 and app.started) else 0)
        if app.goal>=0:select_map(app.goal)
    Input.mouse_mode=Input.MOUSE_MODE_CAPTURED if panel=="" else Input.MOUSE_MODE_VISIBLE
    queue_redraw()

func pointer(p: Vector2,clicked: bool):
    if clicked and panel in ["menu","graphics"] and graphics_shortcut.has_point(p):
        if panel=="menu":app.choose(3)
        else:set_panel(graphics_back)
        return
    if panel=="map":
        if not clicked:return
        var near=13.
        var pick=-1
        for hit in hits:
            if hit[0] is Vector2:
                var d=hit[0].distance_to(p)
                if d<near:
                    near=d
                    pick=hit[1]
            elif hit[0].has_point(p):
                match hit[1]:
                    "group":map_group(hit[2])
                    "row":select_map(hit[2])
                    "go":app.choose(selected)
                    "goal":app.mark_destination()
                    "zoom":zoom_map(hit[2])
                    "back":set_panel(back_panel)
                return
        if pick>=0:
            if pick not in entries:map_group(1)
            select_map(pick)
        return
    for i in targets.size():
        if targets[i].has_point(p):
            selected=i
            if clicked:
                if panel=="graphics" and i<3:app.graphics.adjust(i,-1 if p.x<targets[i].get_center().x else 1)
                else:app.choose(i)
            queue_redraw()
            break

func _process(dt):
    notice_left=maxf(0,notice_left-dt)
    weather_phase+=dt
    if panel in ["","map","loading","menu","graphics"]:queue_redraw()

func map_group(index:int):
    group=posmod(index,GROUPS.size())
    entries.clear()
    if group==0:entries.assign(range(app.TOURS))
    else:
        for i in app.amap_markers.size():
            var cat=app.amap_markers[i].category
            var section=2 if cat=="campus-building" else 3 if cat=="dorm" else 4
            if group==1 or group==section:entries.append(app.TOURS+i)
    select_map(entries[0])

func select_map(index:int):
    selected=index
    focus=pin(index)
    queue_redraw()

func pin(index:int) -> Vector2:
    if index<app.TOURS:
        var p=app.PLACES[index]
        return Vector2(p[1],p[2])
    var m=app.amap_markers[index-app.TOURS].model
    return Vector2(m[0],m[1])

func zoom_map(step:int):
    zoom=clampi(zoom+step,0,3)
    queue_redraw()

func scroll_map(step:int,mouse:=Vector2(-1,-1)):
    if plot.has_point(mouse):
        if step<0:focus=view.position+view.size*(mouse-plot.position)/plot.size
        zoom_map(-step)
    else:select_map(entries[posmod(entries.find(selected)+step,entries.size())])

func map_offset(offset: Vector2) -> Vector2:
    return offset.rotated(app.camera.rotation.y)

func goal_delta() -> Vector2:
    var point=app.PLACES[app.goal]
    var eye=app.flight if app.flying else app.feet
    return Vector2(point[1]-eye.x,point[2]-eye.z)

func plate(rect: Rect2,color: Color,radius:=14):
    var style=StyleBoxFlat.new()
    style.bg_color=color
    style.set_corner_radius_all(radius)
    draw_style_box(style,rect)

func draw_settings(w,h):
    var g=app.graphics
    var x=round((w-1040.)*.5)
    var y=round((h-640.)*.5)
    block(0,0,w,h,Color("031316ac"))
    plate(Rect2(x,y,1040,640),Color("f6f5ed"),24)
    word(x+46,y+68,"画质与帧率",34,DEEP,SERIF)
    word(x+880,y+64,"Esc   返回",18,DEEP)
    graphics_shortcut=Rect2(x+850,y+28,164,59)
    block(x+44,y+94,952,1,Color("c9d7ce"))
    plate(Rect2(x+44,y+123,440,428),Color("103e40"),18)
    word(x+74,y+168,"本机推荐",19,Color("ccece0"))
    var target="检测中" if g.measuring else "%d FPS"%g.recommended
    word(x+70,y+240,target,54,GOLD,SANS)
    word(x+76,y+282,g.PROFILES[g.profile]+"    /    %d × %d    /    %d Hz"%[g.pixels.x,g.pixels.y,g.hz],18,IVORY)
    block(x+74,y+309,380,1,Color("578381"))
    var values=[g.model,g.gpu,g.cpu,"系统可用内存   %.1f GiB"%g.ram]
    for j in values.size():
        var fs=mini(18,floori(18.*380./maxf(1.,SANS.get_string_size(values[j],HORIZONTAL_ALIGNMENT_LEFT,-1,18).x)))
        word(x+74,y+340+j*35,values[j],fs,IVORY)
    var note="按当前画面实测，预留复杂场景余量"
    if g.measuring:note="正在采样当前场景，请保持窗口在前台"
    elif g.sample_fps==0:note="根据硬件预估，可重新检测当前场景"
    word(x+74,y+493,note,16,Color("adcec7"))
    var fps=Engine.get_frames_per_second()
    word(x+74,y+524,"当前   %d FPS      /      3D 渲染比例   %d%%"%[fps,roundi(get_viewport().scaling_3d_scale*100)],16,Color("adcec7"))
    var limit_text="自动" if g.limit==0 else "不限制" if g.CAPS[g.limit]==0 else "%d FPS"%g.CAPS[g.limit]
    var right=[g.MODES[g.mode],limit_text,"开启" if g.show_fps else "关闭"]
    for i in g.OPTIONS.size():
        var rect=Rect2(x+518,y+123+i*73,478,62)
        targets.append(rect)
        var row=rect.position.y
        plate(rect,Color("ffe08d") if selected==i else Color("e8eee8"),12)
        word(x+542,row+39,g.OPTIONS[i],20,DEEP)
        if i<3:
            word(x+760,row+38,"‹",28,DEEP)
            word(x+960,row+38,"›",28,DEEP)
            word(x+870-SANS.get_string_size(right[i],HORIZONTAL_ALIGNMENT_LEFT,-1,19).x*.5,row+39,right[i],19,DEEP)
        else:word(x+919,row+39,"Enter",16,Color("2a5651"))
    word(x+46,y+601,"↑ ↓   选择      ← →   调整      Enter   确认      F3   性能显示",17,DEEP)
    word(x+810,y+601,"设置自动保存在本机",16,Color("486963"))

func _draw():
    targets.clear()
    var w=size.x
    var h=size.y
    if panel=="loading":
        block(0,0,w,h,DEEP)
        seal(w*.5-27,h*.49,1.1)
        word(w*.5-66,h*.49+71,"湖  畔  ·  仰  恩",24,IVORY,SERIF)
        word(w*.5-57,h*.49+120,"正在载入校园",18,HINT)
        block(w*.5-130,h*.49+147,260,2,Color("305153"))
        block(w*.5-130,h*.49+147,260*app.progress,2,GOLD)
        return
    if panel=="menu":
        draw_texture_rect(fade_tex,Rect2(0,0,w,h),false)
        draw_texture_rect(halo,Rect2(0,h*.74,w,h*.26),false,Color(1,1,1,.67))
        var pulse=.5+.5*sin(weather_phase*1.7)
        var x=round(w*.079)
        seal(x,90,.76)
        word(x+58,87,"仰 恩 大 学",19,IVORY)
        block(x+178,71,1,17,Color("d1c8a982"))
        word(x+198,86,"YANG-EN UNIVERSITY",14,Color("f7edd5ce"))
        word(x-6,h*.354,"湖 畔",116,IVORY,SERIF)
        word(x+288,h*.354,"仰恩",58,GOLD,SERIF)
        block(x+4,h*.416-6,55+12*pulse,3,GOLD)
        word(x+85,h*.416,"校园漫游     /     "+("吉龙楼前  ·  雨后" if not app.started else app.place_name()),20,GOLD)
        var labels=["继续漫游" if app.started else "开始漫游","选择地点","操作说明","画质与帧率","退出游戏"]
        for i in labels.size():
            var y=h*.545+i*59
            var hot=i==selected
            targets.append(Rect2(x-5,y-32,272,52))
            if hot:
                plate(Rect2(x-5,y-32,272,52),Color("ffe18a"),9)
                draw_polyline(PackedVector2Array([Vector2(x+224,y-12),Vector2(x+231,y-5),Vector2(x+224,y+2)]),DEEP,1.8,true)
            word(x+19,y+2,labels[i],23,DEEP if hot else IVORY)
        var g=app.graphics
        var mode_text="正在检测渲染速度" if g.measuring else g.PROFILES[g.profile]+"    ·    "+("不限制帧率" if g.cap==0 else "%d FPS"%g.cap)
        var badge="F2    "+mode_text
        var pad=SANS.get_string_size(badge,HORIZONTAL_ALIGNMENT_LEFT,-1,17).x+42
        graphics_shortcut=Rect2(w-pad-55,48,pad,46)
        plate(graphics_shortcut,Color("09232cd6"),22)
        word(w-pad-34,78,badge,17,GOLD)
        word(x,h-43,"WINDOWS     /     离线体验版     0.11",14,Color("ffffffb2"))
        word(w-232,h-43,"↑  ↓    选择       Enter    确认",16,IVORY)
        return
    if panel=="graphics":
        draw_settings(w,h)
        return
    if panel=="help":
        block(0,0,w,h,Color("051819da"))
        var x=w*.5-420
        word(x,140,"操作说明",44,IVORY,SERIF)
        word(x,184,"按 Esc 返回",18,GOLD)
        var rows=[["W A S D","移动 / 驾驶"],["Alt  /  Shift","慢走 / 加速"],["空格","跳跃 / 手刹"],["E  /  J","上下车 / 手动叮叮车"],["O","乘坐有司机的叮叮车"],["G  /  L","招手或鸣笛 / 车灯"],["鼠标右键","近景观察"],["滚轮  /  Z","远近 / 切换肩侧"],["V  /  Q","切换人称 / 回望"],["F","航拍或落地"],["空格 / Ctrl","航拍升降"],["M  /  N","地图 / 手机"],["T  /  Y","时段 / 天气"],["C  /  H","截图 / 隐藏界面"],["I  /  R","参观 / 回出发点"]]
        for i in rows.size():
            var a=x+floori(i/7.0)*458
            var b=265+i%7*61
            block(a,b-35,367,1,Color("aac8b843"))
            word(a,b,rows[i][0],20,GOLD)
            word(a+147,b,rows[i][1],20)
        word(x,716,"手柄   左摇杆转向    右摇杆观察    RT / LT 油门与制动    Y 上下车    LB 叮叮车    十字键右 找车",17,GOLD)
        word(x,754,"按 K 到小车旁，按 E 上车。踏板车骑满 10 米触发追逐，甩开 30 米即成功。",19)
        word(x,786,"校园行人会沿路线行走、停留、摆臂并观察靠近的角色。角色  lanlanyangyang  ·  CC BY-NC 4.0      /      音轨  dsh-naiwa",16,HINT)
        return
    if panel=="map":
        hits.clear()
        block(0,0,w,h,Color("04141bbc"))
        var x=(w-1416)*.5
        var y=(h-784)*.5
        plate(Rect2(x-20,y,1456,784),Color("f6f5ee"),24)
        word(x+6,y+57,"校园地图",34,DEEP,SERIF)
        word(x+186,y+54,"仰恩大学     /     高德工作地图",17,Color("436361"))
        word(x+760,y+53,"←  →   分类       ↑  ↓   选择       滚轮   缩放地图或翻阅列表",16,Color("436361"))
        word(x+1318,y+53,"Esc   返回",17,DEEP)
        hits.append([Rect2(x+1300,y+12,120,55),"back"])
        block(x,y+80,1416,1,Color("c9d7ce"))
        plot=Rect2(x+352,y+98,1065,659)
        var extent=WORLD/pow(1.75,zoom)
        view=Rect2((focus-extent*.5).clamp(Vector2.ZERO,WORLD-extent),extent)
        draw_texture_rect_region(MAP,plot,view)
        var scale2=plot.size/view.size
        var eye=app.flight if app.flying else app.feet
        var origin=Vector2(eye.x,eye.z)
        var pos=plot.position+(origin-view.position)*scale2
        if app.ride.route.size()>1:
            var route_line:=PackedVector2Array()
            for i in range(0,app.ride.route.size(),12):
                var route_point=app.ride.route[i]
                route_line.append(plot.position+(Vector2(route_point.x,route_point.z)-view.position)*scale2)
            draw_polyline(route_line,Color("52e6d4b8"),3.,true)
        var current=entries.find(selected)
        for j in GROUPS.size():
            var tab=Rect2(x+3+j*67,y+99,62,35)
            hits.append([tab,"group",j])
            if j==group:plate(tab,DEEP,10)
            word(tab.position.x+14,y+123,GROUPS[j],17,IVORY if group==j else Color("365552"))
        var start=clampi(current-4,0,maxi(0,entries.size()-9))
        for j in range(start,mini(start+9,entries.size())):
            var i=entries[j]
            var p=app.PLACES[i]
            var row=y+150+(j-start)*53
            var rect=Rect2(x+2,row,328,49)
            hits.append([rect,"row",i])
            if i==selected:plate(rect,Color("ffe08d"),11)
            else:block(x+10,row+49,310,1,Color("d7e0d6"))
            var sym=Vector2(x+25,row+24)
            draw_arc(sym,8.,0.,TAU,24,Color("1f7770"),2,true)
            draw_circle(sym,4.,Color("1f7770") if i!=app.goal else Color("d7791c"))
            var fs=15 if p[0].length()>10 else 18
            word(x+49,row+31,p[0],fs,DEEP)
            if app.started:
                var dist=origin.distance_to(Vector2(p[1],p[2]))
                var meters="%.0f m"%dist if dist<1000 else "%.1f km"%(dist/1000.)
                word(x+317-SANS.get_string_size(meters,HORIZONTAL_ALIGNMENT_LEFT,-1,14).x,row+29,meters,14,Color("436361"))
        var loc=app.PLACES[selected]
        word(x+9,y+660,loc[0],17 if loc[0].length()>10 else 21,DEEP)
        var num="%02d / %02d"%[current+1,entries.size()]
        word(x+254,y+658,num,14,Color("457578"))
        var info="航拍视角" if loc[5]>0 else "步行出发点"
        if selected>=app.TOURS:
            var geo=app.amap_markers[selected-app.TOURS].gcj
            info="高德   %.6f° E     %.6f° N"%[geo[0],geo[1]]
        word(x+10,y+688,info,15,Color("476b67"))
        if app.started:
            var mark=Rect2(x+2,y+708,150,49)
            plate(mark,Color("ffe08d"),10)
            hits.append([mark,"goal"])
            word(x+23,y+739,"G   取消标记" if app.goal==selected else "G   标记导航",18,DEEP)
        var go=Rect2(x+(163 if app.started else 2),y+708,167 if app.started else 328,49)
        hits.append([go,"go"])
        plate(go,Color("096b65"),10)
        word(go.get_center().x-64,y+739,"Enter   快速前往",17,IVORY)
        var spot=plot.position+(pin(selected)-view.position)*scale2
        var active=plot.grow(-8)
        if app.started and app.goal>=0:
            var dest=pos+goal_delta()*scale2
            var line=Geometry2D.intersect_polyline_with_polygon(PackedVector2Array([pos,dest]),PackedVector2Array([plot.position,Vector2(plot.end.x,plot.position.y),plot.end,Vector2(plot.position.x,plot.end.y)]))
            for seg in line:
                if seg.size()>1:draw_dashed_line(seg[0],seg[-1],GOLD,3,7)
            if active.has_point(dest):draw_arc(dest,11,0,TAU,32,GOLD,3,true)
        for i in range(app.TOURS,app.PLACES.size()):
            var at=plot.position+(pin(i)-view.position)*scale2
            if not active.has_point(at) or (group>1 and not entries.has(i)):continue
            hits.append([at,i])
            var cat=app.amap_markers[i-app.TOURS].category
            var fill=GOLD if cat=="campus-building" else Color("aaf8de") if cat=="dorm" else IVORY
            draw_circle(at,6 if zoom>0 else 5,DEEP)
            draw_circle(at,4 if zoom>0 else 3.3,fill)
        if group==0:
            for i in app.TOURS:
                var at=plot.position+(pin(i)-view.position)*scale2
                if not active.has_point(at):continue
                hits.push_front([at,i])
                draw_circle(at,8,DEEP)
                draw_circle(at,5,Color("ffb34a"))
        var occupied=[]
        if app.started:occupied.append(Rect2(pos-Vector2(18,18),Vector2(36,36)))
        if active.has_point(spot):
            var title=loc[0]
            var tw=SANS.get_string_size(title,HORIZONTAL_ALIGNMENT_LEFT,-1,18).x+32
            var label=Rect2(clampf(spot.x-tw*.5,plot.position.x+6,plot.end.x-tw-6),spot.y-61 if spot.y>plot.position.y+111 else spot.y+19,tw,36)
            occupied.append(label.grow(5))
            draw_circle(spot,12.,DEEP)
            draw_circle(spot,8.,GOLD)
            draw_circle(spot,3.,DEEP)
            draw_line(spot,label.get_center(),GOLD,2.)
            plate(label,Color("ffe08d"),10)
            word(label.position.x+16,label.position.y+24,title,18,DEEP)
        var key_rows=[64,65,63,66,69,71,2,4,52,10,26,30,59,62]
        for j in app.amap_markers.size():
            var m=app.amap_markers[j]
            var index=j+app.TOURS
            if index==selected or (zoom==0 and not key_rows.has(int(m.sourceRow))):continue
            if group>1 and not entries.has(index):continue
            var at=plot.position+(pin(index)-view.position)*scale2
            if not active.has_point(at) or at.distance_to(spot)<17:continue
            var tw=SANS.get_string_size(m.name,HORIZONTAL_ALIGNMENT_LEFT,-1,14).x+16
            var box=Rect2(at.x+8,at.y-12,tw,24)
            if not plot.grow(-5).encloses(box) or box.position.y<plot.position.y+44:continue
            if box.end.x>plot.end.x-90 and box.position.y<plot.position.y+207:continue
            var clear=true
            for other in occupied:
                if other.intersects(box):
                    clear=false
                    break
            if clear:
                occupied.append(box.grow(3))
                hits.append([box,"row",index])
                plate(box,Color("092b32db"),6)
                word(box.position.x+8,box.position.y+17,m.name,14,IVORY)
        if app.started and active.has_point(pos):
            var heading=Vector2.UP.rotated(-app.camera.rotation.y)
            draw_circle(pos,11,DEEP)
            draw_colored_polygon(PackedVector2Array([pos+heading*16,pos+heading.rotated(2.42)*10,pos+heading.rotated(-2.42)*10]),Color("74ffe9"))
        var compass=plot.position+Vector2(plot.size.x-48,51)
        draw_circle(compass,34,Color("09242ae8"))
        var n=app.north
        draw_colored_polygon(PackedVector2Array([compass+n*20,compass+n.rotated(2.55)*10,compass,compass+n.rotated(-2.55)*10]),GOLD)
        word(compass.x+n.x*26-5,compass.y+n.y*26+5,"N",14,IVORY)
        for j in 2:
            var zbtn=Rect2(compass.x-21,compass.y+45+46*j,42,41)
            hits.append([zbtn,"zoom",1 if j==0 else -1])
            plate(zbtn,Color("09242ae8"),10)
            word(zbtn.position.x+11,zbtn.position.y+29,"＋" if j==0 else "－",21,IVORY)
        var legend=plot.position+Vector2(15,12)
        plate(Rect2(legend,Vector2(233,34)),Color("092b32e8"),11)
        for j in 3:
            var c=legend+Vector2(16+75*j,17)
            draw_circle(c,4,[GOLD,Color("aaf8de"),IVORY][j])
            word(c.x+10,c.y+5,["楼宇","宿舍","生活"][j],15)
        var mark_at=plot.position+Vector2(18,plot.size.y-24)
        var length_m=[200,100,50,25][zoom]
        plate(Rect2(mark_at.x-7,mark_at.y-30,132,47),Color("072733c9"),8)
        word(mark_at.x+4,mark_at.y-9,str(length_m)+" m",14)
        draw_line(mark_at,mark_at+Vector2.RIGHT*length_m*scale2.x,IVORY,3)
        return
    if panel=="phone":
        block(0,0,w,h,Color("04141992"))
        var x=round(w*.5-219)
        var y=round(h*.5-340)
        plate(Rect2(x-5,y-5,448,690),Color("123337"),36)
        plate(Rect2(x,y,438,680),Color("f1f3ed"),31)
        word(x+28,y+53,"校园手机",28,DEEP,SERIF)
        word(x+318,y+50,"N   关闭",17,Color("527070"))
        plate(Rect2(x+22,y+80,394,128),Color("086866"))
        word(x+46,y+124,app.place_name(),23,IVORY)
        word(x+46,y+163,app.land.TIME_NAMES[app.land.hour]+"  ·  "+app.weather.label(),18,IVORY)
        word(x+288,y+163,"%02d / %d"%[app.visited.size(),app.PLACES.size()],19,GOLD)
        plate(Rect2(x+22,y+220,394,45),Color("ffe299"),10)
        var task="按 M 打开地图，选中地点后按 G 标记"
        if app.goal>=0:task=app.PLACES[app.goal][0]+"     %.0f 米"%goal_delta().length()
        word(x+38,y+249,task,17,DEEP)
        var names=["校园地图","切换时段","切换天气","下车" if app.ride.on_bike else "开小车" if app.ride.nearby(app.feet) else "骑车","切换视角","保存画面","声音开关","自由航拍","楼内参观","下车" if app.ride.on_bike else "叮叮车","找小车","航拍巡游"]
        for i in names.size():
            var xx=x+22+(i%3)*134
            var yy=y+278+floori(i/3.)*89
            var rect=Rect2(xx,yy,126,81)
            targets.append(rect)
            plate(rect,Color("d8ede6") if selected==i else Color("fcfdf9"))
            var key=OS.get_keycode_string(app.PHONE_KEYS[i])
            word(xx+63-SANS.get_string_size(key,HORIZONTAL_ALIGNMENT_LEFT,-1,23).x*.5,yy+32,key,23,Color("0b7169"))
            word(xx+63-SANS.get_string_size(names[i],HORIZONTAL_ALIGNMENT_LEFT,-1,17).x*.5,yy+62,names[i],17,DEEP)
        block(x+163,y+648,112,5,Color("204748"))
        return
    if clean:return
    if panel=="room":
        var room=app.halls.rooms[app.halls.index]
        plate(Rect2(36,34,402,76),Color("09232ce5"))
        word(57,65,room[0]+"    "+room[1],21,IVORY)
        word(57,92,"自由参观     /     %03d   —   %03d"%[app.halls.index+1,app.halls.rooms.size()],15,GOLD)
        plate(Rect2(w*.5-428,h-85,856,54),Color("09232ce5"))
        word(w*.5-400,h-51,"↑ ↓  楼栋      ← →  房间      WASD  移动      空格 / Ctrl  升降      H  隐藏      I  返回校园",18)
        return
    draw_texture_rect(vignette,Rect2(0,0,w,203),false)
    draw_texture_rect(halo,Rect2(0,h-166,w,166),false)
    var r=app.ride
    var objective="按 M 选择地点，按 G 标记"
    var task="漫游仰恩"
    if app.goal>=0:
        var place=app.PLACES[app.goal]
        task=place[0]
        var distance_text="%.0f 米"%goal_delta().length()
        objective="距目的地  "+distance_text
        var altitude=place[5] if place[5]>0 else app.land.ground(place[1],place[2])+2.6
        var world_target=Vector3(place[1],altitude,place[2])
        if not app.camera.is_position_behind(world_target):
            var mark=app.camera.unproject_position(world_target)
            if not app.first and not app.flying and absf(mark.x-w*.5)<110:
                mark.y=minf(mark.y,h*.34)
            var caption=task+"    "+distance_text
            var width=SANS.get_string_size(caption,HORIZONTAL_ALIGNMENT_LEFT,-1,17).x+32
            if Rect2(width*.5,184,w-width,h-365).has_point(mark):
                plate(Rect2(mark.x-width*.5,mark.y-64,width,36),Color("09232ce5"),16)
                word(mark.x-width*.5+16,mark.y-40,caption,17,GOLD)
                var diamond=PackedVector2Array([mark+Vector2.UP*13,mark+Vector2.RIGHT*11,mark+Vector2.DOWN*13,mark+Vector2.LEFT*11,mark+Vector2.UP*13])
                draw_polyline(diamond,DEEP,6.,true)
                draw_polyline(diamond,GOLD,3.,true)
    if r.phase=="ride":objective="再骑 %.0f 米开始追逐"%maxf(0,10-r.distance)
    if r.phase=="bus":task="校园叮叮车"; objective=r.passenger_status()
    if r.phase=="chase":objective="与保安拉开距离     %.1f / 30 米"%r.gap
    if r.phase=="won":objective="已甩开保安，挑战成功"
    if r.phase=="caught":objective="被追上了，按空格继续"
    if r.phase not in ["foot","shuttle","bus"]:task="骑行挑战"
    if r.phase=="shuttle":
        if app.goal<0:
            task=r.vehicle.title
            objective="已行驶  %.0f 米     自由驾驶"%r.distance
    if r.transfer!=0:objective="正在上车" if r.transfer>0 else "正在下车"
    elif r.drive.stopping:objective="正在减速停车"
    plate(Rect2(35,32,324,92),Color("09232cd9"),17)
    draw_arc(Vector2(61,61),8,0,TAU,32,GOLD,2,true)
    draw_circle(Vector2(61,61),3,GOLD)
    word(83,69,task,18 if task.length()>11 else 21,IVORY)
    word(56,101,objective,17,Color("ddede9"))
    var status=app.land.TIME_NAMES[app.land.hour]+"    ·    "+app.weather.label()
    plate(Rect2(w-207,32,170,48),Color("09232cd9"),24)
    word(w-185,63,status,18,GOLD)
    if app.graphics.show_fps:
        var fps=Engine.get_frames_per_second()
        var perf="%d FPS    %.1f ms   ·   "%[fps,1000./maxf(1.,fps)]+app.graphics.PROFILES[app.graphics.profile]
        plate(Rect2(w-267,91,230,41),Color("09232cd9"),18)
        word(w-249,118,perf,16,Color("bbf4d8"))
    if notice_left>0:
        var width=SANS.get_string_size(notice,HORIZONTAL_ALIGNMENT_LEFT,-1,19).x+58
        plate(Rect2((w-width)*.5,40,width,49),Color("09242ae3"),24)
        word((w-width)*.5+29,72,notice,19,GOLD)
    var center=Vector2(148,h-158)
    var eye=app.flight if app.flying else app.feet
    var origin=Vector2(eye.x,eye.z)
    var world=Vector2(2360,1460)
    var metres=clampf(111.+maxf(eye.y-25.,0.),111.,534.) if app.flying else 111.
    var poly=PackedVector2Array()
    var uv=PackedVector2Array()
    for i in 96:
        var radial=Vector2.RIGHT.rotated(TAU*i/96.)
        poly.append(center+radial*100.)
        uv.append((origin+radial.rotated(-app.camera.rotation.y)*metres)/world)
    draw_circle(center,108,Color("09232ce8"))
    draw_colored_polygon(poly,Color("f2ffff"),uv,MAP)
    draw_arc(center,102,0,TAU,100,IVORY,3,true)
    draw_arc(center,97,0,TAU,100,Color("094854ad"),2,true)
    for i in 16:
        var v=map_offset(Vector2.UP.rotated(TAU*i/16.))
        draw_line(center+v*92.,center+v*99.,IVORY if i%4==0 else Color("ffffff93"),2.)
    for marker in app.amap_markers:
        var marker_model=marker["model"]
        var marker_offset=Vector2(float(marker_model[0])-origin.x,float(marker_model[1])-origin.y)
        if marker_offset.length()>metres*.9: continue
        var dot=center+map_offset(marker_offset)*100./metres
        draw_circle(dot,5,DEEP)
        draw_circle(dot,3.3,GOLD if marker.category=="campus-building" else IVORY)
    var north=center+map_offset(app.north)*94.
    draw_circle(north,13,DEEP)
    word(north.x-6,north.y+6,"N",16,GOLD)
    if app.goal>=0:
        var target=center+map_offset(goal_delta()*100./metres).limit_length(84)
        draw_dashed_line(center,target,Color("fff4c7"),2.5,5.)
        draw_circle(target,9,DEEP)
        draw_circle(target,6,GOLD)
    if r.phase=="chase":
        var offset=Vector2(r.guard.position.x,r.guard.position.z)-origin
        draw_circle(center+map_offset(offset)*100./metres,6,Color("f14637"))
    for car in r.cars:
        if car==r.vehicle:continue
        var delta_pos=Vector2(car.position.x,car.position.z)-origin
        if delta_pos.length()>metres*.91 or delta_pos.length()<3.:continue
        var car_dot=center+map_offset(delta_pos)*100./metres
        draw_circle(car_dot,9,DEEP)
        word(car_dot.x-5,car_dot.y+5,"P",14,Color("9df4da"))
    if r.parked and not app.flying:
        var offset=Vector2(r.bike.position.x,r.bike.position.z)-origin
        if offset.length()<metres*.91:
            var dot=center+map_offset(offset)*100./metres
            if offset.length()>14.:
                draw_circle(dot,10,DEEP)
                word(dot.x-5,dot.y+5,"P",14,GOLD)
    draw_circle(center,14,DEEP)
    var arrow=PackedVector2Array()
    for v in [Vector2(0,-12),Vector2(-8,8),Vector2(0,4),Vector2(8,8)]:
        arrow.append(center+(map_offset(v.rotated(-app.facing)) if not app.flying else v))
    draw_colored_polygon(arrow,Color("a7fff0"))
    var label=app.place_name()
    var label_width=SANS.get_string_size(label,HORIZONTAL_ALIGNMENT_LEFT,-1,16).x+34
    plate(Rect2(center.x-label_width*.5,h-54,label_width,32),Color("09232ce8"),14)
    word(center.x-label_width*.5+17,h-32,label,16)
    if r.on_bike:
        var drive=r.drive
        var ratio=clampf(absf(app.speed)/(18.8 if drive.sedan else 10.8 if drive.shuttle else 14.6),0.,1.)
        plate(Rect2(w-235,h-176,198,94),Color("09232ce8"),17)
        var gear="R" if app.speed<-.08 else "D" if app.speed>.08 else "P"
        var accent=Color("ff9477") if drive.braking else GOLD
        plate(Rect2(w-217,h-152,34,34),accent,9)
        word(w-208,h-128,gear,19,DEEP)
        word(w-168,h-124,"%02d"%roundi(absf(app.speed)*3.6),37,IVORY)
        word(w-109,h-125,"km/h",17,Color("b6d8d7"))
        for i in 19:
            block(w-216+i*8.4,h-105,6.,6.,accent if ratio*19.>i else Color("385159"))
    elif app.energy<.999 and not app.flying:
        plate(Rect2(w-212,h-119,170,9),DEEP,4)
        plate(Rect2(w-212,h-119,170*app.energy,9),Color("8ce7cd"),4)
    if not app.flying and r.phase!="caught" and r.transfer==0 and not r.drive.stopping:
        var options=[["Y" if app.pad_active else "E","下车" if r.on_bike else "开小车" if r.nearby(app.feet) else "踏板车"]]
        if not r.on_bike:
            options.append(["LB" if app.pad_active else "J","叮叮车"])
            options.append(["→" if app.pad_active else "K","找小车"])
        var left=w*.5-66*options.size()
        plate(Rect2(left,h-103,132*options.size(),48),Color("09232cde"),14)
        for o in options:
            plate(Rect2(left+13,h-93,31,28),GOLD,7)
            word(left+(17 if o[0].length()>1 else 23),h-73,o[0],16,DEEP)
            word(left+54,h-72,o[1],18)
            left+=132
    var hints="Shift  加速     G  招手     V  视角     M  地图     N  手机"
    if app.flying:hints="空格  上升     Ctrl  下降     P  下一站     F  落地     M  地图"
    elif r.passenger:hints="O  查看线路     E  下车     Q  回望     V  视角"
    elif r.on_bike:hints="W S  油门 / 倒车     空格  手刹     G  鸣笛     Q  回望     V  视角"
    if app.pad_active and not app.flying:
        hints="RT / LT  油门 / 倒车     X  手刹     B  回望     R3  视角" if r.on_bike else "A  加速     X  跳跃     B  回望     按下右摇杆  切换视角"
    word(w-38-SANS.get_string_size(hints,HORIZONTAL_ALIGNMENT_LEFT,-1,17).x,h-35,hints,17)
