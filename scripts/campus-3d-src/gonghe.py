"""第九轮。仅改网页副本的外景与地面，不改原包室内、楼号或上传文件。"""
from math import atan2, cos, degrees, radians, sin
from pathlib import Path
import sys

import numpy as np

from campus_pack import Mesh, Pack, delta, replace, transform, unpack, update_grade
import field
import rear_campus


brick = (190,103,77,12)
base = (173,80,61,12)
cream = (244,239,224,0)
cap = (255,244,225,0)
steel = (89,100,107,6)
stone = (182,188,184,9)
glass = (65,99,120,7)
frame = (73,58,50,0)
paving = (201,196,183,9)


def wing(pose, template, front, rear, bays):
    # t 沿外廊走向，d 自栏板向教室。用两条基线约束折翼，保留校门、外侧道路和平台。
    mesh = Mesh(pose)
    box = mesh.box
    length = np.linalg.norm(np.subtract(*front))
    width = length / bays
    depth = 11.5
    def uv(t,d,z):
        a = np.array(front[0]) + np.subtract(front[1],front[0])*(t/length)
        b = np.array(rear[0]) + np.subtract(rear[1],rear[0])*(t/length)
        return (*list(a+(b-a)*(d/depth)),z)

    box(0,length,1.95,depth,15.28,27.54,brick)
    box(0,length,1.9,depth+.06,15.3,16.74,(148,142,124,0))
    mesh.walk(*(uv(t,d,-2.56) for t,d in [(0,0),(length,0),(length,depth),(0,depth)]))
    mesh.walk(*(uv(t,d,20.30) for t,d in [(.2,.25),(length-.2,.25),(length-.2,1.65),(.2,1.65)]))
    vertices, colors, faces = template
    for floor in range(3):
        h = 16.58 + 3.72*floor
        box(0,length,-.16,depth+.08,h-.24,h,base)
        box(0,length,-.20,depth+.13,h-.09,h,cream)
        box(0,length,depth,depth+.18,h+2.71,h+2.78,(212,197,171,0))
        for j in range(bays):
            t = j*width
            # 原楼 101 号网格中的三扇窗、窗台和带风扇的室外机，保留原有三角面。
            for outside in (False,True):
                end = 66 if outside and (j+floor)%3!=1 else 32
                offset = len(mesh.vertices)
                center = t + width*(.5 if outside else .628)
                for x,y,z in vertices[:end]:
                    d = depth + (-y-6.50) if outside else 1.95 - (-y-6.50)
                    mesh.vertices.append((center+(x-12.43)*(.91 if outside else .74),d,h+z-.58))
                mesh.faces.extend(faces[(faces<end).all(axis=1)]+offset)
                mesh.tones.extend(map(tuple,colors[:end]))
                y = depth+.15 if outside else 1.8
                span = 1.28 if outside else 1.03
                box(center-span,center+span,y-.022,y+.022,h+1.94,h+1.99,steel)
            # 廊门、气窗、门框、门把、走廊灯，二层最后一跨向平台敞开。
            x = t+width*.178
            box(x-.49,x+.49,1.84,1.98,h,h+2.78,frame)
            box(x-.405,x+.405,1.815,1.85,h+.05,h+2.15,(107,74,53,0))
            box(x-.401,x+.401,1.798,1.84,h+2.26,h+2.69,glass)
            box(x+.27,x+.316,1.735,1.82,h+.91,h+1.14,steel)
            box(x-.48,x+.48,.76,1.06,h+3.38,h+3.48,(196,205,202,6))
            box(x-.42,x+.42,.805,1.015,h+3.35,h+3.39,(255,244,221,5))
            if floor==1 and j==bays-1:
                mesh.walk(*(uv(s,d,h) for s,d in [(t+.16,-.17),(length-.16,-.17),(length-.16,1.75),(t+.16,1.75)]))
            else:
                box(t,t+width,-.08,.08,h,h+.87,brick)
                box(t,t+width,-.13,.13,h+.87,h+.955,cap)
                box(t,t+width,-.05,.05,h+1.095,h+1.152,steel)
                for u in (t+.18,t+width/2,t+width-.18):
                    box(u-.024,u+.024,-.025,.025,h+.95,h+1.1,steel)
        for k in range(bays+1):
            x = k*width
            box(x-.156,x+.156,-.156,.19,h,h+3.51,cream)
            box(x-.194,x+.194,-.19,.24,h,h+.37,base)
            box(x-.227,x+.227,-.195,.28,h+3.12,h+3.48,cap)
            box(x-.135,x+.135,depth-.05,depth+.19,h,h+3.52,base)
        for d in (4.68,8.68):
            box(length,length+.115,d-1.35,d+1.35,h+.95,h+2.67,glass)
            for shift in (-1.36,-.45,.45,1.36):
                box(length+.096,length+.151,d+shift-.04,d+shift+.04,h+.93,h+2.69,frame)
            box(length,length+.24,d-1.5,d+1.5,h+.86,h+.96,cream)
    box(-.05,length+.14,-.22,depth+.19,27.48,27.79,cream)
    box(0,length,-.15,depth+.1,27.79,27.89,(184,183,174,9))
    for d in (0,depth):
        box(0,length,d-.139,d+.139,27.87,28.42,brick)
        box(0,length,d-.205,d+.205,28.42,28.52,cap)
    for x in (0,length):
        box(x-.1,x+.1,0,depth,27.88,28.42,brick)
        box(x-.139,x+.139,0,depth,28.42,28.52,cap)
    mesh.vertices = [uv(*v) for v in mesh.vertices]
    return mesh


