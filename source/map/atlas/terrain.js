// Indexed, two-sided meshes. Coordinates are in the native Z-up game frame.
export async function fetchMesh(source, signal) {
  const response = source instanceof Blob ? new Response(source) : await fetch(source, { signal });
  if (!response.ok) throw new Error('无法读取场景文件');
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(stream).arrayBuffer();
  const data = new Uint8Array(buffer),
    head = new DataView(buffer);
  if (head.getUint32(0) === 0x54434933) return readInstances(buffer);
  const count = head.getUint32(4, true),
    faces = head.getUint32(8, true),
    scale = head.getUint32(12, true);
  if (head.getUint32(0) !== 0x54434956 || !scale || 16 + (count + faces) * 3 > data.length)
    throw new Error('地图文件异常');
  const vertices = new Float32Array(count * 3),
    indices = new Uint32Array(faces * 3);
  let pos = 16;
  function delta() {
    let v = 0,
      b,
      shift = 0;
    do {
      if (pos === data.length || shift > 28) throw new Error('地图文件不完整');
      b = data[pos++];
      v |= (b & 127) << shift;
      shift += 7;
    } while (b & 128);
    return (v >>> 1) ^ -(v & 1);
  }
  for (let i = 0, x = 0, y = 0, z = 0; i < vertices.length; i += 3) {
    vertices[i] = (x += delta()) / scale;
    vertices[i + 1] = (y += delta()) / scale;
    vertices[i + 2] = (z += delta()) / scale;
  }
  for (let j = 0; j < 3; j++) {
    for (let i = j, first = 0; i < indices.length; i += 3) {
      indices[i] = j ? indices[i - 1] + delta() : (first += delta());
      if (indices[i] >= count) throw new Error('地图面索引越界');
    }
  }
  if (pos !== data.length) throw new Error('地图版本不兼容');
  return { vertices, indices };
}

// Reuse one local-space model across all its placements. Bake transforms once on load
// so orbiting the scene needs just one indexed draw per layer.
function readInstances(buffer) {
  const header = new Uint32Array(buffer, 0, 4);
  const [, groups, vertexCount, faces] = header;
  if (groups > 10000 || vertexCount > 6000000 || faces > 8000000) throw new Error('场景数据过大');
  const vertices = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(faces * 3);
  const attributes = new Uint32Array(vertexCount * 2);
  // Each record ends at an index boundary. Retaining the centre and height
  // range lets regional views keep a wall / roof panel intact at the edge.
  const ranges = [],
    extents = [];
  const buckets = faces > 500000 ? new Map() : null;
  let offset = 16,
    dst = 0,
    at = 0;
  for (let g = 0; g < groups; g++) {
    const [, n, tris, count] = new Uint32Array(buffer, offset, 4);
    offset += 16;
    const points = new Float32Array(buffer, offset, n * 3);
    offset += points.byteLength;
    const mapping = new Uint32Array(buffer, offset, n);
    offset += mapping.byteLength;
    const paints = new Uint32Array(buffer, offset, count * 9);
    const objects = new Float32Array(buffer, offset, count * 9);
    offset += objects.byteLength;
    const cells = new Uint16Array(buffer, offset, tris * 3);
    offset += (cells.byteLength + 3) & ~3;
    if (!n || dst + n * count * 3 > vertices.length || at + cells.length * count > indices.length)
      throw new Error('场景实例越界');
    for (const ix of cells) if (ix >= n) throw new Error('场景索引越界');
    for (let i = 0; i < objects.length; i += 9) {
      const x = objects[i],
        y = objects[i + 1],
        z = objects[i + 2],
        w = objects[i + 3];
      const factor = 2 / (x * x + y * y + z * z + w * w),
        size = objects[i + 7],
        base = dst / 3;
      const xx = 1 - factor * (y * y + z * z),
        xy = factor * (x * y - z * w),
        xz = factor * (x * z + y * w);
      const yx = factor * (x * y + z * w),
        yy = 1 - factor * (x * x + z * z),
        yz = factor * (y * z - x * w);
      const zx = factor * (x * z - y * w),
        zy = factor * (y * z + x * w),
        zz = 1 - factor * (x * x + y * y);
      let minX = Infinity,
        minY = Infinity,
        minZ = Infinity,
        maxX = -Infinity,
        maxY = -Infinity,
        maxZ = -Infinity;
      const paint = paints[i + 8];
      for (let j = 0; j < points.length; j += 3) {
        const a = points[j],
          b = points[j + 1],
          c = points[j + 2];
        vertices[dst++] = objects[i + 4] + size * (a * xx + b * xy + c * xz);
        vertices[dst++] = objects[i + 5] + size * (a * yx + b * yy + c * yz);
        vertices[dst++] = objects[i + 6] + size * (a * zx + b * zy + c * zz);
        const loc = dst / 3 - 1;
        attributes[loc * 2] = mapping[j / 3];
        attributes[loc * 2 + 1] = paint;
        minX = Math.min(minX, vertices[dst - 3]);
        maxX = Math.max(maxX, vertices[dst - 3]);
        minY = Math.min(minY, vertices[dst - 2]);
        maxY = Math.max(maxY, vertices[dst - 2]);
        minZ = Math.min(minZ, vertices[dst - 1]);
        maxZ = Math.max(maxZ, vertices[dst - 1]);
      }
      const cx = (minX + maxX) * 0.5,
        cy = (minY + maxY) * 0.5;
      if (buckets) {
        // Group complete placements once, without making a second copy of the
        // global index buffer. A large roof expands its cell's bounds.
        const id =
          Math.floor(cx / 28) * 1048576 + Math.floor(cy / 28) * 1024 + Math.floor((minZ + maxZ) / 32);
        let group = buckets.get(id);
        if (!group) {
          group = { refs: [], bounds: [minX, minY, minZ, maxX, maxY, maxZ] };
          buckets.set(id, group);
        }
        const box = group.bounds;
        box[0] = Math.min(box[0], minX);
        box[1] = Math.min(box[1], minY);
        box[2] = Math.min(box[2], minZ);
        box[3] = Math.max(box[3], maxX);
        box[4] = Math.max(box[4], maxY);
        box[5] = Math.max(box[5], maxZ);
        group.refs.push(cells, base, cx, cy, minZ, maxZ, minX, minY, maxX, maxY);
        at += cells.length;
      } else {
        ranges.push((at + cells.length) / 3, cx, cy, minZ, maxZ);
        extents.push(minX, minY, maxX, maxY);
        for (let j = 0; j < cells.length; j++) indices[at++] = base + cells[j];
      }
    }
  }
  if (dst !== vertices.length || at !== indices.length || offset !== buffer.byteLength)
    throw new Error('场景文件不完整');
  const chunks = [];
  if (buckets) {
    at = 0;
    for (const id of [...buckets.keys()].sort((a, b) => a - b)) {
      const { refs, bounds } = buckets.get(id);
      const [x, y, z, X, Y, Z] = bounds;
      for (let i = 0; i < refs.length; i += 10) {
        const cells = refs[i],
          base = refs[i + 1];
        for (let j = 0; j < cells.length; j++) indices[at++] = base + cells[j];
        // Face offsets are still exact in float32 at the model size limit.
        ranges.push(at / 3, refs[i + 2], refs[i + 3], refs[i + 4], refs[i + 5]);
        extents.push(refs[i + 6], refs[i + 7], refs[i + 8], refs[i + 9]);
      }
      chunks.push({
        end: at,
        x: (x + X) / 2,
        y: (y + Y) / 2,
        z: (z + Z) / 2,
        radius: Math.hypot(X - x, Y - y, Z - z) / 2 + 0.01,
      });
    }
  }
  return {
    vertices,
    indices,
    attributes,
    ranges: new Float32Array(ranges),
    extents: new Float32Array(extents),
    chunks,
  };
}

