// A landmark trigger can consist of several disjoint convex footprints.
// Use a small world-space margin to retain exterior panels on boundary walls.
export function landmarkRegion(zone, point) {
  const [px, py, pz] = point.xyz;
  const [lo, hi] = zone.bounds;
  const usable = (point.regions || []).filter((r) => r.z[0] <= hi[2] + 2 && r.z[1] >= lo[2] - 2);
  const approximate = !usable.length;
  if (approximate) {
    // Limbo's Core has a position but no same-name volume in this build.
    usable.push({
      outline: [
        [px - 26, py - 23],
        [px + 26, py - 23],
        [px + 26, py + 23],
        [px - 26, py + 23],
      ],
      z: [lo[2], hi[2]],
    });
  }
  const xy = usable.flatMap((r) => r.outline);
  const walls = usable.map(({ outline }) =>
    outline.map(([x, y], i) => {
      const [x2, y2] = outline[(i + 1) % outline.length];
      const length = Math.hypot(x2 - x, y2 - y);
      const a = (y - y2) / length,
        b = (x2 - x) / length;
      return [a, b, a * x + b * y];
    })
  );
  // The Dormitories marker lies in a gap between trigger volumes. Enlarge
  // the buffer only where needed to keep the landmark itself on the map.
  const gap = Math.min(...walls.map((lines) => Math.max(...lines.map(([a, b, c]) => c - a * px - b * py))));
  const margin = Math.max(zone.scene === 'limbo' ? 1.5 : 4, Math.min(10, gap + 0.4));
  const edges = walls.map((lines) => lines.map(([a, b, c]) => [a, b, c - margin]));
  const bounds = [0, 1].map((i) => {
    const axis = xy.map((p) => p[i]);
    return [Math.max(lo[i] - margin, Math.min(...axis)), Math.min(hi[i] + margin, Math.max(...axis))];
  });
  const [[x0, x1], [y0, y1]] = bounds;
  const low = Math.min(pz, ...usable.map((r) => r.z[0])) - margin;
  const high = Math.max(pz, ...usable.map((r) => r.z[1])) + margin;
  function contains(x, y, overhang = 0) {
    const pad = margin + overhang;
    if (x < x0 - pad || x > x1 + pad || y < y0 - pad || y > y1 + pad) return false;
    for (const polygon of edges) {
      let inside = true;
      for (let i = 0; i < polygon.length; i++) {
        const line = polygon[i];
        if (line[0] * x + line[1] * y < line[2] - overhang) {
          inside = false;
          break;
        }
      }
      if (inside) return true;
    }
    return false;
  }
  const includes = (p) =>
    p === point || (p.kind !== 'poi' && p.xyz[2] >= low && p.xyz[2] <= high && contains(p.xyz[0], p.xyz[1]));
  return { point, approximate, contains, includes, low, high, x0, x1, y0, y1 };
}
