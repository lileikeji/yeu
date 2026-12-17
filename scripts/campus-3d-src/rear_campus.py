"""第十轮。以 C43 跑道长轴为基准，A1、A3、A4、C2、C9、C30 及反向沙盘交叉核对。"""
import json
import numpy as np

from campus_pack import Mesh, transform, replace, unpack
from rear_pair import build_pair
from rear_hall import build_hall
from rear_wings import three_storeys


def floor(m,x,X,d,D,z=-2.56):
    m.walk((x,d,z),(X,d,z),(X,D,z),(x,D,z))


def jilong(m, template):
    # 吉龙校内一侧的平顶红砖楼翼和楼梯塔。两栋湖侧配楼另用 25、26 号原件。
    brick = (172,80,62,12)
    red = (149,62,48,12)
    light = (226,211,192,0)
    stone = (169,171,164,9)
    steel = (86,87,81,6)
    glass = (62,85,94,7)
    b = m.box
    v,c,t = template
    for left,right in ((-32.0,-11.0),(14.0,33.0)):
        b(left,right,-15.3,-6.65,15.9,32.72,brick)
        floor(m,left,right,-15.32,-6.65)
        b(left-.1,right+.1,-15.43,-6.52,32.72,32.93,light)
        b(left,right,-15.3,-6.65,32.93,33.02,stone)
        for d in (-15.19,-6.76):
            b(left,right,d-.11,d+.11,33.02,33.52,red)
            b(left-.05,right+.05,d-.16,d+.16,33.52,33.61,light)
            for j in range(12):
                x=left+.16+(right-left-.32)*j/11
                b(x-.032,x+.032,d-.032,d+.032,33.6,34.02,steel)
            b(left,right,d-.035,d+.035,34,34.05,steel)
        for x in (left,right):
            b(x-.1,x+.1,-15.35,-6.65,32.98,33.54,red)
            b(x-.14,x+.14,-15.4,-6.6,33.54,33.61,light)
        for k in range(6):
            x=left+(k+.5)*(right-left)/6
            b(x-1.51,x-1.40,-15.43,-15.29,16,32.75,red)
            for j in range(5):
                z=16+j*3.31
                n=len(m.vertices)
                for u,y,h in v:
                    m.vertices.append((x-(u-12.43)*.8,y+6.49-15.32,z+(h-.58)*.87))
                m.faces.extend(t+n)
                m.tones.extend(map(tuple,c))
        for j in range(5):
            z=16.28+j*3.31
            b(left,right,-15.42,-15.28,z,z+.13,red)
            for x in (left,right):
                for d in (-13.55,-11.1,-8.65):
                    b(x-.02,x+.02,d-.72,d+.72,z+.81,z+2.44,glass)
                    b(x-.1,x+.1,d-.8,d+.8,z+.72,z+.82,light)
                    b(x-.05,x+.05,d-.026,d+.026,z+.8,z+2.44,steel)
    # A4 中带琉璃小檐的楼梯塔为原件，朝校内。C30 湖侧中央为浅石门廊。
    floor(m,-3.43,3.43,-11.22,-7.18)
    for x in (-6.7,-2.3,2.3,6.7):
        b(x-.24,x+.24,9.38,9.86,16.1,19.65,light)
    for x in (-4.5,0,4.5):
        b(x-1.94,x+1.94,7.14,7.25,16.52,19.51,glass)
        for i in (-1.94,-.97,0,.97,1.94):
            b(x+i-.043,x+i+.043,7.22,7.32,16.52,19.51,steel)
    b(-7.1,7.1,7.03,10.2,19.51,20.27,light)
    b(-7.1,7.1,7.08,9.99,16.05,16.58,stone)
    floor(m,-7.1,7.1,7.24,9.99,16.58)
    for i in range(3):
        d=9.99+i*.38
        b(-7.1,7.1,d,d+.38,16.05,16.45-.13*i,stone)
        floor(m,-7.1,7.1,d,d+.38,16.45-.13*i)
    for x in (-6.7,-2.3,2.3,6.7):
        floor(m,x-.27,x+.27,9.35,9.89)
    for left,right in ((-32,-24.35),(24.35,33)):
        for j in range(5):
            for x in (left+1.93,right-1.93):
                z=17.02+3.31*j
                b(x-1.08,x+1.08,-6.65,-6.56,z,z+1.5,glass)
                b(x-.034,x+.034,-6.57,-6.5,z,z+1.5,steel)
                b(x-1.21,x+1.21,-6.68,-6.45,z-.12,z,light)
    b(-31,33,-18.6,-8.1,15.94,16.06,(184,182,173,9))
    b(-31,33,7.18,20.1,15.94,16.07,(184,182,173,9))
    b(-12,17,20.1,34,15.94,16.08,(184,182,173,9))
    floor(m,-28,31,12,20.1,16.07)
    floor(m,-9.4,13.6,20,33.5,16.08)
    # 湖向照片 C30 中石刻居两座配楼之间，原包的两行字整体迁移到石墙。
    b(-8.6,8.6,20,21.3,15.96,16.58,stone)
    b(-8.12,8.12,20.1,21.12,16.57,20.93,(180,173,155,9))
    b(-7.55,7.55,21.12,21.2,16.97,20.49,(204,201,188,9))
    b(-8.49,8.49,19.95,21.41,20.93,21.24,light)
    b(-8.14,8.14,21.3,22.35,16.02,16.66,(105,129,57,0))
    floor(m,-8.6,8.6,19.95,22.35)