def platform(g, f, edge):
    m = Mesh(g)
    def from_field(p):
        v = transform(np.array(p)*[1,-1,1]-[0,0,16],f)
        return transform(v,g,True)*[1,-1,1]+[0,0,16]
    def surface(a,b,c,d):
        m.quad(a,b,c,d,paving)
        m.walk(a,b,c,d)
    def lip(p,q):
        dx,dy = np.subtract(p[:2],q[:2])
        scale = min(.55 / np.hypot(dx,dy),.6)
        return (q[0]+scale*dx,q[1]+scale*dy,q[2])
    def wall(a,b):
        m.quad(a,b,(*b[:2],15.3),(*a[:2],15.3),stone)

    # 台顶随场地轴线，靠楼一侧按主楼轴线。中央退进保留原有入口、照明和雨棚。
    x0,x1 = [from_field((u,-48.05,20.48))[0] for u in (-41,41)]
    for lo,hi,v in [(x0,-5.7,8.32),(-5.7,5.7,12.7),(5.7,x1,8.32)]:
        a,b = (lo,v,20.48),(hi,v,20.48)
        def rim(x):
            return from_field((-41+82*(x-x0)/(x1-x0),-48.05,20.48))
        surface(a,b,rim(hi),rim(lo))
        wall(a,b)
        for x in np.arange(lo+.5,hi,2.05):
            m.box(x,x+.017,v,rim(x)[1],20.48,20.487,stone)
    for x in (-5.7,5.7):
        wall((x,8.32,20.48),(x,12.7,20.48))
        m.box(x-.075,x+.075,8.32,12.76,20.45,21.27,stone)
        m.box(x-.12,x+.12,8.32,12.84,21.27,21.36,cream)
    m.box(-5.7,5.7,12.54,12.7,20.45,21.27,stone)
    m.box(-5.8,5.8,12.49,12.76,21.27,21.36,cream)

    end = degrees(atan2(edge[0,1],edge[0,0]-41))
    for side, angles, limits in [
        (-1,range(211,271),[(211,-90,26),(258,-63,8.32),(270,x0,8.32)]),
        (1,[*range(-90,-10),end],[(-90,x1,8.32),(-45,66.3,8.32),(-14,71.4,51.3),(end,*from_field(edge[0])[:2])])
    ]:
        points = []
        for t in angles:
            h = field.height(t) if side==1 else 20.48
            r = radians(t)
            a = from_field((side*41+48.05*cos(r),48.05*sin(r),h))
            top = np.interp(t,[-14,end],[20.48,20.19]) if side==1 else 20.48
            b = (np.interp(t,*np.array(limits).T[[0,1]]),np.interp(t,*np.array(limits).T[[0,2]]),top)
            points.append((a,b))
        for (a,b),(c,d) in zip(points,points[1:]):
            if side==1:
                # 楼侧保留平整的石质踏沿，最后一跨从上平台下一级接入二楼。
                e,f1 = lip(a,b),lip(c,d)
                surface(a,e,f1,c)
                m.quad(e,b,d,f1,(209,203,189,9))
                m.walk(e,b,d,f1)
            else:
                surface(a,b,d,c)
            wall(b,d)
        if side==-1:
            wall(*points[0])
    return m