// Perspective and orthographic frusta use the same camera axes. Reject a
// group only if a plane excludes its entire bounding sphere. Merge adjacent
// visible draws to keep the cost low on integrated and mobile GPUs.
export function visibleRuns(mesh, view, count, shift = 0) {
  if (!mesh.chunks?.length || view.region) return [0, count];
  const { right, down, eye, origin, scale, w, h, focal, ceiling } = view;
  const sx = (w * 0.5) / (focal || scale),
    sy = (h * 0.5) / (focal || scale);
  const rx = focal ? Math.hypot(sx, 1) : 1,
    ry = focal ? Math.hypot(sy, 1) : 1;
  const runs = [];
  let start = 0;
  for (const { x, y, z, radius: r, end } of mesh.chunks) {
    const a = x - origin[0],
      b = y - origin[1],
      c = z + shift - origin[2];
    const d = focal ? -(a * eye[0] + b * eye[1] + c * eye[2]) : 1;
    if (
      z - r <= ceiling &&
      d + r > 0 &&
      Math.abs(a * right[0] + b * right[1] + c * right[2]) <= sx * d + rx * r &&
      Math.abs(a * down[0] + b * down[1] + c * down[2]) <= sy * d + ry * r
    ) {
      if (runs.at(-1) === start) runs[runs.length - 1] = end;
      else runs.push(start, end);
    }
    start = end;
  }
  return runs;
}

// Build an index list only when a landmark changes. Terrain and navigation
// follow the horizontal footprint. Object draws are selected as whole parts.
export function regionIndices({ vertices, indices, ranges, extents, land }, region) {
  if (!region) return indices;
  const inside = region.contains;
  if (ranges) {
    const runs = [];
    let start = 0,
      count = 0;
    for (let i = 0; i < ranges.length; i += 5) {
      const end = ranges[i] * 3,
        j = (i / 5) * 4;
      // Long roofs and bridges can span the selected square without their centres entering it.
      const overlaps =
        extents && region.square
          ? extents[j] <= region.x1 + 6 &&
            extents[j + 1] <= region.y1 + 6 &&
            extents[j + 2] >= region.x0 - 6 &&
            extents[j + 3] >= region.y0 - 6
          : inside(ranges[i + 1], ranges[i + 2]);
      if (ranges[i + 3] <= region.high && ranges[i + 4] >= region.low && overlaps) {
        if (runs.length && runs.at(-1) === start) runs[runs.length - 1] = end;
        else runs.push(start, end);
        count += end - start;
      }
      start = end;
    }
    const cells = new Uint32Array(count);
    for (let j = 0, pos = 0; j < runs.length; j += 2) {
      cells.set(indices.subarray(runs[j], runs[j + 1]), pos);
      pos += runs[j + 1] - runs[j];
    }
    return cells;
  }
  const keep = new Uint8Array(vertices.length / 3);
  for (let j = 0; j < vertices.length; j += 3) {
    const z = vertices[j + 2];
    if (
      (land || (z >= region.low && z <= region.high)) &&
      vertices[j] >= region.x0 - 12 &&
      vertices[j] <= region.x1 + 12 &&
      vertices[j + 1] >= region.y0 - 12 &&
      vertices[j + 1] <= region.y1 + 12
    )
      keep[j / 3] = 1;
  }
  const cells = new Uint32Array(indices.length);
  let count = 0;
  for (let j = 0; j < indices.length; j += 3) {
    const a = indices[j],
      b = indices[j + 1],
      c = indices[j + 2];
    if (keep[a] || keep[b] || keep[c]) {
      cells[count++] = a;
      cells[count++] = b;
      cells[count++] = c;
    }
  }
  return cells.subarray(0, count);
}

export async function loadSurface(source, signal) {
  const res = source instanceof Blob ? new Response(source) : await fetch(source, { signal });
  if (!res.ok) throw new Error('地图贴图无法读取');
  const bmp = await createImageBitmap(await res.blob(), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    return ctx.getImageData(0, 0, bmp.width, bmp.height);
  } finally {
    bmp.close();
  }
}

// Orthographic light projection. One depth pass is reused while orbiting,
// zooming or flying. Only a new scene, region or ceiling invalidates it.
const sunlight = `
uniform vec3 lightFrame;
vec3 lightCoord(vec3 p) {
  return vec3(.5+(p.xy-p.z*vec2(.56,-.79)-lightFrame.xy)/lightFrame.z,.5-p.z/1100.);
}`;
const shadowVS = `#version 300 es
layout(location=0) in vec3 p;
out float altitude;
${sunlight}
void main() {
  altitude=p.z;
  gl_Position=vec4(lightCoord(p)*2.-1.,1.);
}`;
const shadowFS = `#version 300 es
precision highp float;
uniform float ceiling;
in float altitude;
void main(){ if(altitude>ceiling)discard; }`;

