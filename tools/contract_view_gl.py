"""离线场景预览。使用与互动地图相同的 Z 向上坐标、UV 和实例颜色。"""
import moderngl as gl
import numpy as np
from PIL import Image

from contract_camera import unit, basis
from contract_places import ATLAS


VERTEX = """
#version 330
in vec3 pos;
in vec2 uv;
in vec4 paint;
uniform vec3 origin, forward, right, up;
uniform vec3 focus, sun, east, north;
uniform bool shadowPass;
out vec2 st;
out vec3 world, lightCoord;
flat out vec4 color;
void main(){
    vec3 r=pos-focus;
    vec3 ld=vec3(dot(east,r)/35.,dot(north,r)/35.,-dot(sun,r)/500.);
    lightCoord=ld*.5+.5;
    world=pos; st=uv; color=paint;
    vec3 p=pos-origin;
    float d=dot(forward,p);
    gl_Position=shadowPass ? vec4(ld,1.) :
        vec4(dot(right,p),dot(up,p),1.0005*d-.16,d);
}
"""

SURFACE = """
#version 330
uniform sampler2DArray tiles;
uniform sampler2D ground;
uniform sampler2DShadow shadowMap;
uniform vec3 origin, sun;
uniform bool shadowPass, prop;
uniform int detail;
in vec2 st;
in vec3 world, lightCoord;
flat in vec4 color;
layout(location=0) out vec4 surface;
layout(location=1) out vec4 position;
layout(location=2) out vec4 normal;
void main(){
    float layer=round(color.a*255.);
    if(detail!=0 && layer!=255. && ((length(world-origin)<23.) != (detail>0))) discard;
    if(shadowPass) return;
    vec3 rgb=color.rgb;
    vec3 n=normalize(cross(dFdx(world),dFdy(world)));
    if(layer==255.) rgb=texture(ground,st).rgb;
    else if(layer==1.) rgb*=.85+.3*texture(tiles,vec3(st,0.)).r;
    else if(layer>1.) {
        vec4 texel=texture(tiles,vec3(st,layer-1.));
        rgb=mix(vec3(.32,.34,.35),texel.rgb,prop?1.:texel.a);
    }
    float lit=0.;
    if(all(lessThan(abs(lightCoord.xy-.5),vec2(.498)))) {
        float bias=.000035+.000055*(1.-abs(dot(n,sun)));
        for(int i=-1;i<2;i++)for(int j=-1;j<2;j++)
            lit+=texture(shadowMap,lightCoord+vec3(vec2(i,j)/2048.,-bias))/9.;
    }
    position=vec4(world-origin,1.);
    normal=vec4(n,lit);
    surface=vec4(rgb,prop?1.:0.);
}
"""

