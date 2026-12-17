"""旧区北田径场。平面原点及轴向取原包 07 号跑道，标高为世界 Z。"""
from math import atan2, cos, degrees, radians, sin


def height(t):
    """宏船首层比共和楼前平台低 0.29 m，在两段弧线上过渡。"""
    return 20.19 + .29 * max(0, min(1, (-10.05639 - t) / 19.94361), min(1, (t - 53.02147) / 21.97853))


def build(mesh, edge):
    # 台级数量、主席台及进场口沿用旧版实景校正，半径、位置、首层标高按新包。
    ground, top = 16.44, 20.48
    front, rim = 43.25, 48.05
    stone = (182, 188, 184, 9)
    curb = (220, 206, 184, 9)
    trim = (242, 240, 233, 0)
    base = (141, 148, 148, 9)
    blue = (157, 195, 219, 0)
    red = (189, 68, 66, 12)
    steel = (163, 174, 182, 6)
    panels = [(161, 169, 170, 9), (174, 178, 174, 0), stone, (166, 159, 143, 9)]
    deck = (187, 184, 169, 9)

    def floor(a, b, c, d, color):
        mesh.quad(a, b, c, d, color)
        mesh.walk(a, b, c, d)

    def station(x, t, z=top):
        return x, cos(radians(t)), sin(radians(t)), z

    def point(p, r, z):
        return p[0] + p[1]*r, p[2]*r, z

    # 顺着首层弧廊的真实折点分段。上沿与廊板逐点贴合，不平移宏船楼。
    angles = [degrees(atan2(y, x-41)) for x, y, _ in edge]
    right = sorted(set(range(-90, 91)).union(angles))
    path = [station(-41, t) for t in range(211, 271)]
    path.extend(station(x, -90) for x in range(-39, 41, 2))
    path.extend(station(41, t, height(t)) for t in right)
    path.extend(station(x, 90) for x in range(39, 10, -2))
    path.extend(station(x, 90) for x in range(-11, -41, -2))
    path.extend(station(-41, t) for t in range(90, 200))

    for j, (a, b) in enumerate(zip(path, path[1:])):
        # 原包跑道红面是每 4.5 度一段直弦。薄压边放在 16.43，收住弧线间的缝。
        floor(point(a, 42.95, 16.43), point(b, 42.95, 16.43),
              point(b, front, ground), point(a, front, ground), curb)
        if a[0] == 11 and b[0] == -11:
            continue
        t = degrees(atan2(a[2]+b[2], a[1]+b[1]))
        hong = a[0] == b[0] == 41 and angles[0] < t < angles[-1]
        flight = hong and -9 < t < -5
        painted = a[2] > .8 and b[2] > .8
        count = 24 if flight else 6
        for i in range(count):
            r, width = front + 4.8*i/count, 4.8/count
            z0, z1 = [(p[3]-ground)/count for p in (a, b)]
            ha, hb = ground+(i+1)*z0, ground+(i+1)*z1
            face = blue if painted else panels[(j+i*3) % 4]
            slab = (180, 212, 220, 0) if painted else (stone if i % 2 else deck)
            mesh.quad(point(a, r, ha-z0), point(b, r, hb-z1),
                      point(b, r, hb), point(a, r, ha), face)
            floor(point(a, r, ha), point(b, r, hb),
                  point(b, r+width, hb), point(a, r+width, ha), slab)
            # 浅色前缘与踏面齐宽，前缘留一条细石线脚。
            mesh.quad(point(a, r-.009, ha-.045), point(b, r-.009, hb-.045),
                      point(b, r-.009, hb), point(a, r-.009, ha), trim if painted else curb)
        if hong:
            k = next(k for k in range(1, len(angles)) if angles[k] >= t)
            x0, y0, _ = edge[k-1]
            x1, y1, _ = edge[k]
            # 求半径方向与原包对应折线的交点，避免弧廊与新看台相交。
            def join(p):
                r = ((x0-41)*(y1-y0) - y0*(x1-x0)) / (p[1]*(y1-y0) - p[2]*(x1-x0))
                return point(p, r, 20.19)
            floor(point(a, rim, a[3]), point(b, rim, b[3]), join(b), join(a), deck)
        elif a[2] >= 0 and b[2] >= 0 or a[0] == b[0] == -41 and t < -150:
            # 行政楼一侧为独立挡墙，台顶向外收出一条通道。
            floor(point(a, rim, a[3]), point(b, rim, b[3]),
                  point(b, 48.7, b[3]), point(a, 48.7, a[3]), deck)
            mesh.quad(point(a, 48.7, 15.65), point(b, 48.7, 15.65),
                      point(b, 48.7, b[3]), point(a, 48.7, a[3]), base)

    # 原宏船梯伸到红跑道内。清掉其残留的行走高度，给窄梯留出 24 个连续踏面。
    for t in range(-12, -1):
        a, b = station(41, t), station(41, t+1)
        mesh.walk(point(a, 40.1, ground), point(b, 40.1, ground),
                  point(b, 42.95, ground), point(a, 42.95, ground))
    for t in (-9, -5):
        p = station(41, t)
        for i in range(6):
            r, z = front+.8*i, ground+(20.19-ground)*i/6
            for j in range(3):
                mesh.quad(point(p, r+.2*j, z+(j+1)*.15625), point(p, r+.2*(j+1), z+(j+1)*.15625),
                          point(p, r+.2*(j+1), z+.625), point(p, r+.2*j, z+.625), stone)
        # 楼梯两边的扶手和立柱。
        for i in range(7):
            r = front+.8*i
            x, y, z = point(p, r, ground+i*.625)
            mesh.box(x-.037, x+.037, y-.037, y+.037, z, z+.98, steel)
        for offset in (.58, .97):
            a, b = station(41, t-.055), station(41, t+.055)
            for p, q in ((a, b), (b, a)):
                mesh.quad(point(p, front, ground+offset), point(p, rim, 20.19+offset),
                          point(p, rim, 20.19+offset+.055), point(p, front, ground+offset+.055), steel)
            mesh.quad(point(a, front, ground+offset+.055), point(b, front, ground+offset+.055),
                      point(b, rim, 20.19+offset+.055), point(a, rim, 20.19+offset+.055), steel)

    # B1 石栏杆沿弧廊，梯口不封。用同一顶沿半径，柱距约 1.7 m。
    for lo, hi in ((angles[0], -9), (-5, angles[-1])):
        n = round((hi-lo)/1.8)
        for i in range(n+1):
            a = station(41, lo+(hi-lo)*i/n)
            x, y, _ = point(a, 47.97, 20.19)
            mesh.box(x-.09, x+.09, y-.09, y+.09, 20.19, 20.94, curb)
            if i == n:
                continue
            b = station(41, lo+(hi-lo)*(i+1)/n)
            for k in range(1, 5):
                x, y, _ = point(station(41, lo+(hi-lo)*(i+k/5)/n), 47.97, 20.19)
                mesh.box(x-.043, x+.043, y-.043, y+.043, 20.29, 20.82, curb)
            for h in (20.19, 20.81):
                for r in (47.86, 48.08):
                    mesh.quad(point(a, r, h), point(b, r, h), point(b, r, h+.12), point(a, r, h+.12), curb)
                mesh.quad(point(a, 47.86, h+.12), point(b, 47.86, h+.12),
                          point(b, 48.08, h+.12), point(a, 48.08, h+.12), trim)

    # 单一平层入口沿原包南洋楼端角转向楼间通道，保留两端六级台阶侧封边。
    for p in (path[0], path[-1]):
        for i in range(6):
            r, h = front+i*.8, ground+(top-ground)*(i+1)/6
            mesh.quad(point(p, r, 15.9), point(p, r+.8, 15.9), point(p, r+.8, h), point(p, r, h), base)
    for t in range(199, 211):
        a, b = station(-41, t), station(-41, t+1)
        floor(point(a, 42.95, 16.43), point(b, 42.95, 16.43),
              point(b, front, ground), point(a, front, ground), curb)
        floor(point(a, front, ground), point(b, front, ground),
              point(b, rim, ground), point(a, rim, ground), deck)
    floor(point(path[-1], rim, ground), point(path[0], rim, ground),
          (-83.1, -32, 16.24), (-87.7, -31, 16.24), deck)

    # C9 可见主席台下两组深色双门、石板横缝和红色横牌，照片不能辨认文字。
    mesh.box(-9, 9, front, 48.7, 15.65, top, deck)
    mesh.box(-9, 9, front-.12, front+.16, 19.11, 19.37, trim)
    mesh.box(-4.1, 4.1, front-.17, front-.12, 19.14, 19.77, (136, 51, 39, 0))
    mesh.box(-9, 9, front+1.4, front+1.74, top, top+.81, curb)
    mesh.box(-9, 9, front+1.35, front+1.79, top+.81, top+.9, trim)
    mesh.walk((-9, front+1.79, top), (9, front+1.79, top), (9, 48.7, top), (-9, 48.7, top))
    for k in range(5):
        mesh.box(-6.61, 6.61, front-.034, front, 16.55+k*.43, 16.95+k*.43, curb)
    for sign in (-1, 1):
        x = sign*4
        mesh.box(x-.16, x+.16, front-.09, front, ground, 19.11, (130, 126, 112, 9))
        x = sign*2
        mesh.box(x-1.76, x+1.76, front-.05, front, 18.66, 19.05, (69, 56, 48, 0))
        x = sign*7.69
        mesh.box(x-1, x+1, front-.05, front, ground, 18.83, (40, 49, 54, 0))
        for leaf in (-1, 1):
            u = x+leaf*.47
            mesh.box(u-.45, u+.45, front-.073, front-.05, 16.48, 18.73, (52, 100, 85, 8))
            mesh.box(u-.285, u+.285, front-.103, front-.073, 17.98, 18.45, (65, 99, 120, 7))
            u = x+leaf*.105
            mesh.box(u-.027, u+.027, front-.14, front-.073, 17.34, 17.74, steel)
        x = sign*10
        for i in range(24):
            r, z = front+.2*i, ground+(top-ground)*(i+1)/24
            mesh.box(x-1, x+1, r, r+.2, 15.65, z, red if i % 2 else (190, 91, 65, 12))
            mesh.walk((x-1, r, z), (x+1, r, z), (x+1, r+.2, z), (x-1, r+.2, z))
        mesh.box(x-1, x+1, rim, 48.7, 15.65, top, deck)
        mesh.walk((x-1, rim, top), (x+1, rim, top), (x+1, 48.7, top), (x-1, 48.7, top))
