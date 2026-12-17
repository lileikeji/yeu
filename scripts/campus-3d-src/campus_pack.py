"""读写分层精细版的差分网格和地面漫游高度，坐标保持米制。"""
import base64
import json
import struct
import zlib
from math import cos, sin, radians

import numpy as np


def unpack(html, name):
    tag = 'id="bin-' + name + '">'
    start = html.index(tag) + len(tag)
    end = html.index('</script>', start)
    return zlib.decompress(base64.b64decode(html[start:end]))


def replace(html, name, data):
    tag = 'id="bin-' + name + '">'
    start = html.index(tag) + len(tag)
    end = html.index('</script>', start)
    return html[:start] + base64.b64encode(zlib.compress(data, 6)).decode() + html[end:]


def delta(values, size=2):
    d = np.diff(values.astype(np.int64), prepend=0).astype('<u' + str(size))
    return d.view(np.uint8).reshape(-1, size).T.tobytes()


def undelta(data, start, count, size=2):
    a = np.frombuffer(data, np.uint8, count*size, start).reshape(size, count).T.copy()
    return a.view('<u' + str(size)).ravel().cumsum(dtype='uint' + str(size*8))


def transform(xyz, pose, inverse=False):
    x, y, z, angle = pose
    a = radians(angle)
    rotation = np.array([[cos(a), sin(a), 0], [-sin(a), cos(a), 0], [0, 0, 1]])
    if inverse:
        return (xyz - [x, y, z]) @ rotation.T
    return xyz @ rotation + [x, y, z]


class Pack:
    def __init__(self, data):
        offset = 4 + struct.unpack_from('<I', data)[0]
        self.header = json.loads(data[4:offset])
        self.palette = {tuple(c): i for i, c in enumerate(self.header['palette'])}
        self.blocks = []
        for m, n, _, _, uv, _ in self.header['geo']:
            end = offset + 7*m + (2 if m <= 65535 else 4)*n + 4*m*uv
            self.blocks.append(data[offset:end])
            offset = end
        assert offset == len(data)

    def read(self, key):
        data = self.blocks[key]
        m, n, origin, scale, _, _ = self.header['geo'][key]
        v = np.array([undelta(data, i*2*m, m) for i in range(3)]).T * scale + origin
        c = np.array(self.header['palette'])[np.frombuffer(data, np.uint8, m, 6*m)]
        t = undelta(data, 7*m, n, 2 if m <= 65535 else 4)
        return v, c, t.reshape(-1, 3)

    def append(self, mesh, label, owner=''):
        v = np.array(mesh.vertices) * [1, -1, 1] - [0, 0, mesh.pose[2]]
        origin = v.min(axis=0)
        scale = np.ptp(v, axis=0) / 65535
        q = np.rint((v-origin) / scale)
        t = np.array(mesh.faces).ravel()
        colors = bytes(self.palette.setdefault(tone, len(self.palette)) for tone in mesh.tones)
        key = len(self.blocks)
        self.blocks.append(b''.join(delta(axis) for axis in q.T) + colors + delta(t, 2 if len(v) <= 65535 else 4))
        self.header['geo'].append([len(v), len(t), origin.tolist(), scale.tolist(), 0, 0])
        self.header['uses'].append([key, owner, 0, '', 'out', label, mesh.pose, ''])
        print(label, len(v), '顶点', len(t)//3, '三角面')

    def encode(self):
        self.header['palette'] = list(self.palette)
        h = json.dumps(self.header, ensure_ascii=False, separators=(',', ':'), default=int).encode()
        return struct.pack('<I', len(h)) + h + b''.join(self.blocks)


class Mesh:
    def __init__(self, pose):
        self.pose = pose
        self.vertices = []
        self.faces = []
        self.tones = []
        self.paths = []

    def tri(self, a, b, c, color):
        i = len(self.vertices)
        self.vertices.extend((a,b,c))
        self.tones.extend([tuple(color)]*3)
        self.faces.append((i,i+1,i+2))

    def quad(self, a, b, c, d, color):
        i = len(self.vertices)
        self.vertices.extend((a,b,c,d))
        self.tones.extend([tuple(color)]*4)
        self.faces.extend(((i,i+1,i+2),(i,i+2,i+3)))

    def box(self, x, X, y, Y, z, Z, color):
        i = len(self.vertices)
        self.vertices.extend(((x,y,z),(X,y,z),(X,Y,z),(x,Y,z),(x,y,Z),(X,y,Z),(X,Y,Z),(x,Y,Z)))
        self.tones.extend([tuple(color)]*8)
        for a,b,c,d in ((0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)):
            self.faces.extend(((i+a,i+b,i+c),(i+a,i+c,i+d)))

    def walk(self, a, b, c, d):
        self.paths.append((a,b,c,d))

    def raster(self, grade, old_footprint=False):
        if not self.paths:
            return
        # 沿实物表面插值。每格 1/3 米，每个高度单位 4 厘米，0 表示楼墙禁行。
        xyz = transform(np.array(self.paths)*[1,-1,1]-[0,0,self.pose[2]], self.pose)*[3,-3,1]
        for quad in xyz:
            for a,b,c in (quad[[0,1,2]],quad[[0,2,3]]):
                (x0,y0),(x1,y1) = np.floor([np.minimum(np.minimum(a,b),c)[:2],np.maximum(np.maximum(a,b),c)[:2]]).astype(int)
                s,t = b-a,c-a
                det = s[0]*t[1]-s[1]*t[0]
                if abs(det) < 1e-8:
                    continue
                y,x = np.ogrid[y0:y1+1,x0:x1+1]
                x,y = x+.5-a[0],y+.5-a[1]
                u,v = (x*t[1]-y*t[0])/det,(s[0]*y-s[1]*x)/det
                hit = (u>=0) & (v>=0) & (u+v<=1)
                area = grade[y0:y1+1,x0:x1+1]
                if old_footprint:
                    hit &= area == 0
                z = a[2]+s[2]*u[hit]+t[2]*v[hit]
                area[hit] = np.rint(64+z*25)


def update_grade(data, meshes, old_footprints=()):
    # 保持其余地形压缩前逐字节一致，只重算本区涉及的行。
    planes = np.frombuffer(data, np.uint8).reshape(2,-1,7080).copy()
    rows = planes[:, 1200:2200]
    patch = (rows[0].astype(np.uint16) | rows[1].astype(np.uint16)<<8).cumsum(axis=1, dtype=np.int16)
    grade = np.zeros((2200,7080), dtype=np.int16)
    grade[1200:] = patch
    for mesh in old_footprints:
        mesh.raster(grade, old_footprint=True)
    for mesh in meshes:
        mesh.raster(grade)
    patch[:] = grade[1200:]
    patch[:,1:] = np.diff(patch, axis=1)
    rows[0], rows[1] = patch & 255, patch >> 8
    return planes.tobytes()