LIGHT = """
#version 330
uniform sampler2D surface, position, normal;
uniform vec3 forward, right, up, sun, sky;
uniform float focal;
uniform bool night, interior;
out vec4 result;
void main(){
    vec2 pixel=1./vec2(textureSize(surface,0));
    vec2 uv=gl_FragCoord.xy*pixel;
    vec4 mat=texture(surface,uv), point=texture(position,uv), ns=texture(normal,uv);
    vec3 p=point.xyz;
    vec3 dir=normalize(forward+right*(uv.x-.5)*2./dot(right,right)+up*(uv.y-.5)*2./dot(up,up));
    vec3 haze=interior?vec3(.105,.146,.175):sky;
    if(point.w==0.){
        float h=smoothstep(-.09,.58,dir.z);
        result=vec4(haze*(1.-h*vec3(.53,.33,.13)),1.);
        return;
    }
    float dist=length(p);
    vec3 n=normalize(ns.xyz);
    vec3 toward=-p/dist;
    float diffuse=max(0.,dot(n,sun));
    float random=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
    // Screen-space contact shadows. Samples are measured in world metres.
    float occlusion=0.;
    float span=clamp(1.4*focal/max(.2,dot(p,forward)),8.,200.);
    for(int i=0;i<24;i++){
        float a=float(i)*2.399963+random*6.28;
        float t=(float(i)+.5)/24.;
        vec4 b=texture(position,uv+vec2(cos(a),sin(a))*pixel*(2.+span*t*t));
        vec3 v=b.xyz-p;
        float r=length(v)+.001;
        occlusion+=max(0.,(dot(n,v)-.006)/r-.065)*max(0.,1.-r/2.)*b.w;
    }
    float ao=exp(-.225*occlusion);
    vec3 evening=vec3(.095,.15,.285);
    vec3 fill=mix(vec3(.24,.28,.35),vec3(.66,.77,.92),.5+.5*n.z);
    if(night) fill=evening*(1.+.4*n.z);
    float frontal=max(0.,dot(n,toward));
    float side=dot(n,normalize(vec3(.4,-.85,.6)));
    vec3 local=(interior?vec3(.57,.69,.81):vec3(.52,.51,.47))*
        (.2+.4*side+.66*frontal)/(1.+dist*dist*(night?.016:.022));
    vec3 light=fill+max(vec3(0.),local);
    if(!interior) light+=ns.w*diffuse*(night?vec3(.32,.5,.78):vec3(1.45,1.28,1.05));
    vec3 base=pow(max(mat.rgb,vec3(.035)),vec3(2.2));
    vec3 rgb=base*(light+mat.w*.34);
    float spec=pow(max(dot(n,normalize(sun+toward)),0.),28.);
    rgb+=.12*ns.w*spec+.027*pow(1.-frontal,3.);
    rgb=pow(rgb*ao+vec3(.0012),vec3(1./2.2));
    rgb=max((rgb-.34)*1.18+.335,0.);
    // Preserve painted lines and shadows on sunlit white surfaces.
    float peak=max(max(rgb.r,rgb.g),rgb.b);
    if(peak>.77) rgb*=(.77+.23*(1.-exp(-4.35*(peak-.77))))/peak;
    float fog=1.-exp(-max(0.,dist-6.)*(interior?.016:night?.011:.0055));
    result=vec4(mix(rgb,haze,fog),1.);
}
"""

SCREEN = """
#version 330
void main(){
    gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}
"""


