shader_type spatial;
render_mode cull_disabled, specular_schlick_ggx;
uniform sampler2D waves : filter_linear_mipmap_anisotropic,repeat_enable;
uniform float night;
uniform float rain;
uniform sampler2D shoreline : filter_linear,repeat_disable;
varying vec3 wp;
void vertex(){wp=(MODEL_MATRIX*vec4(VERTEX,1.)).xyz;}
void fragment(){
    vec2 uv=wp.xz;
    float t=TIME*.019;
    vec2 a=texture(waves,uv*vec2(.037,.114)+vec2(t,-t)).rg;
    vec2 b=texture(waves,uv.yx*vec2(.14,.061)+vec2(t*.75,t)).rg;
    float longwave=texture(waves,uv*.007+vec2(t*.1,0.)).r;
    float wave=a.x*.57+b.x*.43;
    float dist=length(VERTEX);
    float gust=texture(waves,uv*vec2(.0024,.0062)+vec2(.29*t,.11*t)).g;
    float wind=.38+.72*smoothstep(.26,.74,gust);
    vec2 q=vec2(wave-.5,(a.x-b.x)*.64)*wind*(1.-.71*smoothstep(20.,640.,dist));
    float depth=texture(shoreline,uv/vec2(2360.,1460.)).r;
    float edge=1.-smoothstep(.016,.24,depth);
    float ripples=sin(depth*252.-TIME*1.8+6.*wave)*edge*(1.-smoothstep(15.,95.,dist));
    vec2 small=texture(waves,uv*vec2(.53,.84)-vec2(t,-t)*1.8).rg-.5;
    q+=small*(.20+rain*.33)*(1.-smoothstep(25.,144.,dist));
    vec3 norm=normalize(vec3(q.x*.26,1.,q.y*.35+ripples*.016));
    NORMAL=mat3(VIEW_MATRIX)*norm;
    float view_angle=clamp(dot(NORMAL,VIEW),0.,1.);
    vec3 lake=mix(vec3(.005,.013,.015),vec3(.013,.035,.031),longwave)*(.74+.41*wave);
    lake=mix(lake,vec3(.041,.057,.036),edge*.69);
    float lee=smoothstep(.035,.34,depth+(.5-longwave)*.038);
    ALBEDO=lake*(.64+.36*lee)+vec3(.017,.022,.015)*max(ripples,0.);
    METALLIC=.025;
    ROUGHNESS=.096+.083*wave*wind+.09*rain;
    SPECULAR=mix(.57,.23,view_angle)*(.62+.38*lee);
}
