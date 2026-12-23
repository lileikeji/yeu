shader_type spatial;
render_mode cull_disabled, diffuse_burley, specular_schlick_ggx;
uniform sampler2D atlas : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D survey : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D fold_map : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D grain : filter_linear_mipmap_anisotropic;
uniform sampler2D relief : filter_linear_mipmap_anisotropic;
uniform sampler2D crown : filter_linear_mipmap_anisotropic;
uniform sampler2D noise_map : repeat_enable, filter_linear_mipmap;
uniform sampler2D infield : repeat_disable, filter_linear_mipmap_anisotropic;
uniform sampler2D exit_mark : repeat_disable, filter_linear_mipmap_anisotropic;
uniform sampler2D shade : repeat_disable, filter_linear;
uniform float night;
uniform float wetness=0.0;
uniform sampler2DArray ground_detail : filter_linear_mipmap_anisotropic,repeat_disable;
uniform vec2 tile_origins[9];
uniform bool is_bike=false;
#include "Sight.gdshaderinc"
varying vec3 wp;
varying vec4 tint;
varying flat float gate_detail;
void vertex(){
    gate_detail=step(1.5,UV.x);
    UV.x-=gate_detail*2.;
    wp=(MODEL_MATRIX*vec4(VERTEX,1.0)).xyz;
    tint=COLOR;
}
float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
bool over_south(vec2 p) {
    return (p.x<=-30. && p.x>=-77.8 && p.y<=-3.66-.005*pow(clamp(-p.x-6.,0.,28.),2.)-.32*clamp(-p.x-34.,0.,22.) && p.y>=-74.)
    || (p.x<=-10. && p.x>=-30. && p.y<=-16.55 && p.y>=-74.)
    || (p.x<=-70. && p.x>=-77.8 && p.y<=-73. && p.y>=-79.6)
    || (p.x>=-58. && p.x<=21. && p.y>=-30. && p.y<=11.)
    || (p.x>=-34. && p.x<=21. && p.y>=-54. && p.y< -30.)
    || (p.x>=-71. && p.x<=21. && p.y>=-87. && p.y< -54. && (p.y> -79.95 || p.x<.383864*(p.y+104.35)-.33))
    || (p.x>=-70. && p.x<=-10. && p.y>=-104. && p.y< -87.)
    || (p.x>=-8. && p.x<=21. && p.y>11. && p.y<=33.)
    || (p.x>=-38.4 && p.x< -8. && p.y>11. && p.y<=13.4+.012*(p.x+6.4)*(p.x+6.4))
    || (p.x>21. && p.x<=46. && abs(p.y-5.-9.7*smoothstep(25.,46.,p.x))<6.62)
    || (p.x>=4.97 && p.x<=14.03 && p.y>33. && p.y<=224.85065);
}
void fragment(){
    vec3 n=normalize(cross(dFdy(VERTEX),dFdx(VERTEX)));
    if(dot(n,VIEW)<0.) n=-n;
    vec3 wn=mat3(INV_VIEW_MATRIX)*n;
    vec2 dp=vec2(wp.x-1584.,712.-wp.z);
    if(!is_bike && gate_detail<.5 && abs(dp.x)<155. && abs(dp.y)<225. && over_south(mat2(vec2(.8571673,-.5150381),vec2(.5150381,.8571673))*dp))discard;
    int k=int(round(tint.a*255.));
    vec3 base=pow(max(tint.rgb,vec3(.002)),vec3(2.16));
    vec3 color=base;
    float d=length(VERTEX);
    float r=.78;
    float metal=0.;
    float luminance=0.;
    float up=abs(wn.y);
    vec2 p=up>.69?wp.xz:vec2(abs(wn.x)>abs(wn.z)?wp.z:wp.x,wp.y);
    vec2 coord=p*.36;
    float idx=5.;
    float micro=.44;
    float m=texture(noise_map,wp.xz*.017+wp.y*.006).r;
    if(k==1 || k==2){color=texture(atlas,UV).rgb;luminance=k==2?.84:.13;micro=0.;}
    else if(k==14 || k==15 || k==21){
        color=texture(survey,UV).rgb;micro=.08;
        if(k==15){
            r=.16;metal=.31;
            float room=tint.b;
            vec2 edge=min(tint.rg,1.-tint.rg);
            float pane=smoothstep(.008,.045,min(edge.x,edge.y));
            float blind=mix(.50,1.,smoothstep(.02,.19,edge.y));
            vec3 inside=mix(vec3(1.,.60,.26),vec3(.85,.92,1.),smoothstep(.76,.90,room));
            float lit=smoothstep(.39,.41,room)*night*(.46+room*.38);
            EMISSION+=inside*lit*pane*blind*(.18+1.5*dot(color,vec3(.23,.65,.12)));
            color+=vec3(.015,.038,.065)*pane*(1.-night)*(.5+.5*room);
        }
    }
    else if(k==26){color=texture(fold_map,UV).rgb;micro=.12;}
    else if(k==27){r=.31;metal=.29;micro=.09;EMISSION=vec3(.52,.055,.018)*night;}
    else if(k==28){r=.23;metal=.4;micro=.07;luminance=2.7;}
    else if(k==29){
        float graininess=texture(noise_map,p*.16).g;
        color=base*(.7+.43*graininess)*(wp.y<4.?.21:1.);
        EMISSION=vec3(.004,.137,.214)*(1.-.82*night)*(.52+graininess);
        r=wp.y<4.?.72:.31;micro=.05;
    }
    else if(k==30 || k==31){
        vec2 dir=k==30?vec2(.996195,-.087156):vec2(-.788011,-.615661);
        vec2 roof=vec2(dot(wp.xz,dir),dot(wp.xz,vec2(-dir.y,dir.x)));
        float line=abs(fract(dot(roof,k==30?vec2(2.6,0.):vec2(.43,1.21)))-.5);
        float seam=(1.-smoothstep(.008,.036+fwidth(line)*.48,line))*(1.-smoothstep(.2,.6,fwidth(line)));
        float strip=hash(floor(roof*vec2(.49,.15)));
        color=base*(.74+.28*m-.18*seam+.14*strip);
        if(k==31)color*=vec3(.74,.87,1.03);
        metal=.13;r=.56;micro=.16;
    }
    else if(k==32){
        vec3 soil=texture(infield,UV).rgb;
        float wear=clamp((soil.r-.48)*.87+.40+(soil.b-.5)*.68,0.,1.);
        color=mix(vec3(.039,.034,.025),vec3(.226,.192,.164),wear);
        color=mix(color,vec3(.315,.174,.073),smoothstep(.27,.94,soil.g)*.82);
        color*=.81+.38*soil.b;
        r=.94;idx=1.;coord=p*.43;micro=.78;
    }
    else if(k==33){
        float faded=texture(noise_map,p*.14).g;
        idx=2.;micro=.65;color*=.61+.28*m+.26*faded;
        color+=vec3(.032,.017,.019)*smoothstep(.59,.81,m);
    }
    else if(k==34){idx=1.;micro=.6;color*=.62+.61*m;}
    else if(k==35){
        if(abs(UV.x-.5)>.19)discard;
        float ink=texture(exit_mark,vec2((UV.x-.5)*2.6+.5,UV.y)).r;
        color=mix(vec3(.145,.151,.152),vec3(.54,.006,.009),ink);
        EMISSION=ink*vec3(.54,.003,.003)*night;
        r=.39;metal=.12;micro=.025;
    }
    else if(k==36 || k==37 || k==38){
        float patch=texture(noise_map,wp.xz*.083).r;
        float stones=texture(noise_map,wp.zx*.304).g;
        float stain=clamp((patch-.47)*2.9+(m-.5)*1.7+(stones-.5)*.43+.42,0.,1.);
        if(k==36){
            float border=min(min(UV.x,1.-UV.x)*1.72,min(UV.y,1.-UV.y));
            float faded=smoothstep(.05,.41,border+.13*(patch-.5));
            vec3 paint=mix(vec3(.039,.071,.069),vec3(.165,.182,.18),faded*.57+stain*.43);
            color=mix(paint,vec3(.093,.079,.051),.68*smoothstep(.75,1.,stain)*(1.-faded));
            idx=5.;micro=.64;r=.69+.19*stain;
        }else if(k==37){
            color=mix(vec3(.071,.085,.083),base,.29+.47*stain);micro=.22;
        }else{
            vec2 q=wp.xz*vec2(.59,.82);
            float joint=1.-smoothstep(.004,.015+fwidth(q.x),abs(fract(q.x)-.5));
            color=base*(.67+.46*stain+.22*(stones-.5)-.14*joint*(1.-smoothstep(.08,.4,fwidth(q.x))));
            idx=5.;micro=.56;
        }
    }
    else if(k==5){luminance=3.4;micro=.1;}
    else if(k==6 || is_bike){r=.3;metal=.42;micro=.12;}
    else if(k==7 || k==3 || k==4){
        float window=hash(floor(vec2((wp.x+wp.z)*.31,wp.y*.295)));
        color=mix(base,vec3(.036,.089,.123),.41)*(.64+.53*window);
        r=.135;metal=.38;micro=.02;
        EMISSION=vec3(.94,.61,.31)*night*smoothstep(.54,.59,window)*(.35+.43*window);
    }else if(k==8){
        if(obscures_subject(wp,CAMERA_POSITION_WORLD))discard;
        float leaf=texture(crown,(p+vec2(wp.y*.52,wp.z*.34))*.112).g;
        color=base*vec3(.73,.77,.53)*(.4+1.14*leaf+.26*m);idx=1.;micro=.71;
    }else if(k==10){
        float field=texture(noise_map,p*.044).g;
        vec3 grass=mix(vec3(.044,.086,.022),vec3(.183,.187,.063),smoothstep(.24,.8,m*.56+field*.44));
        idx=1.;coord=p*.47;color=mix(base*.62,grass,.74)*(.61+.57*m);
        micro=.78;
    }else if(k==11){idx=7.;coord=vec2(p.x*.74,p.y*.23);color*=.8;micro=.8;}
    else if(k==12 || k==16 || k==24){
        idx=4.;coord=p*vec2(.54,.86);
        vec2 tile=p*vec2(3.92,10.9);
        tile.x+=.5*mod(floor(tile.y),2.);
        vec2 g=abs(fract(tile)-.5);
        float line=smoothstep(.432,.5,max(g.x,g.y))*(1.-smoothstep(12.,58.,d));
        color=mix(base*(.86+.19*hash(floor(tile))),vec3(.36,.29,.215),line*.58);micro=.34;
    }else if(k==17){
        float wear=texture(noise_map,p*.18).g;
        color*=vec3(.39,.56,.78)*(.66+.42*wear+.15*m);
        r=.87;idx=3.;micro=.47;
    }
    else if(k==18 || k==22 || (k==0 && up>.86 && tint.r<.49 && abs(tint.g-tint.r)<.055)){
        idx=0.;coord=p*.57;micro=.39;r=.71;
        float wear=texture(noise_map,wp.xz*vec2(.061,.19)).g;
        color*=(.76+.24*m+.11*wear);
        r=.61+.16*wear;
        if(up>.93 && d<82.){
            // 长春楼下坪按通道方向保留车辙，树下路面有斑驳的沥青补丁。
            vec2 gap=vec2(wp.x-1828.4577,557.9742-wp.z);
            vec2 bay=vec2(dot(gap,vec2(-.591725,.80614)),dot(gap,vec2(.80614,.591725)));
            float grit=texture(noise_map,p*.327).g;
            float patch=smoothstep(.49,.56,wear*.73+grit*.27);
            float tracks=0.;
            if(bay.y>-51.9 && bay.y<4.4){
                float lanes=abs(abs(bay.x-79.5)-2.28);
                tracks=1.-smoothstep(.07,.31,abs(lanes-.799)+.12*(grit-.5));
            }
            float closeup=1.-smoothstep(42.,82.,d);
            color*=1.+closeup*(.112*(patch-.5)-.134*tracks);
            r+=closeup*(.087*(grit-.5)-.131*tracks);
        }
    }else if(k==25 || (up>.9 && tint.r>tint.g*1.73 && tint.r>.38)){
        idx=2.;micro=.58;color*=.87+.14*m;
    }else if(k==9 || k==19 || k==20 || k==13){
        idx=up>.75?5.:3.;micro=up>.75?.39:.27;
        color*=.9+.14*m;
        if(up>.94 && (k==19 || k==20) && d<64.){
            vec2 tile=p*vec2(1.2,1.65);
            vec2 f=abs(fract(tile)-.5);
            float joint=smoothstep(.478,.5,max(f.x,f.y))*(1.-smoothstep(8.,42.,d));
            color*=(1.-.23*joint)*(.94+.1*hash(floor(tile)));
            r+=joint*.16;
        }
    }else{micro=.14;}
    if(d<190. && micro>0.){
        vec2 scale=vec2(.25,.5);
        vec2 off=vec2(mod(idx,4.),floor(idx/4.));
        vec2 uv=(off+.008+.984*fract(coord))*scale;
        vec2 dx=dFdx(coord)*scale,dy=dFdy(coord)*scale;
        vec3 tex=textureGrad(grain,uv,dx,dy).rgb;
        vec2 bump=textureGrad(relief,uv,dx,dy).rg*2.-1.;
        float strength=micro*(1.-smoothstep(74.,190.,d));
        color*=max(vec3(.42),1.+(tex-.505)*strength*2.4);
        r+=strength*(tex.r-.5)*.28;
        vec3 T=up>.69?vec3(1,0,0):(abs(wn.x)>abs(wn.z)?vec3(0,0,1):vec3(1,0,0));
        vec3 B=up>.69?vec3(0,0,1):vec3(0,1,0);
        n=normalize(n+mat3(VIEW_MATRIX)*(T*bump.x+B*bump.y)*strength*.48);
    }
    if(up>.85 && !is_bike && (k==10 || k==9 || k==18 || k==22 || k==36)){
        float contact=texture(shade,wp.xz/vec2(2360.,1466.67)).r;
        color*=1.-.69*contact;
    }
    float damp=wetness*.12;
    if(up>.86 && d<67. && !is_bike && micro>.11){
        vec2 cell=floor(wp.xz/64.);
        int slot=int(mod(cell.x,3.)+3.*mod(cell.y,3.));
        float water=.37;
        if(distance(cell,tile_origins[slot])<.1){
            vec2 st=wp.xz/64.;
            vec4 ground=textureGrad(ground_detail,vec3(fract(st),float(slot)),dFdx(st),dFdy(st));
            vec2 seam=min(fract(st),1.-fract(st));
            float w=(1.-smoothstep(40.,67.,d))*smoothstep(0.,.014,min(seam.x,seam.y));
            water=mix(water,ground.a,w);
            color*=1.+(ground.b-.635)*w*.59;
            vec2 slope=ground.rg-.502;
            n=normalize(n+mat3(VIEW_MATRIX)*vec3(slope.x,0.,slope.y)*w*.245);
        }
        float pool=smoothstep(.37,.61,water+.11*(m-.5));
        damp=wetness*(k==10?.17:.34+.66*pool);
        r=mix(r,.20,wetness*.76*pool);
        if(damp>.52){
            vec2 q=fract(wp.xz*1.9)-.5;
            float t=fract(TIME*1.55+hash(floor(wp.xz*1.9)));
            float rim=length(q)-t*.41;
            vec2 ripple=q*sin(rim*83.)*exp(-abs(rim)*29.)*(1.-t)*(1.-smoothstep(9.,34.,d));
            n=normalize(mix(n,mat3(VIEW_MATRIX)*vec3(ripple.x*.29,1.,ripple.y*.29),smoothstep(.52,1.,damp)));
        }
    }
    NORMAL=n;
    ALBEDO=color*mix(vec3(1.),vec3(.53,.60,.68),damp);
    ROUGHNESS=mix(r,.082,damp);
    METALLIC=metal;
    EMISSION+=color*luminance*(.035+night);
}