class Renderer:
    def __init__(self, ctx, zone, meshes, props, scale=2):
        self.ctx = ctx
        self.resources = []
        self.size = (912, 600)
        w, h = self.frame = tuple(x * scale for x in self.size)
        self.focal = .58*w
        self.shader = self.keep(ctx.program(vertex_shader=VERTEX, fragment_shader=SURFACE))
        self.light = self.keep(ctx.program(vertex_shader=SCREEN, fragment_shader=LIGHT))
        self.screen = self.keep(ctx.vertex_array(self.light, []))
        self.static = [self.mesh(*pair) for pair in meshes]
        self.sun = unit(np.array([.55, -.71, .78]))
        self.shader["sun"] = self.light["sun"] = tuple(self.sun)
        ex, ey = basis(-self.sun)
        self.shader["east"], self.shader["north"] = tuple(ex), tuple(ey)
        self.light["focal"] = self.focal
        night = zone.endswith("-night")
        self.light["night"] = night
        self.light["interior"] = zone == "cryo-archive"
        self.light["sky"] = (.115, .18, .255) if night else (.81, .875, .90)
        base = zone.removesuffix("-night")
        pixels = Image.open(ATLAS / (base + ".paint.webp")).convert("RGBA")
        self.tiles = self.keep(ctx.texture_array((256, 256, 127 + len(props)), 4))
        self.tiles.write(pixels.tobytes(), (0, 0, 0, 256, 256, pixels.height//256))
        for i, img in enumerate(props):
            self.tiles.write(img.tobytes(), (0, 0, 127+i, 256, 256, 1))
        self.tiles.build_mipmaps()
        self.tiles.anisotropy = 8
        ground = ATLAS / (base + ".land.webp")
        img = Image.open(ground).convert("RGB") if ground.exists() else Image.new("RGB", (1, 1))
        self.ground = self.keep(ctx.texture(img.size, 3, img.tobytes()))
        self.ground.build_mipmaps()
        self.shadow = self.keep(ctx.depth_texture((2048, 2048)))
        self.shadow_fb = self.keep(ctx.framebuffer([], self.shadow))
        self.color = [self.keep(ctx.texture(self.frame, 4, dtype=t)) for t in ("f1", "f4", "f2")]
        for layer in self.color:
            layer.repeat_x = layer.repeat_y = False
            layer.filter = (gl.NEAREST, gl.NEAREST)
        self.buffer = self.keep(ctx.framebuffer(self.color, self.keep(ctx.depth_renderbuffer((w, h)))))
        self.framebuffer = self.keep(ctx.framebuffer(self.keep(ctx.texture(self.frame, 4))))
        for i, name in enumerate(["tiles", "ground", "shadowMap"]):
            self.shader[name] = i
        for i, name in enumerate(["surface", "position", "normal"]):
            self.light[name] = i

    def keep(self, resource):
        self.resources.append(resource)
        return resource

    def mesh(self, vertices, faces):
        v = self.keep(self.ctx.buffer(vertices))
        i = self.keep(self.ctx.buffer(np.ascontiguousarray(faces, "i4")))
        return self.keep(self.ctx.vertex_array(self.shader, [(v, "3f 2f 4f1", "pos", "uv", "paint")], i))

    def release(self, start=0):
        while len(self.resources) > start:
            self.resources.pop().release()

    def draw(self, origin, focus, prop, detail=None):
        keep = len(self.resources)
        item = self.mesh(*prop) if prop else None
        close = self.mesh(*detail) if detail else None
        forward = unit(focus - origin)
        right, up = basis(forward)
        w, h = self.frame
        for shader in (self.shader, self.light):
            shader["forward"] = tuple(forward)
            shader["right"] = tuple(right*(2*self.focal/w))
            shader["up"] = tuple(up*(2*self.focal/h))
        self.shader["origin"] = tuple(origin)
        self.shader["focus"] = tuple(focus)
        ctx = self.ctx
        ctx.enable_only(gl.DEPTH_TEST)
        self.tiles.use(0)
        self.ground.use(1)
        for shadow, fb in [(True, self.shadow_fb), (False, self.buffer)]:
            fb.use()
            fb.clear()
            if not shadow:
                self.shadow.use(2)
            self.shader["shadowPass"] = shadow
            self.shader["prop"] = False
            self.shader["detail"] = -1 if close else 0
            for mesh in self.static:
                mesh.render()
            if close:
                self.shader["detail"] = 1
                close.render()
            if item:
                self.shader["detail"] = 0
                self.shader["prop"] = True
                item.render()
        # Reject views blocked by details absent from the navigation model.
        if prop:
            r = w//12
            def silhouette(buffer):
                patch = buffer.read((w//2-r, h//2-r, 2*r, 2*r), components=4)
                return np.frombuffer(patch, "u1").reshape(2*r, 2*r, 4)[:, :, 3] > 0
            mask = silhouette(self.buffer)
            # Compare against the same prop without occluders. An edge peeking
            # through a wall does not tell the player where to interact.
            visible = mask.sum()
            valid = visible > 360 and mask[r//2:-r//2, r//2:-r//2].any()
            if valid and visible < .45*mask.size:
                self.framebuffer.use()
                self.framebuffer.clear()
                ctx.enable_only(0)
                item.render()
                full = silhouette(self.framebuffer)
                center = slice(r//2, -r//2)
                valid = (visible >= .45*full.sum() or
                         mask[center, center].sum() > max(800, .7*full[center, center].sum()))
        else:
            depth = np.frombuffer(self.buffer.read((w//2-3, h//2-3, 7, 7), components=3,
                                  attachment=1, dtype="f4"), "f4").reshape(-1, 3)
            distance = float(np.linalg.norm(focus-origin))
            hit = np.linalg.norm(depth, axis=1)
            valid = np.count_nonzero((hit == 0) | (hit > distance-.48)) > 24
        if not valid:
            self.release(keep)
            return None
        ctx.enable_only(0)
        for i, layer in enumerate(self.color):
            layer.use(i)
        self.framebuffer.use()
        self.screen.render(vertices=3)
        img = Image.frombytes("RGB", self.frame, self.framebuffer.read(), "raw", "RGB", 0, -1)
        self.release(keep)
        return img.resize(self.size, Image.Resampling.LANCZOS)