const meshVS = `#version 300 es
layout(location=0) in vec3 p;
layout(location=1) in vec2 uv0;
layout(location=2) in vec4 paint;
out vec2 mapping;
flat out vec4 tint;
uniform vec3 origin, right, down, eye;
uniform vec2 frame;
uniform float fly;
out vec3 world;
void main(){
  world = p; mapping=uv0; tint=paint;
  vec3 d = p-origin;
  vec2 xy=vec2(dot(d,right),-dot(d,down))*frame;
  float depth=-dot(d,eye);
  const float near=.2, far=4000.;
  gl_Position=fly>.5
    ? vec4(xy, ((far+near)*depth-2.*far*near)/(far-near), depth)
    : vec4(xy, depth/2000.,1.);
}`;
const meshFS = `#version 300 es
precision highp float;
in vec3 world;
in vec2 mapping;
flat in vec4 tint;
uniform highp sampler2DArray patterns;
uniform sampler2D ground;
uniform vec3 extent;
uniform highp sampler2DShadow sunlightDepth;
uniform sampler2D regionMask;
uniform vec4 regionRect;
${sunlight}
float visibility(vec3 p,float slope){
  vec3 proj=lightCoord(p);
  if(any(lessThan(proj.xy,vec2(.001)))||any(greaterThan(proj.xy,vec2(.999))))return 1.;
  float size=1./float(textureSize(sunlightDepth,0).x);
  proj.z-=(.045+(1.-abs(slope))*.85*lightFrame.z*size)/1100.;
  vec2 delta=vec2(size*.64,size*.24);
  return .25*(texture(sunlightDepth,proj+vec3(delta,0.))+
    texture(sunlightDepth,proj-vec3(delta,0.))+
    texture(sunlightDepth,proj+vec3(-delta.y,delta.x,0.))+
    texture(sunlightDepth,proj+vec3(delta.y,-delta.x,0.)));
}
layout(location=1) out vec4 albedo;
uniform vec2 heightRange;
uniform float ceiling, surface, fly, guide, deck, moving;
uniform vec2 slab;
uniform vec4 clipPlane;
uniform float model;
layout(location=0) out vec4 color;
void main(){
  vec3 normal=normalize(cross(dFdx(world),dFdy(world)));
  if(world.z>ceiling) discard;
  if(model<.5 && world.z<slab.x) discard;
  float cut=dot(clipPlane.xyz,world)-clipPlane.w;
  if(model>.5 && (world.z<slab.x || world.z>=slab.y || cut>0.))discard;
  if(guide>.5 && surface>.9 && abs(world.z-deck)>2.2 && deck<1000.) discard;
  if(regionRect.z>0.) {
    vec2 st=(world.xy-regionRect.xy)/regionRect.zw;
    if(any(lessThan(st,vec2(0.)))||any(greaterThan(st,vec2(1.)))||texture(regionMask,st).r < (surface>.5 ? .75 : .25))discard;
  }
  if(normal.z<0.) normal=-normal;
  float z=clamp((world.z-heightRange.x)/(heightRange.y-heightRange.x),0.,1.);
  float light=clamp(.16+.21*z+.56*max(0.,dot(normal,normalize(vec3(.46,-.65,.82))))+.10*abs(normal.z),.12,1.);
  if(surface>.9) light=.48+.45*z+.085*normal.y;
  vec3 base=tint.rgb;
  if(guide>.5){
    if(surface>.9){
      // Preserve ramps, fine height variations and a ten-metre ground grid.
      vec2 uv=world.xy*.1;
      vec2 edge=abs(fract(uv-.5)-.5)/max(fwidth(uv),vec2(.0001));
      float grid=(1.-smoothstep(.0,1.1,min(edge.x,edge.y)))*smoothstep(.03,.15,1./(1.+length(fwidth(uv))*40.));
      light=clamp(.33+.53*z+.065*normal.y-.07*grid,0.,1.);
      if(deck<1000.)light=clamp(.73+.054*(world.z-deck)+.085*normal.y-.09*grid,0.,1.);
    }
  }else if (surface>.6 && surface<.9) {
    base=texture(ground,(world.xy-extent.xy)/extent.z).rgb;
  }else if(surface<.5) {
    float layer=round(tint.a*255.);
    if(layer==1.) {
      float grain=texture(patterns,vec3(mapping,0.)).r;
      base*=.89+.22*grain;
    }else if(layer>1.){
      vec4 texel=texture(patterns,vec3(mapping,layer-1.));
      base=mix(vec3(.32,.34,.35),texel.rgb,texel.a);
    }
  }
  float surfaceId=surface>.5 ? surface : .5;
  if(model>.5 && (guide>.5 || surface>.9)){
    // A consistent key light and separate values for roofs, vertical walls
    // and terrain keep the physical volumes legible at small scales.
    float lit=dot(normal,normalize(vec3(.55,-.71,.78)));
    light=clamp(.39+.38*lit+.16*abs(normal.z)+.13*z,.15,1.);
    if(surface>.9)light=clamp(.73+.18*lit,.4,1.);
  }
  albedo=vec4(base,guide>.5||moving>.5||surface>.9?1.:visibility(world,normal.z));
  if(model>.5){
    float rim=max(cut, max(slab.x-world.z,world.z-slab.y));
    float width=min(.38,max(.04,1.25*fwidth(rim)));
    if(rim>-width && fwidth(rim)>.002)surfaceId=.25;
  }
  // Spend more of the 16 depth bits near the eye so flat walls do not
  // acquire relief stripes when viewed at walking height.
  float linear=fly>.5 ? inversesqrt(gl_FragCoord.w*4000.) : gl_FragCoord.z;
  float depth=floor(clamp(linear,0.,1.)*65535.+.5);
  color=vec4(light, floor(depth/256.)/255.,mod(depth,256.)/255.,surfaceId);
}`;
// Accumulate the silhouettes of overlapping decks without sorting the mesh.
// The first attachment keeps the closest floor depth for picking and edges.
const scanFS = `#version 300 es
precision highp float;
in vec3 world;
uniform float surface, mono, deck, solid;
uniform vec2 interval;
layout(location=1) out vec4 ink;
void main(){
  if(deck<1000. && abs(world.z-deck)>2.2)discard;
  vec3 n=abs(normalize(cross(dFdx(world),dFdy(world))));
  if(surface>.9){
    float z=clamp((world.z-interval.x)/(interval.y-interval.x),0.,1.);
    vec3 ramp=mix(vec3(.13,.37,.84),vec3(.05,.8,.75),smoothstep(.0,.58,z));
    ramp=mix(ramp,vec3(1.,.61,.25),smoothstep(.63,1.,z));
    vec3 color=mix(ramp,vec3(.095,.56,.9),mono);
    ink=vec4(color*(.095+.06*n.z+.32*solid),0.);
  }else{
    float strength=surface>.5?.034:.011+.006*n.x+.009*n.y;
    ink=vec4(vec3(.56,.77,.90)*strength,0.);
  }
}`;
const postVS = `#version 300 es
out vec2 uv;
void main(){
  uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`;
