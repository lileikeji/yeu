extends SkeletonModifier3D
# 在导入骨架原动作上叠加视线、手势和腾空时的屈膝。
var glance:=0.
var nod:=0.
var wave:=0.
var tuck:=0.
var counter:=0.
var tilt:=0.

func bend(rig:Skeleton3D,bone:String,angles:Vector3):
    var i=rig.find_bone(bone)
    var pose=rig.get_bone_global_pose(i)
    pose.basis=Basis.from_euler(angles)*pose.basis
    rig.set_bone_global_pose(i,pose)

func _process_modification():
    var rig=get_skeleton()
    bend(rig,"chest",Vector3(tilt,counter,0))
    bend(rig,"head",Vector3(nod,glance,0))
    if tuck>.001:
        bend(rig,"thigh.R",Vector3(-tuck*.52,0,0))
        bend(rig,"shin.R",Vector3(tuck*.76,0,0))
        bend(rig,"arm.L",Vector3(0,0,tuck*.29))
        bend(rig,"arm.R",Vector3(0,0,-tuck*.37))
    if wave>0:
        var s=sin(PI*wave)
        bend(rig,"arm.L",Vector3(-.47*s,0,1.97*s))
        bend(rig,"forearm.L",Vector3(.54*s,.18*s,(1.42+.44*sin(wave*TAU*3.))*s))
