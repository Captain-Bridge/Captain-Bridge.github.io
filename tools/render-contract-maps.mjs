// 在本地预览站点的浏览器环境中执行。直接从三维互动地图的场景、地形和游戏材质绘制正投影。
export async function renderContractMap(slug) {
  const dir = location.origin + '/map/atlas/';
  const { renderer, fetchMesh, loadSurface } = await import(dir + 'terrain.js');
  const { Camera } = await import(dir + 'camera.js');
  const { zones } = await (await fetch(dir + 'zones.json')).json();
  const { scene, bounds: [lo, hi] } = zones.find(z => z.slug === slug);
  const { ground } = (await (await fetch(dir + 'surfaces.json')).json())[scene];
  const canvas = document.createElement('canvas');
  const size = canvas.width = canvas.height = 1920;
  const engine = renderer(canvas);
  if (!engine.gpu) throw new Error('生成合约底图需要 WebGL 2');
  const names = [slug + '.nav', scene + '.scene'];
  if (scene === 'dire-marsh') names.push(slug + '.detail');
  if (ground) names.push(scene + '.land');
  const [meshes, strip, soil] = await Promise.all([
    Promise.all(names.map(n => fetchMesh(dir + n + '.bin'))),
    loadSurface(dir + scene + '.paint.webp'),
    ground ? loadSurface(dir + scene + '.land.webp') : null,
  ]);
  if (ground) meshes.at(-1).land = true;
  engine.set(meshes, { strip, soil, extent: ground ? [...ground.origin, ground.span] : [0, 0, 1] });
  const cam = new Camera();
  cam.origin = lo.map((x, i) => (x + hi[i]) / 2);
  cam.orient(scene === 'cryo-archive' ? Math.PI / 2 : 0, 0);
  const scale = size / Math.max(hi[0] - lo[0], hi[1] - lo[1]);
  engine.draw({ ...cam.view(size, size, scale, 0), solo: false, painted: true, preview: false,
    range: [lo[2], hi[2]], bounds: [lo, hi], night: slug.endsWith('-night'), ceiling: 2000 });
  const url = canvas.toDataURL('image/webp', 0.82);
  canvas.getContext('webgl2').getExtension('WEBGL_lose_context')?.loseContext();
  return url;
}