// Compare neighbouring depths to draw relief edges and contact shadows at any zoom.
const postFS = `#version 300 es
precision highp float;
uniform sampler2D scene,albedoMap;
uniform float painted, moving, scan, edges, model;
uniform vec2 viewportRatio;
uniform vec2 pixel;
uniform float density,night,solo,focal;
in vec2 uv;
out vec4 color;
float depth(vec4 c){float d=dot(c.gb,vec2(256.,1.))/257.;return (focal>0.?d*d:d)*4000.;}
void main(){
  vec2 at=uv*viewportRatio;
  vec4 p=texture(scene,at);
  if(p.a<.1) discard;
  float d=depth(p), shade=0., ridge=0.;
  float px=focal>0. ? min(12.,focal/max(d,.2)) : density;
  for(int i=0;i<8;i++){
    if(moving>.5 && i%2==1)continue;
    float a=float(i)*.785398;
    vec2 dir=vec2(cos(a),sin(a))*pixel;
    vec4 s=texture(scene,at+dir*1.3);
    vec4 farS=moving>.5?vec4(0.):texture(scene,at+dir*clamp(px*4.,3.,12.));
    if(s.a>.1){
      float delta=(d-depth(s))*px;
      shade+=smoothstep(1.5,6.,delta);
      ridge+=smoothstep(1.8,7.,-delta);
    } else ridge+=.55;
    if(farS.a>.1) shade+=.8*smoothstep(1.5,8.,(d-depth(farS))*min(px,1.));
  }
  if(moving>.5){shade*=1.8;ridge*=1.8;}
  if(solo>.5 && p.a>.9) {shade*=.52;ridge*=.65;}
  float intensity=clamp(p.r*(1.-shade*.073)+ridge*.037,0.,1.);
  vec3 dark=mix(vec3(.083,.128,.12),vec3(.052,.085,.18),night);
  vec3 high=mix(vec3(.82,.87,.76),vec3(.66,.79,.98),night);
  if (p.a>.6 && p.a<.9) {
   dark=mix(vec3(.055,.105,.102),vec3(.043,.072,.132),night);
   high=mix(vec3(.46,.62,.54),vec3(.32,.45,.64),night);
  }
  if(p.a>.9) {
    dark=mix(vec3(.046,.155,.14),vec3(.05,.13,.26),night);
    high=mix(vec3(.55,.80,.68),vec3(.36,.78,.94),night);
    if(solo>.5)high=mix(vec3(.86,1.,.58),vec3(.63,.96,1.),night);
  }
  vec3 rgb=mix(dark,high,intensity*intensity+.04);
  if(model>.5 && p.a<.35){
    rgb=vec3(.99,.73,.24);
  }else if(model>.5 && (painted<.5 || p.a>.9)){
    vec3 paper=p.a>.9?vec3(.55,.96,.18):(p.a>.6?vec3(.39,.53,.49):vec3(.86,.91,.85));
    float occlusion=max(.30,1.-.075*shade);
    rgb=vec3(.026,.048,.052)+paper*(.14+.89*p.r*p.r)*occlusion;
    rgb+=min(4.,ridge)*vec3(.023,.036,.032);
  }else if(scan>.5){
    vec3 layers=texture(albedoMap,at).rgb;
    vec3 base=vec3(.035,.069,.087);
    float relief=clamp(.72+intensity*.63-shade*.047,.46,1.3);
    rgb=base+(.86-.86*exp(-layers*1.5))*relief;
    if(p.a<.9)rgb+=vec3(.095,.15,.17)*intensity*intensity;
    rgb+=edges*min(ridge,4.)*vec3(.022,.038,.044);
  }else if(solo>.5) {
    vec3 rim=mix(vec3(.71,.99,.27),vec3(.40,.93,1.),night);
    if(p.a>.9){
      vec3 low=mix(vec3(.10,.34,.31),vec3(.063,.225,.42),night);
      vec3 mid=mix(vec3(.39,.71,.54),vec3(.25,.57,.84),night);
      vec3 top=mix(vec3(.82,.92,.61),vec3(.68,.89,1.),night);
      rgb=mix(mix(low,mid,smoothstep(.31,.71,intensity)),top,smoothstep(.71,1.,intensity));
      rgb=mix(rgb,rim,min(.57,ridge*.13)*smoothstep(.65,3.,px));
    }else{
      vec3 tint=texture(albedoMap,at).rgb;
      vec3 context=mix(vec3(.057,.104,.098),vec3(.039,.071,.118),night);
      rgb=context+vec3(.17,.20,.22)*intensity*intensity;
      if(p.a<.6) rgb+=tint*.12*intensity+vec3(.03);
    }
  }else if(painted>.5 && p.a<.9) {
    vec4 sampleColor=texture(albedoMap,at);
    vec3 base=sampleColor.rgb;
    base=mix(vec3(dot(base,vec3(.27,.62,.11))),base,.93);
    vec3 ambient=mix(vec3(.055,.067,.082),vec3(.018,.038,.093),night);
    vec3 sun=mix(vec3(1.11,1.05,.98),vec3(.46,.76,1.06),night);
    float shadow=sampleColor.a;
    float bounce=clamp(.35+intensity*.90-shade*.022,.23,1.28)*mix(.58,1.,shadow);
    rgb=ambient+base*sun*bounce+ridge*.009;
    rgb=min(rgb,vec3(.75))+.25*(1.-exp(-max(vec3(0.),rgb-.75)*3.6));
  }
  color=vec4(rgb,1.);
}`;