def build(path):
    html = path.read_text('utf8')
    outside = Pack(unpack(html,'outside'))
    landscape = Pack(unpack(html,'landscape'))
    g,f = [next(r[6] for r in outside.header['uses'] if r[0]==key) for key in (101,132)]
    v,c,t = outside.read(101)
    assert np.allclose(v[898],[11.02,-6.62,1.53],atol=.01)
    template = v[898:964],c[898:964],t[((t>=898)&(t<964)).all(axis=1)].astype(int)-898
    long = wing(g,template,[(66.3,8.32),(71.4,51.3)],[(76.2,8.32),(83.5,51.3)],10)
    short = wing(g,template,[(-63,8.32),(-90,26)],[(-68.36,-6.5),(-99,17)],7)
    # 宏船端转角的后墙收进路沿以内，顶层低于主楼；原主楼首层仍从中央入口可见。
    for h in (16.58,20.3,24.02):
        long.box(68.36,74.6,-6.5,8.32,h-.25,h+3.48,brick)
        long.box(68.36,74.8,-6.72,8.32,h-.23,h,cream)
        for x in (69.96,73):
            long.box(x-1.19,x+1.19,-6.63,-6.49,h+.95,h+2.66,glass)
            long.box(x-1.3,x+1.3,-6.78,-6.43,h+.84,h+.95,cap)
            for d in (-.42,.42):
                long.box(x+d-.035,x+d+.035,-6.69,-6.59,h+.95,h+2.66,frame)
    long.box(68.31,74.8,-6.71,8.33,27.47,27.79,cream)
    long.box(68.35,74.59,-6.5,8.32,27.79,27.89,stone)
    long.box(68.36,74.59,-6.58,-6.3,27.89,28.42,brick)
    long.box(68.36,74.66,-6.63,-6.24,28.42,28.52,cream)
    long.walk((68.4,-6.5,-2.56),(74.6,-6.5,-2.56),(74.6,8.32,-2.56),(68.4,8.32,-2.56))

    # 旧弧廊窄梯伸入跑道。仅剔除这段独立索引，保留弧廊和原材质 UV。
    v,_,t = landscape.read(0)
    assert len(t)*3==79116 and t[-356:].min()>t[:-356].max()
    data = landscape.blocks[0]
    landscape.blocks[0] = data[:7*len(v)] + delta(t[:-356].ravel()) + data[-4*len(v):]
    landscape.header['geo'][0][1] = 78048
    hc = next(r[6] for r in landscape.header['uses'] if r[0]==0)
    edge = transform(transform(v[[*range(2052,2301,8),2301]],hc),f,True)*[1,-1,1]+[0,0,16]
    for _,_,trees in outside.header['trees']:
        trees[:] = [p for p in trees if p[:2] not in ([1582.55,-453.6],[1593.18,-452.74],[1540.03,-598.66])]
    uses = landscape.header['uses']
    uses[:] = [r for r in uses if not (r[0]==80 and r[6][:2]==[1654,-532])]
    course = Mesh(f)
    field.build(course,edge)
    # 原版把宏船整栋标成禁行。只开放原廊板到教室外墙之前的净宽，保留墙体禁行。
    inside = transform(transform(v[[*range(2055,2304,8),2302]],hc),f,True)*[1,-1,1]+[0,0,16]
    gallery = edge + (inside-edge)*(2.55/17.5)
    for a,b,c,d in zip(edge,edge[1:],gallery,gallery[1:]):
        course.walk(a,b,d,c)
    plaza = platform(g,f,edge)
    landscape.append(long,'共和教学楼 · 宏船侧折翼','gh')
    landscape.append(short,'共和教学楼 · 南洋侧折翼','gh')
    landscape.append(course,'旧区北田径场 · 场边大台阶与主席台')
    landscape.append(plaza,'共和教学楼 · 二层外廊与场边上平台')
    html,old,rear = rear_campus.build(html,outside,landscape,f,template)
    html = replace(html,'grade',update_grade(unpack(html,'grade'),[course,plaza,long,short,*rear],old))
    html = replace(html,'outside',outside.encode())
    html = replace(html,'landscape',landscape.encode())
    path.write_bytes(html.encode())


if __name__=='__main__':
    build(Path(sys.argv[1]))
