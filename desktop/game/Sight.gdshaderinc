global uniform vec4 follow_target;

// 仅让相机与角色之间的近景植被淡出，圆柱边缘用世界坐标抖动过渡。
bool obscures_subject(vec3 point,vec3 eye){
    if(follow_target.w<.1)return false;
    vec3 v=point-eye;
    if(dot(v,v)>100.)return false;
    vec3 dir=follow_target.xyz-eye;
    float t=dot(v,dir)/max(.01,dot(dir,dir));
    if(t<0. || t>1.04)return false;
    vec3 side=v-t*dir;
    float width=follow_target.w*(1.+.42*(1.-t));
    float edge=smoothstep(width*.89,width*1.32,length(side));
    float seed=fract(52.982*fract(dot(floor(point*134.),vec3(.0671,.00584,.0363))));
    return edge<.999 && seed>=edge;
}