function createGL(gl) {
  function program(vs, fs) {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return program;
  }
  const geo = program(meshVS, meshFS),
    post = program(postVS, postFS);
  const uniforms = (p, names) =>
    Object.fromEntries(names.split(' ').map((k) => [k, gl.getUniformLocation(p, k)]));
  const a = uniforms(
    geo,
    'origin right down eye frame heightRange ceiling surface fly patterns ground extent lightFrame sunlightDepth regionMask regionRect guide deck moving slab clipPlane model'
  );
  const b = uniforms(
    post,
    'scene pixel density solo night focal albedoMap painted moving viewportRatio scan edges model'
  );
  const scan = program(meshVS, scanFS);
  const scanUniforms = uniforms(scan, 'origin right down eye frame fly surface interval mono deck solid');
  const clearInk = new Float32Array(4);
  const sun = program(shadowVS, shadowFS);
  const sunlightUniforms = uniforms(sun, 'ceiling lightFrame');
  const shadow = gl.createTexture(),
    lightTarget = gl.createFramebuffer();
  const shadowSize = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  gl.activeTexture(gl.TEXTURE4);
  gl.bindTexture(gl.TEXTURE_2D, shadow);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.DEPTH_COMPONENT24,
    shadowSize,
    shadowSize,
    0,
    gl.DEPTH_COMPONENT,
    gl.UNSIGNED_INT,
    null
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindFramebuffer(gl.FRAMEBUFFER, lightTarget);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
    throw new Error('地图光照缓冲区不可用');
  const mask = gl.createTexture();
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, mask);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  let lastCut, lightFrame;
  function drawLayer(count, offset = 0) {
    // Bound the size of a single draw, including when running on software WebGL.
    const batch = 3 * 512 * 1024;
    for (let start = 0; start < count; start += batch)
      gl.drawElements(gl.TRIANGLES, Math.min(count - start, batch), gl.UNSIGNED_INT, (start + offset) * 4);
  }
  function updateLight(view) {
    if (view.solo || view.fast || view.model?.sliced || lastCut === view.ceiling) return;
    lastCut = view.ceiling;
    const [[x0, y0], [x1, y1]] = view.bounds;
    const r = view.region ?? { x0, y0, x1, y1 };
    lightFrame = [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, Math.max(r.x1 - r.x0, r.y1 - r.y0) * 1.23 + 104];
    gl.bindFramebuffer(gl.FRAMEBUFFER, lightTarget);
    gl.viewport(0, 0, shadowSize, shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.45, 2);
    gl.useProgram(sun);
    gl.uniform3fv(sunlightUniforms.lightFrame, lightFrame);
    gl.uniform1f(sunlightUniforms.ceiling, view.ceiling);
    for (const layer of layers)
      if (!layer.nav && !layer.mesh.context) {
        gl.bindVertexArray(layer.vao);
        drawLayer(layer.count);
      }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  function cutout(region) {
    gl.activeTexture(gl.TEXTURE5);
    gl.useProgram(geo);
    if (!region) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      gl.uniform4f(a.regionRect, 0, 0, 0, 0);
      return;
    }
    const { x0, x1, y0, y1 } = region;
    const span = Math.max(x1 - x0, y1 - y0) + 24,
      ox = x0 - 12,
      oy = y0 - 12;
    const n = 384,
      pixels = new Uint8Array(n * n);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        // Allow panels to overhang the ground edge, but cut away disconnected
        // parts of very large shared objects such as water planes.
        const x = ox + ((i + 0.5) * span) / n,
          y = oy + ((j + 0.5) * span) / n;
        pixels[j * n + i] = region.contains(x, y) ? 255 : region.contains(x, y, 6) ? 128 : 0;
      }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, pixels);
    gl.uniform4f(a.regionRect, ox, oy, span, span);
  }
  const tex = gl.createTexture(),
    albedo = gl.createTexture();
  const depth = gl.createRenderbuffer(),
    target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  for (const [i, attachment] of [tex, albedo].entries()) {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, attachment);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, attachment, 0);
  }
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  gl.disable(gl.DITHER);
  const patterns = gl.createTexture(),
    ground = gl.createTexture();
  let layers = [],
    width = 0,
    height = 0,
    region = null;
  function set(meshes, art) {
    for (const { vao, positions, elements, section, attributes } of layers) {
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(positions);
      gl.deleteBuffer(elements);
      if (section) gl.deleteBuffer(section);
      if (attributes) gl.deleteBuffer(attributes);
    }
    region = null;
    layers = [];
    lastCut = undefined;
    if (!meshes.length) return;
    gl.useProgram(geo);
    const { strip, soil, extent } = art ?? { strip: { width: 1, height: 1, data: null }, extent: [0, 0, 1] };
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, patterns);
    gl.texImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      gl.RGBA8,
      strip.width,
      strip.width,
      strip.height / strip.width,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      strip.data
    );
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.uniform1i(a.patterns, 2);
    gl.uniform1i(a.sunlightDepth, 4);
    gl.uniform1i(a.regionMask, 5);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, ground);
    if (soil)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        soil.width,
        soil.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        soil.data
      );
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(a.ground, 3);
    gl.uniform3fv(a.extent, extent);
    cutout(null);
    layers = meshes.map((mesh, i) => {
      const { vertices, indices } = mesh;
      const vao = gl.createVertexArray(),
        positions = gl.createBuffer(),
        elements = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, positions);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      let attributes;
      if (mesh.attributes) {
        attributes = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, attributes);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.attributes, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.HALF_FLOAT, false, 8, 0);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 8, 4);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return {
        vao,
        positions,
        elements,
        section: null,
        capacity: 0,
        attributes,
        mesh,
        count: indices.length,
        nav: i === 0,
        land: mesh.land,
      };
    });
  }
  function isolate(next) {
    if (next === region) return;
    region = next;
    lastCut = undefined;
    cutout(region);
    for (const layer of layers) {
      const ix = regionIndices(layer.mesh, region);
      gl.bindVertexArray(layer.vao);
      // Keep the full map resident. Returning from a landmark only changes a
      // binding instead of uploading millions of triangle indices again.
      if (region) {
        layer.section ??= gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, layer.section);
        if (ix.byteLength > layer.capacity) {
          layer.capacity = ix.byteLength;
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.DYNAMIC_DRAW);
        } else if (ix.length) gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, ix);
      } else {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, layer.elements);
      }
      layer.count = ix.length;
    }
    gl.bindVertexArray(null);
  }
  let activeWidth, activeHeight;
  function draw(view) {
    isolate(view.region);
    updateLight(view);
    const { origin, right, down, eye, w, h, scale, ceiling, range, solo, night } = view;
    const cw = gl.canvas.width,
      ch = gl.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    // During motion use a smaller subrectangle of the existing attachments.
    // Resizing the canvas on every wheel or pointer event stalls several drivers.
    const quality = view.fast ? (view.focal ? 0.48 : 0.66) : 1;
    activeWidth = Math.max(1, Math.round(cw * quality));
    activeHeight = Math.max(1, Math.round(ch * quality));
    gl.viewport(0, 0, activeWidth, activeHeight);
    if (cw !== width || ch !== height) {
      width = cw;
      height = ch;
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, cw, ch);
      for (const i of [0, 1]) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cw, ch, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error('地图渲染缓冲区不可用');
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(geo);
    for (const [name, value] of Object.entries({ origin, right, down, eye })) gl.uniform3fv(a[name], value);
    const size = view.focal || scale;
    gl.uniform1f(a.fly, view.focal ? 1 : 0);
    gl.uniform2f(a.frame, (2 * size) / w, (2 * size) / h);
    gl.uniform1f(a.ceiling, ceiling);
    gl.uniform2f(a.slab, view.floor ?? -2000, ceiling);
    gl.uniform3fv(a.lightFrame, lightFrame || [0, 0, 1]);
    gl.uniform2fv(a.heightRange, range);
    gl.uniform1f(a.guide, +solo);
    gl.uniform1f(a.deck, view.level ?? 2000);
    // Keep baked shadows during orbit. Sliced views must not receive shadows from hidden roofs.
    gl.uniform1f(a.moving, +(view.model?.sliced || lastCut !== ceiling));
    const model = view.model;
    gl.uniform1f(a.model, +!!model);
    gl.uniform4fv(a.clipPlane, model?.plane || [0, 0, 0, 2000]);
    const drawScan = view.scan ? [] : null;
    // The navigation pass gets independent depth. Roofs no longer hide the
    // accessible floor, while overlapping stairs still occlude each other.
    // Offsetting the eye rather than rebuilding vertices keeps clipping
    // and shading in original world space. All slices share a depth buffer.
    for (const band of model?.bands || [null]) {
      if (band) gl.uniform2f(a.slab, band.low, band.high);
      for (let i = 1; i <= layers.length; i++) {
        const { nav, land, vao, count, mesh } = layers[i % layers.length];
        if (model) {
          if (nav ? !model.floors : !!mesh.context !== model.lightweight) continue;
          gl.uniform3f(a.origin, origin[0], origin[1], origin[2] - band.shift - (nav ? 0.16 : 0));
        } else if (nav) {
          if (!solo) continue;
          gl.clear(gl.DEPTH_BUFFER_BIT);
        } else if (view.navOnly || !!mesh.context !== (solo || view.preview)) continue;
        gl.uniform1f(a.surface, nav ? 1 : land ? 0.75 : 0);
        gl.bindVertexArray(vao);
        const runs = visibleRuns(mesh, view, count, band?.shift);
        if (drawScan) drawScan.push({ vao, runs, nav, land });
        for (let j = 0; j < runs.length; j += 2) drawLayer(runs[j + 1] - runs[j], runs[j]);
      }
    }
    gl.disable(gl.DEPTH_TEST);
    if (drawScan) {
      gl.drawBuffers([gl.NONE, gl.COLOR_ATTACHMENT1]);
      gl.clearBufferfv(gl.COLOR, 1, clearInk);
      // A plan should show the nearest walkable surface at each pixel.
      // Reserve additive, see-through accumulation for the X-ray view.
      if (view.solid) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
      } else {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
      }
      gl.useProgram(scan);
      for (const [name, value] of Object.entries({ origin, right, down, eye }))
        gl.uniform3fv(scanUniforms[name], value);
      gl.uniform1f(scanUniforms.fly, 0);
      gl.uniform2f(scanUniforms.frame, (2 * size) / w, (2 * size) / h);
      gl.uniform2fv(scanUniforms.interval, view.interval);
      gl.uniform1f(scanUniforms.mono, +view.mono);
      gl.uniform1f(scanUniforms.deck, view.level ?? 2000);
      gl.uniform1f(scanUniforms.solid, +!!view.solid);
      for (const { vao, runs, nav, land } of drawScan) {
        gl.uniform1f(scanUniforms.surface, nav ? 1 : land ? 0.75 : 0);
        gl.bindVertexArray(vao);
        for (let j = 0; j < runs.length; j += 2) drawLayer(runs[j + 1] - runs[j], runs[j]);
      }
      gl.disable(gl.BLEND);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.DEPTH_TEST);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, cw, ch);
    gl.useProgram(post);
    gl.uniform2f(b.viewportRatio, activeWidth / cw, activeHeight / ch);
    gl.uniform1i(b.scene, 0);
    gl.uniform1i(b.albedoMap, 1);
    gl.uniform1f(b.painted, +view.painted);
    gl.uniform1f(b.moving, +view.fast);
    gl.uniform2f(b.pixel, 1 / cw, 1 / ch);
    gl.uniform1f(b.density, (scale * activeWidth) / w);
    gl.uniform1f(b.focal, (view.focal * activeWidth) / w);
    gl.uniform1f(b.night, +night);
    gl.uniform1f(b.solo, +solo);
    gl.uniform1f(b.scan, +!!view.scan);
    gl.uniform1f(b.model, +!!model);
    gl.uniform1f(b.edges, +!!view.edges);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function pick(u, v, fly, onPath) {
    const p = new Uint8Array(4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
    gl.readPixels(
      Math.floor(u * activeWidth),
      activeHeight - 1 - Math.floor(v * activeHeight),
      1,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      p
    );
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    if (onPath && p[3] < 246) return null;
    if (!p[3]) return null;
    const d = (256 * p[1] + p[2]) / 65535;
    return fly ? d * d * 4000 : d * 4000 - 2000;
  }
  return { set, draw, pick };
}

