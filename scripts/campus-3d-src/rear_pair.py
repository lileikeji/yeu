"""C2、C9、C43 的长春楼与旧区行政楼。正面朝局部 +d，室外地坪 16 米。"""
from math import cos, pi, sin


def build_pair(cc, admin, template):
    ivory = (244,239,224,0)
    sand = (238,214,179,12)
    white = (231,230,223,12)
    peach = (232,199,180,12)
    terra = (205,145,120,12)
    metal = (89,100,107,6)
    frame = (73,58,50,0)
    glass = (53,62,71,7)
    stone = (184,183,174,9)
    trim = (194,181,160,6)
    slate = (56,70,84,0)
    vertices, colors, faces = template

    # 分层版原窗台、三联窗及带风扇的空调。沿所在外墙旋转，保持原有材质和索引。
    def window(m, x, d, z, nx, nd, span, ac=False):
        end = 66 if ac else 32
        offset = len(m.vertices)
        for u,v,h in vertices[:end]:
            t = (u-12.43)*span/2.82
            n = -v-6.49
            m.vertices.append((x+nd*t+nx*n,d-nx*t+nd*n,z+h-.58))
        m.faces.extend(faces[(faces<end).all(axis=1)]+offset)
        m.tones.extend(map(tuple,colors[:end]))
        if ac:
            for t in (.6,1.2):
                a,b = x+nd*t*span/2.82,d-nx*t*span/2.82
                m.box(min(a,a+.49*nx)-.035,max(a,a+.49*nx)+.035,
                      min(b,b+.49*nd)-.035,max(b,b+.49*nd)+.035,z+.09,z+.16,metal)

    def roof(m, w, front, back, h, tone):
        m.box(-w-.12,w+.12,back-.12,front+.12,h-.16,h+.06,ivory)
        m.box(-w,w,back,front,h+.06,h+.12,stone)
        for d in (back+.11,front-.11):
            m.box(-w,w,d-.11,d+.11,h+.1,h+.59,tone)
            m.box(-w-.08,w+.08,d-.17,d+.17,h+.59,h+.67,ivory)
        for x in (-w+.11,w-.11):
            m.box(x-.11,x+.11,back+.22,front-.22,h+.1,h+.59,tone)
            m.box(x-.17,x+.17,back+.06,front-.06,h+.59,h+.67,ivory)
        for k in range(1,int(2*w/3)):
            x = 3*k-w
            m.box(x-.011,x+.011,back+.23,front-.23,h+.12,h+.132,(149,142,125,9))

    for m,w,d,h,n,rise,tone in ((cc,13.5,7,33.4,5,3.35,sand),(admin,21,9.5,32.3,4,3.9,white)):
        m.box(-w,w,-d,d,15.94,h-.16,tone)
        m.box(-w-.06,w+.06,-d-.06,d+.06,15.93,16.4,stone)
        roof(m,w,d,-d,h,tone)
        for j in range(n):
            z = 16.32+j*rise
            for k in range(-4,5):
                window(m,k*w/5,-d,z,0,-1,w*.145,(k+j)%3==1)
            for s in (-1,1):
                for k in range(-2,3):
                    window(m,s*w,k*d*.37,z,s,0,1.96 if m is admin else 1.36)
            if j:
                m.box(-w-.09,w+.09,-d-.11,-d,z-.19,z-.07,ivory)
        for s in (-1,1):
            m.box(s*(w-.68)-.065,s*(w-.68)+.065,-d-.15,-d,16.04,h,metal)
        for k in range(-2,2):
            x = 1.17*k
            m.box(x,x+1.17,d,d+.11,16.05,19.34,frame)
            m.box(x+.044,x+1.126,d+.11,d+.14,16.38,18.82,glass)
            m.box(x+.044,x+1.126,d+.11,d+.14,18.9,19.28,glass)
            t = x+(.98 if k%2==0 else .19)
            m.box(t,t+.044,d+.14,d+.23,17.18,17.84,trim)

    # 长春楼高楼的水平窗带在低楼后方，前楼底层只有两排独立柱。
    b = cc.box
    for j in range(5):
        z = 16.32+j*3.35
        for k in range(-5,6):
            if j==0 and abs(k)<=1:
                continue
            x = k*2.17
            if k%2:
                b(x-1.09,x+1.09,7,7.13,z+.9,z+2.7,terra)
            else:
                window(cc,x,7,z,0,1,2.16)
        for s in (-1,1):
            x = 12.65*s
            b(x-.42,x+.42,7,7.19,z+.96,z+2.66,glass)
        if j:
            b(-12.16,12.16,7,7.45,z-.65,z+.93,sand)
            b(-12.17,12.17,7.45,7.49,z+.83,z+.93,ivory)
    for s in (-1,1):
        for x in (s*12.11,s*13.28):
            b(x-.21,x+.21,6.98,7.6,16,33.97,sand)
    b(-10.8,-5.4,-4.1,.1,33.5,35.17,sand)
    b(-10.94,-5.26,-4.24,.24,35.17,35.32,ivory)
    for k in range(8):
        x = -11+3.16*k
        peak = 37.55+.27*(k%3)
        b(x-.35,x+.35,1.71,2.29,33.51,33.83,stone)
        b(x-.052,x+.052,1.95,2.05,33.83,peak,metal)
        for dx in (-.25,.25):
            b(x+dx-.063,x+dx+.063,1.92,2.08,peak-1.42,peak-.14,trim)
        b(x-.33,x+.33,1.96,2.04,peak-.81,peak-.73,metal)
        for dx in (-.85,.85):
            cc.quad((x+dx,2,33.52),(x+dx+.042,2,33.52),(x+.042,2,peak-.92),(x,2,peak-.92),metal)
    for d in (8.3,19.65):
        for x in (-11.4,-7.7,-3.9,3.9,7.7,11.4):
            b(x-.275,x+.275,d-.275,d+.275,15.97,19.52,ivory)
            b(x-.32,x+.32,d-.32,d+.32,15.95,16.43,stone)
            b(x-.41,x+.41,d-.41,d+.41,19.23,19.56,sand)
        b(-11.9,11.9,d-.3,d+.3,19.45,19.8,sand)
    for x in (-7.7,0,7.7):
        b(x-.48,x+.48,13.85,14.15,19.61,19.73,metal)
        b(x-.43,x+.43,13.89,14.11,19.56,19.61,(255,244,221,5))
    b(-12,12,7.5,20.5,19.73,23.7,sand)
    b(-12,12,7,7.5,19.74,23.67,sand)
    for k in range(-8,9):
        x = k*1.37
        b(x-.67,x+.67,20.5,20.59,20.65,22.64,terra if k%3==0 else glass)
        b(x-.69,x-.633,20.58,20.65,20.63,22.67,frame)
        if k%3:
            b(x-.025,x+.025,20.58,20.65,20.63,22.67,trim)
    for s in (-1,1):
        for k in range(7):
            window(cc,12*s,8.95+1.69*k,19.82,s,0,1.4)
    for h in (20.56,22.63):
        b(-12.06,12.06,20.49,20.72,h,h+.1,ivory)
    roof(cc,12,20.5,7.5,23.86,sand)

    # 行政楼正厅、窗间柱和三座蓝灰色叠檐。外侧两座较小，中间有圆形徽章。
    b = admin.box
    for j in range(4):
        z = 16.65+j*3.9
        for s in (-1,1):
            for u in (5.65,9,12.35,15.7):
                window(admin,s*u,9.5,z,0,1,2.76)
            x = 19.1*s
            b(x-.59,x+.59,9.52,9.85,z+.55,z+3.31,glass)
        if j:
            for k in range(-4,4):
                b(k*.7,(k+1)*.7,9.5,10.05,z+.76,z+2.43,glass)
                b(k*.7-.026,k*.7+.026,10.04,10.1,z+.76,z+2.43,frame)
            b(-2.83,2.83,9.5,10.14,z+2.43,z+4.66,peach)
    for s in (-1,1):
        for u in (7.3,10.67,14.02,17.37):
            x = s*u
            b(x-.24,x+.24,9.5,9.97,16.26,32.79,white)
        for u,w in ((3.4,.62),(18.15,.43),(20.17,.51)):
            x = s*u
            b(x-w,x+w,9.49,10.4,16.21,32.98,peach)
            b(x-w-.065,x+w+.065,9.49,10.46,16.05,16.56,stone)
        x = s*3.55
        b(x-.36,x+.36,10.49,11.21,16.05,20.14,peach)
        b(x-.45,x+.45,10.4,11.3,15.97,16.48,stone)
    for k in range(3):
        b(-3,3,9.5+k/3,9.5+(k+1)/3,15.98,16.36-.12*k,stone)
    b(-4.7,4.7,9.5,11.42,20.12,20.51,peach)
    b(-4.8,4.8,9.5,11.51,20.51,20.64,ivory)
    b(-4.13,4.13,9.5,10.42,31.14,33.15,peach)
    for u,span,bottom,count in ((0,7.48,33.59,5),(-19.1,3.53,33.17,4),(19.1,3.53,33.17,4)):
        b(u-span/2-.29,u+span/2+.29,7.3,10.46,bottom-.78,bottom-.17,peach)
        b(u-span/2-.57,u+span/2+.57,7.15,10.59,bottom-.17,bottom,ivory)
        for j in range(count):
            w = span*(1-.144*j)/2
            d = 1.5-.19*j
            z = bottom+.29*j
            b(u-w,u+w,8.87-d,8.87+d,z,z+.105,slate)
            b(u-w+.095,u+w-.095,8.96-d,8.78+d,z+.105,z+.29,(78,95,114,6))
    b(-.041,.041,8.81,8.93,35.02,38.21,metal)
    gold = (181,146,98,6)
    for k in range(32):
        a,beta = k*pi/16,(k+1)*pi/16
        def ring(t,r):
            return r*cos(t),10.442,32.08+r*sin(t)
        admin.quad(ring(a,.45),ring(a,.57),ring(beta,.57),ring(beta,.45),gold)
        if k%2==0:
            admin.tri(ring(a,0),ring(a,.38),ring(beta,.38),gold)
