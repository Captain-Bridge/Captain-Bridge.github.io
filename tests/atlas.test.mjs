import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { filterIntros, introGroups, introSpeaker } from '../source/map/intros/catalog.mjs';

const read = (path) => readFile(new URL('../' + path, import.meta.url));
const atlas = 'public/map/atlas/';
const { build, zones, assets } = JSON.parse(await read(atlas + 'zones.json'));
const surfaces = JSON.parse(await read(atlas + 'surfaces.json'));
const loadModule = async (name) =>
  import('data:text/javascript;base64,' + (await read(atlas + name)).toString('base64'));
const { landmarkRegion } = await loadModule('regions.js');
const { footprint, splitHeights } = await loadModule('structure.js');
const { navigationLevels, walkingSurface, passageHeading } = await loadModule('floors.js');
const { fetchMesh, regionIndices, visibleRuns } = await loadModule('terrain.js');
const { classify, layerKey, matches, packPins, withinSlice, symbol, nearbyPoints } =
  await loadModule('pins.js');

test('individual map files keep their own cache key across unrelated changes', async () => {
  const files = (await readdir(new URL('../' + atlas, import.meta.url))).filter(name => /\.(?:bin|gz|webp)$/.test(name));
  assert.deepEqual(Object.keys(assets).sort(), files.sort());
  for (const name of files) {
    const hash = createHash('sha256').update(await read(atlas + name)).digest('hex');
    assert.equal(assets[name], hash.slice(0, 12), name);
  }
});