def build(html, outside, landscape, f, template):
    shells = {r[0]:r for r in outside.header['uses']}
    details = {r[0]:r for r in landscape.header['uses']}
    old = []
    # 只释放旧楼座中的禁行格，保留已有地形、道路和场边高差。
    for k,w,back,front in ((103,16.81,7.15,9.55),(104,29.14,7.56,9.73),(94,31.7,11.6,11.6),
                            (99,27.9,18.9,24.9),(89,38.8,13.6,18.4),(90,17.31,9,11.82),
                            (92,17.31,9,11.82),(91,10.8,6.3,6.9),(93,10.8,6.3,6.9)):
        mesh = Mesh(shells[k][6])
        floor(mesh,-w,w,-back,front,16)
        old.append(mesh)

    def pose(u,v,angle):
        x,y,_=transform(np.array([u,-v,0]),f)
        return [round(x,4),round(y,4),16,angle]

    def move(k,owner,p,scale,keys=()):
        shells[k][1]=owner
        shells[k][6]=p+scale
        for key in keys:
            details[key][6]=p+scale

    ca=Mesh(pose(40,74.5,-67))
    cc=Mesh(pose(11,84,-70))
    admin=Mesh(pose(-31,99,-68))
    jl=Mesh(pose(-92,98,5))
    hall=Mesh(pose(-55.5,162,5))
    move(103,'changan',ca.pose,[.79,.81,1],(13,14))
    # C9 的长安楼是浅色墙面。保留原窗、门头、空调、网格和所有细节层级。
    n=outside.header['geo'][103][0]
    original=outside.palette[(190,103,77,12)]
    pale=outside.palette.setdefault((231,230,223,12),len(outside.palette))
    block=bytearray(outside.blocks[103])
    tones=np.frombuffer(block,np.uint8,n,6*n)
    tones[tones==original]=pale
    outside.blocks[103]=bytes(block)
    floor(ca,-12.92,12.92,-5.23,5.23)
    floor(ca,-2.1,2.1,5.23,7.01)
    outside.header['uses']=[r for r in outside.header['uses'] if r[0] not in (94,104)]
    landscape.header['uses']=[r for r in landscape.header['uses'] if r[0] not in (15,16,271,272,301,306)]
    build_pair(cc,admin,template)
    outside.append(cc,'22  长春楼 · 水平窗带与架空前楼','changchun')
    outside.append(admin,'23  旧区行政楼 · 三组叠檐','admin1')
    floor(cc,-13.55,13.55,-7.07,7.18)
    for d in (8.3,19.65):
        for x in (-11.4,-7.7,-3.9,3.9,7.7,11.4):
            floor(cc,x-.32,x+.32,d-.32,d+.32)
    floor(admin,-21.1,21.1,-9.55,9.98)
    for s in (-1,1):
        floor(admin,s*3.55-.45,s*3.55+.45,10.4,11.3)
    for k in range(3):
        floor(admin,-3,3,9.5+k/3,9.5+(k+1)/3,16.36-.12*k)

    # 保持原室内网格的米制坐标。模型和外壳共用原点及比例，室内反向变换窗外全景。
    scale=[.71,.71,.86]
    tower_pose=[*jl.pose[:3],jl.pose[3]-180]
    move(89,'jl',tower_pose,scale,(57,))
    data=json.loads(unpack(html,'model'))
    building=next(b for b in data['buildings'] if b['id']=='jl')
    building['pos']=[*jl.pose[:2],16+.72*scale[2],tower_pose[3]]
    building['siteScale']=scale
    html=replace(html,'model',json.dumps(data,ensure_ascii=False,separators=(',',':')).encode())
    floor(jl,-24.55,24.55,-7.98,7.23)
    jilong(jl,template)
    outside.append(jl,'吉龙楼 · 校内两翼、楼梯塔和校训墙','jl')
    for k,z in ((95,19.55),(96,17.91)):
        p=transform(np.array([0,-21.26,z-16]),jl.pose)
        move(k,'jl',[*p,2],[.77,.77,.77])
    three_storeys(outside,landscape)
    wings=[]
    for sign,k,name,keys in ((-1,90,'yangon',(5,6)),(1,92,'bangkok',(7,8))):
        # 两栋灰顶配楼和各自转入内院的短翼，均不与橙檐主体相连。
        p=transform(np.array([sign*28.8+2.4,-30.8,0]),jl.pose)
        wing=Mesh([*p,5])
        move(k,name,wing.pose,[.82,.8,1],keys)
        floor(wing,-13.81,13.81,-6.28,6.28)
        floor(wing,-2,2,6.28,8.17)
        p=transform(np.array([sign*15.8+2.4,-27.45,0]),jl.pose)
        elbow=Mesh([*p,5+sign*90])
        move(k+1,name,elbow.pose,[.72,.83,1])
        floor(elbow,-6.7,6.7,-3.88,4.1)
        wings.extend([wing,elbow])

    move(99,'hallold',hall.pose,[.88,.72,.82])
    p=transform(np.array([0,-23.8*.72,6*.82]),hall.pose)
    move(100,'hallold',[*p,0],[.88,.72,.82])
    floor(hall,-24.23,23.8,-13,13)
    build_hall(hall)
    outside.append(hall,'普照大礼堂 · 双坡屋面与短边门厅','hallold')

    roads=Mesh(f)
    paths(roads)
    landscape.append(roads,'旧区 · 礼堂前路、行政楼前坪与架空通道')
    trees=outside.header['trees']
    for _,_,items in trees:
        items[:]=[p for p in items if p[:2] not in ([1678.6,-544.86],[1715.51,-572.38])]
    conifers=next(items for k,_,items in trees if k==253)
    for i in range(35):
        u=35-2.67*i
        x,y,z=transform(np.array([u,-(50.65-.025*u),0]),f)
        conifers.append([round(x,2),round(y,2),z,i*71%360,1.02,1.02,.89+.05*(i%4)])
    # 实景 C2 与 A1 的三角草坪，两条低矮绿篱沿路，中央留空。
    shrubs=next(items for k,_,items in trees if k==242)
    for i in range(15):
        for u,v in ((-10-3.38*i,61.4+.11*i),(-12-3.12*i,71.8+1.29*i)):
            x,y,z=transform(np.array([u,-v,0]),f)
            shrubs.append([round(x,2),round(y,2),z,i*87%360,.26,.26,.28])

    # A1、A4 中吉龙湖向窗下和校内两翼前的绿篱，避开门廊及楼间通道。
    for i in range(8):
        for u,d in ((-23+i*1.85,11.85),(10+i*1.85,11.85),(-29+i*2.25,-17.1),(15+i*2.25,-17.1)):
            x,y,z=transform(np.array([u,-d,0]),jl.pose)
            shrubs.append([round(x,2),round(y,2),z,i*73%360,.25,.25,.23])
    grove=next(items for k,_,items in trees if k==240)
    for i,(u,v) in enumerate(((-37,133),(-34,142),(-31,150),(-29,161),(-27,170),
                               (-30,181),(-69,196),(-86,153),(-88,161),(-62,68),(-63,76))):
        x,y,z=transform(np.array([u,-v,0]),f)
        grove.append([round(x,2),round(y,2),z,i*57%360,.92,.92,1.1])

    # 非室内楼的地图标记、命中与镜头共同使用校正后的中心。保留原始接口的经纬度。
    for mesh,shot,view in ((ca,'1681,-481,24,-58,31,100',[24,-58,26,76]),
                           (cc,'1694,-526,24,-29,36,121',[24,-56,25,83]),
                           (admin,'1702,-602,24,8,28,121',[24,-55,24,85]),
                           (wings[0],'1671,-680,24,-11,24,91',[22,-16,30,83]),
                           (wings[2],'1738,-676,24,16,24,91',[22,20,30,83]),
                           (hall,'1783,-623,22,6,29,182',[24,-47,26,102])):
        token='['+shot+']'
        assert html.count(token)==1,shot
        html=html.replace(token,json.dumps(mesh.pose[:2]+view,separators=(',',':')))
    return html,old,[roads,ca,cc,admin,jl,*wings,hall]


