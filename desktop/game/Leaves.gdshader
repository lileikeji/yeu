shader_type spatial;
render_mode cull_disabled, diffuse_lambert_wrap;
uniform sampler2D leaves : source_color,filter_linear_mipmap_anisotropic;
uniform bool distant;
#include "Sight.gdshaderinc"
varying vec3 world;
varying float variation;
varying float height;
void vertex(){
    world=(MODEL_MATRIX*vec4(VERTEX,1.)).xyz;
    variation=fract(dot(MODEL_MATRIX[3].xz,vec2(.1213,.0313)));
    height=VERTEX.y;
    if(UV.y>=0. && !distant)VERTEX.x+=.046*sin(TIME*1.9+world.x*.71+world.z*.39)*pow(1.-UV.y,2.);
}
void fragment(){
    if(!distant && obscures_subject(world,CAMERA_POSITION_WORLD))discard;
    if(UV.y>=0.){
        vec4 c=texture(leaves,UV);
        if(c.a<.32)discard;
        vec3 sunlit=mix(vec3(.122,.246,.13),vec3(.43,.53,.136),variation);
        float depth=distant?1.-UV.y:clamp(height*.117,0.,1.);
        ALBEDO=c.rgb*sunlit*(.35+depth*.72);
        NORMAL=normalize(mat3(VIEW_MATRIX)*vec3(.23*sin(world.z*2.),.84,.22*cos(world.x*2.))+.25*VIEW);
        BACKLIGHT=ALBEDO*.25;
    }else{
        float v=fract(sin(dot(floor(world.xy*vec2(42.,7.)),vec2(51.2,77.7)))*12942.);
        ALBEDO=(UV.y< -1.5?vec3(.52,.52,.49):vec3(.105,.069,.043))*(.89+v*.16);
        vec3 n=normalize(cross(dFdy(VERTEX),dFdx(VERTEX)));
        NORMAL=dot(n,VIEW)>0.?n:-n;
    }
    ROUGHNESS=.89;
}
