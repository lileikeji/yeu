"""A1、C30 湖侧的仰光楼与曼谷楼，保留分层包原有三排窗和屋顶。"""
import numpy as np

from campus_pack import delta


def three_storeys(outside, landscape):
    for pack, keys in ((outside, (90, 92)), (landscape, (5, 6, 7, 8))):
        for key in keys:
            vertices, _, faces = pack.read(key)
            count, _, origin, scale, uv, lod = pack.header['geo'][key]
            block = pack.blocks[key]
            # 四层窗、腰线和空调在 11.89–14.89 米。跨层墙柱、雨管只有上下端点。
            z = vertices[:, 2]
            keep = (z < 11.5) | (z > 15.5)
            visible = keep[faces].all(axis=1)
            assert np.array_equal(visible, keep[faces].any(axis=1))
            indices = np.cumsum(keep)[faces[visible]] - 1
            if lod:
                lod = [3 * np.count_nonzero(visible[:end // 3]) for end in lod]

            z[z > 15.5] -= 3.82
            vertices = vertices[keep]
            scale[2] = float(np.ptp(vertices[:, 2]) / 65535)
            coordinates = np.rint((vertices - origin) / scale)
            colors = np.frombuffer(block, np.uint8, count, 6 * count)[keep].tobytes()
            # 只有入口与屋顶网格 5、7 有 UV，两者均保留全部顶点和原始纹理数据。
            assert not uv or keep.all()
            texture = block[-4 * count:] if uv else b''
            pack.blocks[key] = (b''.join(delta(axis) for axis in coordinates.T)
                                + colors + delta(indices.ravel()) + texture)
            pack.header['geo'][key] = [len(vertices), indices.size, origin, scale, uv, lod]