export function renderer(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: false });
  if (gl) return { ...createGL(gl), gpu: true };
  return software(canvas);
}

// Browsers with GPU acceleration disabled can still explore the same 3D geometry.
// Rasterize at a bounded resolution and use a depth buffer for stacked floors.
function software(canvas) {
  const ctx = canvas.getContext('2d');
  let data = [],
    pixels,
    depth;
  let art, region;
  // UVs are binary16 pairs, identical to the WebGL HALF_FLOAT attribute.
  const half = Float32Array.from({ length: 65536 }, (_, bits) => {
    const exponent = (bits >> 10) & 31,
      frac = bits & 1023;
    return (bits & 0x8000 ? -1 : 1) * (exponent ? (1 + frac / 1024) * 2 ** (exponent - 15) : frac * 2 ** -24);
  });
  function set(meshes, materials) {
    art = materials;
    region = null;
    data = meshes.map((mesh) => ({
      ...mesh,
      active: mesh.indices,
      screen: new Float32Array(mesh.vertices.length + 6),
    }));
  }
  function draw(view) {
    const { origin, right, down, eye, ceiling, range, solo, night } = view;
    const w = canvas.width,
      h = canvas.height,
      scale = (view.scale * w) / view.w;
    if (!pixels || pixels.width !== w || pixels.height !== h) {
      pixels = ctx.createImageData(w, h);
      depth = new Float32Array(w * h);
    }
    depth.fill(-Infinity);
    const rgb = pixels.data;
    const focal = (view.focal * w) / view.w;
    rgb.fill(0);
    if (view.region !== region) {
      region = view.region;
      for (const mesh of data) mesh.active = regionIndices(mesh, region);
    }
    const model = view.model;
    for (const band of model?.bands || [null]) {
      for (let pass = 1; pass <= data.length; pass++) {
        const i = pass % data.length;
        const { vertices: v, active: ix, screen: s, land, attributes, context } = data[i];
        if (model) {
          if (!i ? !model.floors : !!context !== model.lightweight) continue;
        } else if (!i) {
          if (!solo) continue;
          depth.fill(-Infinity);
        } else if (view.navOnly || !!context !== (solo || view.preview)) continue;
        // Reserve two vertices for near-plane intersections in perspective mode.
        const clipped = new Float32Array(6),
          clippedUV = new Float32Array(6);
        const colored = view.painted && (!solo || model) && !!i;
        const tex = land ? art?.soil : art?.strip;
        const [ox, oy, span] = art?.extent || [0, 0, 1];
        let paint = 0;
        function mapping(p, m) {
          if (land) return (position(p + m) - (m ? oy : ox)) / span;
          if (p >= v.length) return clippedUV[p - v.length + m];
          return half[(attributes[2 * (p / 3)] >>> (m * 16)) & 65535];
        }
        for (let j = 0; j < v.length; j += 3) {
          const x = v[j] - origin[0],
            y = v[j + 1] - origin[1],
            z = v[j + 2] - origin[2] + (band ? band.shift + (i ? 0 : 0.16) : 0);
          const d = x * eye[0] + y * eye[1] + z * eye[2];
          // Leave points behind the near plane in camera space until clipped.
          const behind = focal && d > -0.2;
          const k = behind ? 1 : focal ? -focal / d : scale;
          s[j] = (behind ? 0 : w / 2) + k * (x * right[0] + y * right[1] + z * right[2]);
          s[j + 1] = (behind ? 0 : h / 2) + k * (x * down[0] + y * down[1] + z * down[2]);
          s[j + 2] = d;
        }
        const runs = visibleRuns(data[i], view, ix.length, band?.shift);
        for (let chunk = 0; chunk < runs.length; chunk += 2)
          for (let j = runs[chunk]; j < runs[chunk + 1]; j += 3) {
            const a = ix[j] * 3,
              b = ix[j + 1] * 3,
              c = ix[j + 2] * 3;
            if (attributes) paint = attributes[ix[j] * 2 + 1];
            if (focal && Math.max(s[a + 2], s[b + 2], s[c + 2]) > -0.2) {
              if (Math.min(s[a + 2], s[b + 2], s[c + 2]) > -0.2) continue;
              const polygon = [];
              let next = 0;
              for (const [p, q] of [
                [a, b],
                [b, c],
                [c, a],
              ]) {
                const dp = -s[p + 2],
                  dq = -s[q + 2];
                if (dp >= 0.2) polygon.push(p);
                if (dp >= 0.2 === dq >= 0.2) continue;
                const t = (0.2 - dp) / (dq - dp);
                for (let m = 0; m < 3; m++) clipped[next + m] = v[p + m] + t * (v[q + m] - v[p + m]);
                for (let m = 0; m < 2; m++) {
                  if (colored) clippedUV[next + m] = mapping(p, m) * (1 - t) + mapping(q, m) * t;
                  const mid = (m ? h : w) / 2;
                  const x = dp < 0.2 ? s[p + m] : ((s[p + m] - mid) * dp) / focal;
                  const y = dq < 0.2 ? s[q + m] : ((s[q + m] - mid) * dq) / focal;
                  s[v.length + next + m] = mid + ((x + t * (y - x)) * focal) / 0.2;
                }
                s[v.length + next + 2] = -0.2;
                polygon.push(v.length + next);
                next += 3;
              }
              for (let m = 2; m < polygon.length; m++) triangle(polygon[0], polygon[m - 1], polygon[m]);
            } else triangle(a, b, c);
          }
        function position(p) {
          return p < v.length ? v[p] : clipped[p - v.length];
        }
        function triangle(a, b, c) {
          const z = position(a + 2),
            zb = position(b + 2) - z,
            zc = position(c + 2) - z;
          if (Math.min(z, z + zb, z + zc) > ceiling) return;
          if (band && (Math.min(z, z + zb, z + zc) >= band.high || Math.max(z, z + zb, z + zc) < band.low))
            return;
          const ax = s[a],
            ay = s[a + 1],
            bx = s[b] - ax,
            by = s[b + 1] - ay,
            cx = s[c] - ax,
            cy = s[c + 1] - ay;
          const det = bx * cy - by * cx;
          if (Math.abs(det) < 0.01) return;
          const x0 = Math.max(0, Math.ceil(Math.min(ax, s[b], s[c]))),
            x1 = Math.min(w - 1, Math.max(ax, s[b], s[c]));
          const y0 = Math.max(0, Math.ceil(Math.min(ay, s[b + 1], s[c + 1]))),
            y1 = Math.min(h - 1, Math.max(ay, s[b + 1], s[c + 1]));
          if (x1 < x0 || y1 < y0) return;
          const ux = position(b) - position(a),
            uy = position(b + 1) - position(a + 1),
            vx = position(c) - position(a),
            vy = position(c + 1) - position(a + 1);
          const nx = uy * zc - zb * vy,
            ny = zb * vx - ux * zc,
            nz = ux * vy - uy * vx;
          const lit =
            Math.abs(nx * 0.45 - ny * 0.55 + nz * 0.7) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
          const layer = paint >>> 24;
          const textured = colored && (land || layer > 1);
          const axUV = textured ? mapping(a, 0) : 0,
            ayUV = textured ? mapping(a, 1) : 0;
          const bxUV = textured ? mapping(b, 0) - axUV : 0,
            byUV = textured ? mapping(b, 1) - ayUV : 0;
          const cxUV = textured ? mapping(c, 0) - axUV : 0,
            cyUV = textured ? mapping(c, 1) - ayUV : 0;
          for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
              const u = ((x - ax) * cy - (y - ay) * cx) / det,
                t = (bx * (y - ay) - by * (x - ax)) / det;
              if (u < 0 || t < 0 || t + u > 1) continue;
              const k = y * w + x;
              const d = focal
                ? 1 / ((1 - u - t) / s[a + 2] + u / s[b + 2] + t / s[c + 2])
                : s[a + 2] + u * (s[b + 2] - s[a + 2]) + t * (s[c + 2] - s[a + 2]);
              if (d <= depth[k] || (focal && d < -4000)) continue;
              const alt = focal ? z + d * ((u * zb) / s[b + 2] + (t * zc) / s[c + 2]) : z + u * zb + t * zc;
              if (alt > ceiling || alt < (view.floor ?? -2000) ||
                (!i && view.level != null && Math.abs(alt - view.level) > 2.2)) continue;
              let rim = false;
              if (band) {
                const [px, py, pz, c] = model.plane;
                const cut =
                  px * (position(a) + ux * u + vx * t) +
                  py * (position(a + 1) + uy * u + vy * t) +
                  pz * alt -
                  c;
                if (cut > 0 || alt < band.low || alt >= band.high) continue;
                rim = Math.max(cut, band.low - alt, alt - band.high) > -0.13;
              }
              if (region) {
                const ub = focal ? (u * d) / s[b + 2] : u,
                  uc = focal ? (t * d) / s[c + 2] : t;
                if (
                  !region.contains(
                    position(a) + ux * ub + vx * uc,
                    position(a + 1) + uy * ub + vy * uc,
                    attributes ? 6 : 0
                  )
                )
                  continue;
              }
              depth[k] = d;
              const light =
                (land ? 0.76 : 1) *
                Math.min(
                  1,
                  (i ? 0.14 : 0.26) + 0.5 * lit + (0.24 * (alt - range[0])) / (range[1] - range[0])
                );
              if (model && (rim || !colored)) {
                const shade = 0.25 + light * 0.8;
                rgb[k * 4] = rim ? 255 : shade * (!i ? 122 : land ? 93 : 211);
                rgb[k * 4 + 1] = rim ? 182 : shade * (!i ? 236 : land ? 131 : 226);
                rgb[k * 4 + 2] = rim ? 54 : shade * (!i ? 35 : land ? 124 : 211);
                rgb[k * 4 + 3] = 255;
                continue;
              }
              if (view.scan && !i) {
                const [lo, hi] = view.interval;
                const t = Math.max(0, Math.min(1, (alt - lo) / (hi - lo)));
                const high = Math.max(0, t - 0.6) * 2.5;
                rgb[k * 4] = light * (view.mono ? 38 : 24 + 187 * high);
                rgb[k * 4 + 1] = light * (view.mono ? 161 : 100 + 86 * Math.min(1, t * 2) - 40 * high);
                rgb[k * 4 + 2] = light * (view.mono ? 209 : 193 - 132 * high);
                rgb[k * 4 + 3] = 255;
                continue;
              }
              if (!model && solo && i) {
                rgb[k * 4] = 20 + light * 49;
                rgb[k * 4 + 1] = 28 + light * 56;
                rgb[k * 4 + 2] = 26 + light * 64;
                rgb[k * 4 + 3] = 255;
                continue;
              }
              if (colored) {
                let red = paint & 255,
                  green = (paint >> 8) & 255,
                  blue = (paint >> 16) & 255;
                if (textured) {
                  const bWeight = focal ? (u * d) / s[b + 2] : u,
                    cWeight = focal ? (t * d) / s[c + 2] : t;
                  const aU = axUV + bxUV * bWeight + cxUV * cWeight,
                    aV = ayUV + byUV * bWeight + cyUV * cWeight;
                  const x = Math.floor((aU - Math.floor(aU)) * tex.width);
                  const y =
                    Math.floor((aV - Math.floor(aV)) * tex.width) + (land ? 0 : layer - 1) * tex.width;
                  const pos = 4 * (x + y * tex.width),
                    alpha = tex.data[pos + 3] / 255;
                  red = tex.data[pos] * alpha + 78 * (1 - alpha);
                  green = tex.data[pos + 1] * alpha + 86 * (1 - alpha);
                  blue = tex.data[pos + 2] * alpha + 89 * (1 - alpha);
                }
                const level = 0.26 + light * 1.32;
                rgb[k * 4] = 11 + red * level * (night ? 0.48 : 1.05);
                rgb[k * 4 + 1] = 15 + green * level * (night ? 0.75 : 1);
                rgb[k * 4 + 2] = 20 + blue * level * (night ? 1.13 : 0.96);
                rgb[k * 4 + 3] = 255;
                continue;
              }
              rgb[k * 4] = light * (night ? 123 : i ? 195 : solo ? 157 : 117);
              rgb[k * 4 + 1] = light * (night ? 181 : i ? 211 : 224);
              rgb[k * 4 + 2] = light * (night ? 250 : i ? 190 : 178);
              rgb[k * 4 + 3] = 255;
            }
        }
      }
    }
    if (!view.scan || view.edges)
      for (let k = w + 1; k < w * h; k++) {
        if ((Math.max(depth[k - 1], depth[k - w]) - depth[k]) * scale > 1.6) {
          for (let i = 0; i < 3; i++) rgb[k * 4 + i] *= 0.55;
        }
      }
    ctx.putImageData(pixels, 0, 0);
  }
  function pick(u, v) {
    const d = depth[Math.floor(v * canvas.height) * canvas.width + Math.floor(u * canvas.width)];
    return Number.isFinite(d) ? -d : null;
  }
  return { set, draw, pick, gpu: false };
}