test('all game POI entries and the six map views are reachable', async () => {
  assert.equal(build, '27320986');
  assert.deepEqual(
    zones.map((z) => z.slug),
    ['perimeter', 'dire-marsh', 'dire-marsh-night', 'outpost', 'cryo-archive', 'limbo']
  );
  assert.match(String(await read('public/index.html')), /href="\/map\/"/);
  const primary = new Set(),
    sources = new Set(),
    locks = new Set();
  for (const {
    points,
    slug,
    bounds: [lo, hi],
  } of zones) {
    const page = String(await read('public/map/' + slug + '/index.html'));
    assert.match(page, /href="\/map\/" class="is-current"/);
    assert.match(page, /src="\/map\/atlas\/atlas.js\?v=/);
    assert.match(page, /id="view-fly"/);
    assert.doesNotMatch(page, /map-engine|map\/tiles/);
    assert.equal(new Set(points.map((p) => p.id)).size, points.length);
    for (const p of points) {
      assert.ok(p.name && /^[0-9A-F]{8}\/\d+$/.test(p.source));
      assert.ok(
        p.xyz.length === 3 && p.xyz.every((n, i) => Number.isFinite(n) && n >= lo[i] - 6 && n <= hi[i] + 6),
        p.name
      );
      sources.add(p.source);
      if (p.kind === 'poi') {
        primary.add(p.source);
        assert.ok(p.en && p.text);
      }
      if (p.kind === 'lock') locks.add(p.source);
    }
  }
  assert.equal(primary.size, 33);
  for (let i = 0; i < 33; i++) assert.ok(primary.has('80A8418B/' + i));
  assert.equal(locks.size, 27);
  assert.equal(sources.size, 1929);
  const [, day, night] = zones;
  assert.equal(day.scene, night.scene);
  assert.notEqual(day.nav, night.nav);
  // The landmarks share placement data, but the two scenes have separate cameras and lighting.
  const landmarks = zone => zone.points.filter(p => p.kind === 'poi').map(({ view, ...p }) => p);
  assert.deepEqual(landmarks(day), landmarks(night));
  assert.equal(day.points.filter((p) => p.name === '网络信号塔').length, 0);
  assert.equal(night.points.filter((p) => p.name === '网络信号塔').length, 7);
  assert.ok(zones[0].points.some((p) => p.name === '储水库仓库' && p.kind === 'lock'));
  assert.equal(new Set(zones[4].points.filter((p) => p.kind === 'vault').map((p) => p.name)).size, 7);
});

test('each atlas marker uses its own scene and placement, without copying contract views', async () => {
  const counts = { m: 0, p: 0, n: 0, reused: 0 };
  for (const {slug, points} of zones) {
    const folder = section => new URL(`../public/${section}/views/${slug}/`, import.meta.url);
    const files = new Set(await readdir(folder('map')));
    const shared = new Set(slug === 'limbo' ? [] : await readdir(folder('contracts')));
    for (const p of points) {
      const [file] = p.view.split('/').slice(-1);
      assert.ok('mpn'.includes(file[0]));
      assert.equal(file.slice(1), '-' + p.id + '.webp');
      const common = shared.has(file);
      assert.equal(p.view, `/${common ? 'contracts' : 'map'}/views/${slug}/${file}`);
      if (common) counts.reused++;
      else assert.ok(files.delete(file), p.view);
      counts[file[0]]++;
    }
    assert.equal(files.size, 0, slug);
  }
  assert.deepEqual(counts, { m: 1648, p: 1034, n: 13, reused: 1237 });
});

test('entry dialogue keeps ordered lines, alternate signals and both subtitle tracks', async () => {
  const entries = JSON.parse(await read(atlas + 'intros.json'));
  assert.equal(entries.length, 294);
  assert.equal(entries.filter(r => r.group === 'challenge').length, 5);
  assert.equal(entries.filter(r => r.lines.length === 2).length, 1);
  const overrides = entries.filter(r => r.override);
  assert.ok(entries.flatMap(r => r.lines).every(line => introSpeaker(line, false) === 'ONI'));
  assert.deepEqual(overrides.map(r => r.group), ['perimeter', 'dire-marsh']);
  for (const row of overrides) {
    assert.equal(row.lines[0].zh, '异常信号覆盖…');
    assert.equal(row.override.length, 4);
    assert.ok(row.override.every(line => introSpeaker(line, false) === '杜兰德尔' && introSpeaker(line, true) === 'Durandal'));
  }
  const lines = entries.flatMap(r => [...r.lines, ...(r.override || [])]);
  assert.equal(lines.length, 303);
  assert.equal(new Set(lines.map(l => l.clip)).size, lines.length);
  assert.ok(lines.every(l => l.zh.trim() && l.en.trim() && /^[0-9A-F]{8}$/.test(l.clip)));
  assert.deepEqual((await readdir(new URL('../public/map/atlas/intro/', import.meta.url))).sort(),
    lines.map(l => l.clip + '.m4a').sort());
});

test('the standalone intro player shares both subtitle languages and preserves the full event when searching', async () => {
  const entries = JSON.parse(await read(atlas + 'intros.json'));
  const keys = Object.keys(introGroups(false));
  assert.deepEqual(keys, Object.keys(introGroups(true)));
  assert.deepEqual(keys.map(key => filterIntros(entries, key, '').length), [294, 83, 5, 55, 53, 33, 37, 28, 2]);
  for (const name of ['杜兰德尔', 'DURANDAL']) {
    assert.deepEqual(filterIntros(entries, 'all', name), entries.filter(row => row.override));
  }
  for (const name of ['德莱厄斯', 'Darius']) {
    const mentions = filterIntros(entries, 'all', name);
    assert.deepEqual(mentions.flatMap(row => row.lines.map(line => [line.clip, line.speaker])), [['80BAC99F', 'ONI']]);
  }
  for (const term of ['80bacab4', '蜡烛噼啪', 'candles SPIT']) {
    const result = filterIntros(entries, 'override', term);
    assert.equal(result.length, 1);
    assert.equal(result[0].lines[0].zh, '异常信号覆盖…');
    assert.equal(result[0].override.length, 4);
    assert.equal(filterIntros(entries, 'dire-marsh-night', term).length, 0);
  }
  const [pair] = filterIntros(entries, 'common', 'their final moments');
  assert.deepEqual(pair.lines.map(part => part.clip), ['80BAC866', '80BAC8AF']);
  for (const folder of ['public/', 'public/en/']) {
    const search = JSON.parse(await read(folder + 'site-search.json'));
    const route = folder === 'public/' ? '/map/intros/?group=override' : '/en/map/intros/?group=override';
    assert.ok(search.some(([title, , path]) => path === route && /杜兰德尔|Durandal/.test(title)));
    const page = String(await read(folder + 'map/intros/index.html'));
    const version = page.match(/\/map\/intros\/archive\.mjs\?v=(\w+)/)[1];
    assert.ok(page.includes('/map/atlas/intros.json?v=' + version));
    assert.ok(page.includes(folder === 'public/' ? '疾行开局通讯' : 'Run intros'));
    assert.doesNotMatch(page, /\.m4a|data:audio/);
  }
});

test('every landmark has an isolated volume containing its own marker', () => {
  const exact = new Set(),
    approximate = new Set();
  for (const zone of zones) {
    const points = zone.points.filter((p) => p.kind === 'poi');
    for (const point of points) {
      const r = landmarkRegion(zone, point);
      assert.ok(r.x0 < r.x1 && r.y0 < r.y1 && r.low < r.high, point.name);
      assert.ok(r.contains(point.xyz[0], point.xyz[1]) && r.includes(point), point.name);
      assert.ok(!r.contains(r.x1 + 30, r.y1 + 30));
      assert.deepEqual(points.filter(r.includes), [point]);
      if (r.approximate) approximate.add(zone.scene + '/' + point.name);
      else {
        exact.add(point.id);
        assert.ok(point.regions.every((r) => /^[0-9A-F]{8}$/.test(r.shape) && r.outline.length >= 3));
      }
    }
  }
  assert.equal(exact.size, 32);
  assert.deepEqual([...approximate], ['limbo/核心']);
});

test('game marker references, dedicated facility layers and searchable names', async () => {
  const page = String(await read('public/map/index.html'));
  const unique = new Map(zones.flatMap((z) => z.points.map((p) => [p.source, p])));
  assert.equal([...unique.values()].filter((p) => p.marker).length, 1507);
  assert.equal([...unique.values()].filter((p) => p.kind === 'hazard').length, 148);
  const kinds = ['poi', 'area', 'lock', 'vault', 'exit', 'device', 'cache', 'mission', 'enemy', 'hazard'];
  const types = Object.fromEntries(kinds.map((k) => [k, [k]]));
  for (const { points } of zones) {
    const layers = classify(points, types);
    assert.equal(
      layers.reduce((sum, l) => sum + l.count, 0),
      points.length
    );
    for (const p of points) {
      assert.ok(page.includes('id="i-' + symbol(p) + '"'));
      if (p.marker) assert.match(p.marker, /^[0-9A-F]{8}$/);
      if (p.kind === 'device') assert.equal(layerKey(p), p.name);
    }
  }
  const cryo = zones[4].points;
  assert.equal(cryo.filter((p) => matches(p, 'scan station', types)).length, 20);
  assert.equal(cryo.filter((p) => p.name === '实验室电梯').length, 2);
  assert.equal(cryo.filter((p) => matches(p, 'battery', types)).length, 3);
  assert.equal(zones[0].points.filter((p) => matches(p, 'TAD', types)).length, 15);
});

test('nearby uses 3D distance and preserves the sign of the height difference', () => {
  const center = { id: 'self', xyz: [10, 5, 2] };
  const points = [
    center,
    { id: 'below', xyz: [10, 5, -7] },
    { id: 'east', xyz: [13, 9, 2] },
    { id: 'above', xyz: [10, 5, 9] },
    { id: 'too-far', xyz: [11, 5, 62] },
  ];
  assert.deepEqual(
    nearbyPoints(points, center).map((p) => [p.point.id, p.distance, p.dz]),
    [
      ['east', 5, 0],
      ['above', 7, 7],
      ['below', 9, -9],
    ]
  );
});

test('coincident deck markers stay selectable and respect section planes', () => {
  const r = footprint({ xyz: [2, 2, 3] }, 10);
  const view = { region: r, model: { bands: [{ low: -3, high: 9 }], plane: [0, 0, 1, 4] } };
  assert.equal(withinSlice([2, 2, 4], view), true);
  for (const point of [
    [2, 2, 5],
    [22, 2, 1],
    [2, 2, -4],
  ])
    assert.equal(withinSlice(point, view), false);
  const rects = [0, 0, 2, 80].map((l, i) => ({ l, t: 4, r: l + 26, b: 30, i }));
  assert.deepEqual(
    packPins(rects).map((g) => g.map((x) => x.i)),
    [[0, 1, 2], [3]]
  );
  const mesh = { chunks: [{ x: 0, y: 0, z: 30, radius: 1, end: 3 }] };
  const side = {
    origin: [0, 0, 0],
    right: [1, 0, 0],
    down: [0, 0, 1],
    eye: [0, 1, 0],
    w: 12,
    h: 12,
    scale: 1,
    ceiling: 100,
  };
  assert.deepEqual(visibleRuns(mesh, side, 3), []);
  assert.deepEqual(visibleRuns(mesh, side, 3, -30), [0, 3]);
});

test('a landmark keeps entire wall panels and slopes beyond trigger height', () => {
  const r = {
    x0: 0,
    x1: 10,
    y0: 0,
    y1: 10,
    low: -1,
    high: 5,
    contains: (x, y) => x >= 0 && x <= 10 && y >= 0 && y <= 10,
  };
  const wall = {
    indices: Uint32Array.of(0, 1, 2, 0, 2, 3, 4, 5, 6),
    ranges: Float32Array.of(2, 9, 5, 0, 12, 3, 28, 5, 1, 5),
  };
  assert.deepEqual(regionIndices(wall, r), wall.indices.slice(0, 6));
  const bridge = { ...wall, extents: Float32Array.of(3, 1, 15, 8, 4, 2, 52, 8) };
  assert.deepEqual(regionIndices(bridge, footprint({ xyz: [5, 5, 0] }, 5)), wall.indices);
  const slope = { vertices: Float32Array.of(1, 1, 7, 1, 2, 8, 2, 0, 6), indices: Uint32Array.of(0, 1, 2) };
  assert.equal(regionIndices(slope, r).length, 0);
  assert.deepEqual(regionIndices({ ...slope, land: true }, r), slope.indices);
});

test('material strips and terrain blends are present for each distinct scene', async () => {
  assert.deepEqual(Object.keys(surfaces).sort(), [...new Set(zones.map((z) => z.scene))].sort());
  for (const [scene, { tiles, materials, ground }] of Object.entries(surfaces)) {
    assert.ok(tiles.length > 1 && tiles.length <= 63 && materials >= tiles.length);
    assert.ok(tiles.every((t) => /^[0-9A-F]{8}$/.test(t)));
    const files = [scene + '.paint.webp'];
    if (['perimeter', 'dire-marsh', 'outpost'].includes(scene)) {
      assert.ok(ground.span > 0 && ground.origin.every(Number.isFinite) && ground.layers.length);
      files.push(scene + '.land.webp');
    }
    for (const file of files) {
      const buf = await read(atlas + file);
      assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
      assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
      assert.equal(buf.readUInt32LE(4) + 8, buf.length);
    }
  }
});

test('shipped meshes decode with the viewer and contain real 3D surfaces', async () => {
  const files = new Set();
  for (const { slug, scene } of zones) {
    files.add(scene + '.scene.bin');
    files.add(scene + '.blocks.bin');
    files.add(slug + '.nav.bin');
    if (['perimeter', 'dire-marsh', 'outpost'].includes(scene)) {
      files.add(scene + '.land.bin');
      files.add(scene + '.base.bin');
    }
    if (scene === 'dire-marsh') files.add(slug + '.detail.bin');
  }
  assert.deepEqual(
    (await readdir('public/map/atlas')).filter((s) => s.endsWith('.bin')).sort(),
    [...files].sort()
  );
  for (const file of files) {
    const url = URL.createObjectURL(new Blob([await read(atlas + file)]));
    try {
      const mesh = await fetchMesh(url);
      const { vertices, indices, attributes, ranges } = mesh;
      const [id, kind] = file.split('.');
      const zone = zones.find((z) => z.slug === id);
      assert.equal(regionIndices(mesh, null), indices);
      if (kind === 'blocks') {
        assert.ok((await read(atlas + file)).length < (await read(atlas + id + '.scene.bin')).length * 0.25);
      }
      if (kind === 'scene' || kind === 'blocks' || kind === 'detail') {
        assert.equal(attributes.length, (vertices.length / 3) * 2);
        assert.equal(ranges.length % 5, 0);
        assert.equal(mesh.extents.length, (ranges.length / 5) * 4);
        assert.equal(ranges.at(-5) * 3, indices.length);
        let largest = 0;
        for (let j = 1; j < attributes.length; j += 2) largest = Math.max(largest, attributes[j] >>> 24);
        assert.ok(largest <= surfaces[zone.scene].tiles.length, file);
        if (kind === 'scene') assert.ok(largest > 1, file);
      }
      if (kind === 'scene' || kind === 'nav') {
        for (const point of zone.points.filter((p) => p.kind === 'poi')) {
          const region = landmarkRegion(zone, point);
          if (kind === 'nav') {
            const { heights, nearest } = navigationLevels(mesh, point.xyz, region);
            assert.ok(heights.includes(nearest) && Math.abs(nearest - point.xyz[2]) < 8, point.name);
            if (point.name === '地洞') assert.ok(nearest < -15 && heights.some((h) => h >= 0));
          } else {
            assert.equal(mesh.chunks.at(-1).end, indices.length);
          }
          const subset = regionIndices(mesh, region);
          assert.ok(
            subset.length > 0 && subset.length < indices.length && subset.length % 3 === 0,
            file + ' ' + point.name
          );
        }
      }
      assert.ok(indices.length > 18000 && indices.length % 3 === 0);
      let low = Infinity,
        high = -Infinity;
      for (let i = 2; i < vertices.length; i += 3) {
        low = Math.min(low, vertices[i]);
        high = Math.max(high, vertices[i]);
      }
      assert.ok(high - low > 5 && low > -500 && high < 500, file);
      assert.ok(vertices.every(Number.isFinite));
      if (file.endsWith('.land.bin')) {
        // A landscape split at every zone-tile seam still looks fine from above.
        // Exercise actual shared vertex indices across the exported surface.
        const parents = Int32Array.from({ length: vertices.length / 3 }, (_, i) => i);
        function root(n) {
          while (n !== parents[n]) n = parents[n] = parents[parents[n]];
          return n;
        }
        for (let i = 0; i < indices.length; i += 3) {
          const a = root(indices[i]);
          parents[root(indices[i + 1])] = a;
          parents[root(indices[i + 2])] = a;
        }
        const sizes = new Map();
        for (const n of indices) {
          const id = root(n);
          sizes.set(id, (sizes.get(id) || 0) + 1);
        }
        assert.ok(indices.length > 400000 && Math.max(...sizes.values()) >= indices.length * 0.999, file);
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }
});

test('structure views derive separated height bands from all six navigation meshes', async () => {
  let sites = 0;
  for (const zone of zones) {
    const url = URL.createObjectURL(new Blob([await read(atlas + zone.slug + '.nav.bin')]));
    let mesh;
    try {
      mesh = await fetchMesh(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const radius = zone.slug === 'limbo' ? 30 : ['cryo-archive', 'outpost'].includes(zone.slug) ? 50 : 60;
    for (const point of zone.points.filter((p) => p.kind === 'poi')) {
      sites++;
      const box = footprint(point, radius);
      assert.ok(box.contains(...point.xyz.slice(0, 2)));
      assert.ok(!box.contains(box.x1 + 1, box.y0));
      const { bands, stops, floor } = splitHeights(mesh, box, 2 * radius, point.xyz);
      assert.ok(bands.length >= 2 && bands.length <= 3, point.name);
      assert.ok(stops.includes(floor));
      assert.ok(stops.every((z, i) => !i || z >= stops[i - 1] + 3));
      if (point.regions?.length) {
        const low = Math.min(...point.regions.map((r) => r.z[0]));
        const high = Math.max(...point.regions.map((r) => r.z[1]));
        assert.ok(
          stops.every((z) => z >= low - 1 && z <= high + 1),
          point.name
        );
      }
      for (const [i, band] of bands.entries()) {
        assert.ok(stops.includes(band.height));
        assert.ok(band.low < band.height && band.high > band.height);
        if (i) {
          assert.equal(bands[i - 1].high, band.low);
          assert.ok(bands[i - 1].shift < band.shift);
        }
      }
    }
  }
  assert.equal(sites, 40);
});

test('walking follows the selected storey and stops at gaps and ledges', () => {
  const mesh = { vertices: [], indices: [] };
  for (const [x, y, z, offset] of [
    [0, 0, 0, 1],
    [0, 0, 6, 0],
    [5, 0, 1, 0],
  ]) {
    const n = mesh.vertices.length / 3;
    mesh.vertices.push(x, y, z, x + 4, y, z + offset, x + 4, y + 4, z + offset, x, y + 4, z);
    mesh.indices.push(n, n + 1, n + 2, n + 2, n + 3, n);
  }
  const ground = walkingSurface(mesh);
  assert.equal(ground.height(2, 1, 0.5), 0.5);
  assert.equal(ground.height(2, 1, 6), 6);
  assert.equal(ground.height(2, 1, 4), null);
  const [x, , z] = ground.move([1, 2, 0.25], 7, 0);
  assert.ok(x > 3.8 && x <= 4 && Math.abs(z - x / 4) < 1e-6);
  assert.ok(Number.isFinite(passageHeading(ground, [1, 2, 0.25], 0)));
});
test('spatial culling preserves visible placements in both projections', () => {
  const mesh = {
    chunks: [-13, 0, 4, 9, 25].map((x, i) => ({ x, y: 0, z: -10, radius: 1, end: 3 * (i + 1) })),
  };
  const view = {
    origin: [0, 0, 0],
    eye: [0, 0, 1],
    right: [1, 0, 0],
    down: [0, 1, 0],
    w: 100,
    h: 100,
    scale: 10,
    ceiling: 10,
  };
  assert.deepEqual(visibleRuns(mesh, view, 15), [3, 9]);
  assert.deepEqual(visibleRuns(mesh, { ...view, focal: 50 }, 15), [3, 12]);
  assert.deepEqual(visibleRuns(mesh, { ...view, focal: 50, eye: [0, 0, -1] }, 15), []);
  assert.deepEqual(visibleRuns(mesh, { ...view, region: {} }, 3), [0, 3]);
});

test('an unrestricted orbit keeps labels, picking and flight in the same world frame', async () => {
  const { Camera, project, unproject } = await loadModule('camera.js');
  const camera = new Camera();
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b);
  const lens = () => camera.view(940, 600, 4, 500);
  const dot = (a, b) => a.reduce((s, n, i) => s + n * b[i], 0);
  const check = () => {
    const { right, down, eye } = camera;
    for (const axis of [right, down, eye]) near(dot(axis, axis), 1);
    near(dot(right, down), 0);
    near(dot(eye, down), 0);
    near(dot(right, eye), 0);
    const point = unproject(237, 403, 79, lens());
    const xy = project(point, lens());
    near(xy[0], 237);
    near(xy[1], 403);
  };
  for (const angle of [0, Math.PI / 2]) {
    camera.orient(angle, 0);
    near(camera.heading, 0);
    for (let i = 0; i < 4; i++) {
      camera.orbit(0.25, Math.PI / 2);
      near(camera.eye[2], Math.cos(((i + 1) * Math.PI) / 2));
      check();
    }
    assert.ok(camera.top);
    camera.roll(Math.PI / 3);
    assert.ok(camera.top);
    check();
    camera.orbit(0.7, -1.1);
    const pivot = [...camera.origin];
    camera.fly(125);
    assert.deepEqual(project(pivot, lens()).map(Math.round), [470, 300]);
    assert.equal(project(camera.origin, lens()), null);
    assert.equal(project(unproject(200, 180, -12, lens()), lens()), null);
    camera.move(-40, 12, 8, 13);
    for (let j = 0; j < 1500; j++) {
      camera.orbit(0.012, 0.031);
      camera.roll(-0.02);
    }
    check();
    camera.fly(0);
    check();
  }
});

const { decodeRoutes, routeVia } = await loadModule('routes.js');

test('landmark routes follow the current navigation surfaces in both directions', async () => {
  let pairs = 0,
    gaps = 0,
    total = 0;
  for (const zone of zones) {
    const { slug } = zone;
    const points = zone.points
      .filter((p) => p.kind === 'poi')
      .map((p) => ({ ...p, id: +p.source.split('/')[1] }));
    const data = JSON.parse(gunzipSync(await read(atlas + slug + '.routes.gz')));
    assert.equal(data.build, build);
    assert.deepEqual(
      data.ids,
      points.map((p) => p.id)
    );
    assert.equal(Object.keys(data.paths).length, (points.length * (points.length - 1)) / 2);
    const url = URL.createObjectURL(new Blob([await read(atlas + slug + '.nav.bin')]));
    let surface;
    try {
      surface = walkingSurface(await fetchMesh(url));
    } finally {
      URL.revokeObjectURL(url);
    }
    for (const [i, a] of points.entries())
      for (const b of points.slice(i + 1)) {
        const options = decodeRoutes(data, a.id, b.id),
          reverse = decodeRoutes(data, b.id, a.id);
        assert.ok(options.length && options.length <= 3);
        pairs++;
        if (options[0].gaps.length) gaps++;
        total += options.length;
        for (const [j, r] of options.entries()) {
          assert.ok(r.length > 0 && Number.isFinite(r.high - r.low));
          assert.equal(r.gaps.length, r.parts.length - 1);
          assert.ok(!r.gaps.length || options.length === 1);
          assert.deepEqual(reverse[j].points, [...r.points].reverse());
          assert.ok(Math.abs(reverse[j].length - r.length) < 1e-5);
          for (const [p, anchor] of [
            [a, r.points[0]],
            [b, r.points.at(-1)],
          ]) {
            assert.ok(Math.hypot(...p.xyz.map((x, k) => x - anchor[k])) < 10, p.name);
          }
          let measured = 0;
          for (const part of r.parts)
            for (let n = 1; n < part.length; n++) {
              const delta = part[n].map((x, k) => x - part[n - 1][k]);
              measured += Math.hypot(...delta);
              // Midpoints stay in the crossed triangle. Allow for centimetre
              // quantization on small portals, especially at steep steps.
              const [x, y, z] = delta.map((d, k) => part[n - 1][k] + d * 0.5);
              if (Math.hypot(...delta) > 0.2) {
                assert.ok(
                  surface.height(x, y, z, 0.1) != null ||
                    [-0.01, 0.01].some((dx) =>
                      [-0.01, 0.01].some((dy) => surface.height(x + dx, y + dy, z, 0.1) != null)
                    ),
                  slug + ' ' + [x, y, z]
                );
              }
            }
          assert.ok(Math.abs(measured - r.length) < 1e-5);
          assert.ok(
            r.sections.every((part) => r.parts.some((p) => p.includes(part[0]) && p.includes(part.at(-1))))
          );
          if (a.id === 24 && b.id === 26) {
            assert.deepEqual(
              options.map((r) => Math.round(r.length)),
              [288, 352]
            );
            assert.deepEqual(
              routeVia(r.points, points, 24, 26).map((p) => p.id),
              [23]
            );
          }
          if (a.id === 0 && b.id === 6) assert.equal(r.gaps.length, 1);
        }
      }
  }
  assert.deepEqual([pairs, gaps, total], [114, 22, 231]);
});
