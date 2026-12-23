"""用桌面版的固定种子和地形数据在安装时生成 144 个近景分区。"""
from pathlib import Path
import sys
import cv2
import json
import zlib
import numpy as np

source,out=map(Path,sys.argv[1:])
out.mkdir(exist_ok=True)
cv2.setNumThreads(3)
height=np.frombuffer(zlib.decompress((source/'navigation.bin').read_bytes()),'<i2').reshape(-1,7080)
grove=np.fromfile(source/'groves.bin','<f4').reshape(-1,8)
tiles=json.loads((source/'tiles.json').read_text(encoding='utf8'))
n=2048
def up(field):
    return cv2.resize(field,(n,n),interpolation=cv2.INTER_CUBIC)
def bright(a):
    return np.clip(a,0,255).astype('uint8')
for key in tiles:
    x,z=map(int,key.split('_'))
    rng=np.random.default_rng(512*x+z)
    def noise(side):
        return up(rng.standard_normal((side,side),dtype='f4'))
    h=height[z*192-24:z*192+216,x*192-24:x*192+216].astype('f4')
    free=(h>0).astype('uint8')
    dist=cv2.distanceTransform(free,cv2.DIST_L2,5)
    wall=np.exp(-dist*.49)*free
    slopes=cv2.magnitude(cv2.Sobel(h,cv2.CV_32F,1,0),cv2.Sobel(h,cv2.CV_32F,0,1))*.015
    catchment=(cv2.GaussianBlur(h,(0,0),3.4)-h)*.24
    pool=np.clip(.46+catchment-slopes*.91,.03,.89)*free
    canopy=np.zeros_like(h)
    trees=grove[(abs(grove[:,0]-x*64-32)<41)&(abs(grove[:,2]-z*64-32)<41)]
    leaves=np.zeros((n,n),np.uint8)
    for tx,ty,tz,ang,sx,sy,sz,kind in trees:
        u,v=tx-x*64,tz-z*64
        if kind==4:continue
        cv2.circle(canopy,(round(u*3)+24,round(v*3)+24),max(2,int(6*sx)),1.,-1)
        for lx,lz in rng.normal((u*32,v*32),max(18.,sx*57),(45,2)):
            cv2.ellipse(leaves,(int(lx),int(lz)),(rng.integers(2,5),1),int(rng.integers(180)),0,360,int(rng.integers(110,242)),-1,cv2.LINE_AA)
    crowns=cv2.GaussianBlur(canopy,(0,0),3.7)
    patch=noise(28)*.67+noise(87)*.33
    coarse=noise(256)
    gravel=rng.standard_normal((n,n),dtype='f4')
    wear=np.zeros_like(leaves)
    for j in range(45):
        start=rng.uniform(0,n,2)
        drift=rng.normal(0.,4.,2)
        trace=start+np.cumsum(rng.normal(drift,3.,(rng.integers(8,34),2)),axis=0)
        cv2.polylines(wear,[trace.astype('i4')],False,int(rng.integers(50,155)),1,cv2.LINE_AA)
    relief=gravel*.34+coarse*.45+patch+leaves.astype('f4')*.012-wear.astype('f4')*.009
    rgba=np.empty((n,n,4),'uint8')
    for j in (0,1):
        rgba[:,:,j]=bright(128+cv2.Sobel(relief,cv2.CV_32F,1-j,j)*12)
    light=up((wall*.72+crowns*.27)[24:-24,24:-24])
    rgba[:,:,2]=bright(162-light*107+patch*15+coarse*9+gravel*5-leaves*.43-wear*.6)
    rgba[:,:,3]=bright(255*up(pool[24:-24,24:-24])+patch*45+coarse*13+gravel*3)
    path=out/f'detail_{x}_{z}.bin'
    with path.with_suffix('.new').open('wb') as f:
        while True:
            f.write(rgba.tobytes())
            if len(rgba)==1:break
            rgba=cv2.resize(rgba,(len(rgba)//2,)*2,interpolation=cv2.INTER_AREA)
    assert path.with_suffix('.new').stat().st_size==22369620
    path.with_suffix('.new').replace(path)
    assert len(trees)==tiles[key]