def paths(m):
    asphalt=(145,145,139,9)
    edge=(213,211,193,9)
    def road(points,w,tone):
        p=np.array(points,dtype=float)
        vectors=np.diff(p,axis=0)
        normal=vectors[:,[1,0]]*[1,-1]/np.linalg.norm(vectors,axis=1)[:,None]
        mid=(normal[1:]+normal[:-1])*.5
        side=np.vstack((normal[0],mid/np.sum(mid**2,axis=1)[:,None],normal[-1]))
        for d,D,color,h in ((-w,w,tone,16.12),(-w-.16,-w,edge,16.14),(w,w+.16,edge,16.14)):
            a=p+side*d
            b=p+side*D
            for i in range(len(p)-1):
                q=[(*pt,h) for pt in (a[i],b[i],b[i+1],a[i+1])]
                m.quad(*q,color)
                m.walk(*q)
    road([(-75.5,58.3),(-65.2,107),(-60.88,134)],3.42,asphalt)
    road([(-65.9,124.2),(-81.9,166.4),(-86.4,201.1),(-61.6,236.7)],1.36,edge)
    road([(-61.9,101.2),(-57,97.8),(-13.5,74.5),(-4,57)],2.65,asphalt)
    road([(-4.1,56.75),(-2.6,69),(-6.2,86),(-1,100.3),(24.12,105)],1.29,edge)
    road([(26.7,61.4),(24,69.5),(26.5,71.8)],1.35,edge)
    road([(-1.7,58),(7.8,77.5)],1.66,edge)
