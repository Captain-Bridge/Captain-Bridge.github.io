// Navigation heights are measured in the same Z-up coordinate system as the
// scene. Peaks represent nearby landings, not game-defined floor numbers.
export const band = 2.2;
const searchRadius = 55;
export function navigationLevels({ vertices: v, indices }, anchor, region) {
  const [x, y, z] = anchor;
  // Quantisation is 0.2 m. Accumulate projected area, not vertex counts:
  // doorways and stair treads are much more densely tessellated than halls.
  const histogram = new Map();
  let best = Infinity,
    landing;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3;
    const px = (v[a] + v[b] + v[c]) / 3,
      py = (v[a + 1] + v[b + 1] + v[c + 1]) / 3;
    const d2 = (x - px) ** 2 + (y - py) ** 2;
    if (d2 > searchRadius ** 2 || (region && !region.contains(px, py))) continue;
    const az = v[a + 2],
      bz = v[b + 2],
      cz = v[c + 2],
      h = (az + bz + cz) / 3;
    if (region && (h < region.low || h > region.high)) continue;
    const ux = v[b] - v[a],
      uy = v[b + 1] - v[a + 1],
      vx = v[c] - v[a],
      vy = v[c + 1] - v[a + 1];
    const det = ux * vy - uy * vx;
    const area = Math.abs(det) * 0.5;
    if (area < 0.01) continue;
    const weight = area / (1 + d2 / 450);
    const level = Math.round(h);
    histogram.set(level, (histogram.get(level) || 0) + weight);
    const u = ((x - v[a]) * vy - (y - v[a + 1]) * vx) / det,
      w = ((y - v[a + 1]) * ux - (x - v[a]) * uy) / det;
    const inside = u >= 0 && w >= 0 && u + w <= 1;
    const height = inside ? az + u * (bz - az) + w * (cz - az) : h;
    const cost = (inside ? 0 : d2) + 1.6 * (z - height) ** 2;
    if (cost < best) {
      best = cost;
      landing = Math.round(height);
    }
  }
  if (!histogram.size) return { heights: [], nearest: null };
  const ordered = [...histogram.keys()].sort((a, b) => histogram.get(b) - histogram.get(a));
  const significant = ordered.filter(
    (h) => histogram.get(h) >= Math.max(3, histogram.get(ordered[0]) * 0.013)
  );
  const nearest = significant.find((h) => Math.abs(h - landing) <= 1) ?? landing;
  const heights = [nearest];
  for (const h of significant) if (heights.every((t) => Math.abs(h - t) >= 3)) heights.push(h);
  heights.sort((a, b) => a - b);
  return { heights, nearest };
}

// A local height query must respect overlapping storeys. Index lazily on
// first use. There is no pathfinding or access to a live game session.
export function walkingSurface({ vertices: v, indices }, region) {
  const cells = new Map(),
    cell = 6;
  const bin = (x) => Math.floor(x / cell);
  const key = (x, y) => x * 65536 + y;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3;
    const x0 = Math.min(v[a], v[b], v[c]),
      x1 = Math.max(v[a], v[b], v[c]);
    const y0 = Math.min(v[a + 1], v[b + 1], v[c + 1]),
      y1 = Math.max(v[a + 1], v[b + 1], v[c + 1]);
    if (region && (x1 < region.x0 - 12 || y1 < region.y0 - 12 || x0 > region.x1 + 12 || y0 > region.y1 + 12))
      continue;
    for (let x = bin(x0); x <= bin(x1); x++)
      for (let y = bin(y0); y <= bin(y1); y++) {
        const id = key(x, y);
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push(i);
      }
  }
  function height(x, y, z, tolerance = 0.48) {
    if (region && !region.contains(x, y)) return null;
    const candidates = cells.get(key(bin(x), bin(y)));
    if (!candidates) return null;
    let result = null;
    for (const i of candidates) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3;
      const ux = v[b] - v[a],
        uy = v[b + 1] - v[a + 1],
        vx = v[c] - v[a],
        vy = v[c + 1] - v[a + 1];
      const det = ux * vy - uy * vx;
      if (Math.abs(det) < 1e-6) continue;
      const u = ((x - v[a]) * vy - (y - v[a + 1]) * vx) / det,
        w = ((y - v[a + 1]) * ux - (x - v[a]) * uy) / det;
      if (u < -0.0001 || w < -0.0001 || u + w > 1.0001) continue;
      const h = v[a + 2] + u * (v[b + 2] - v[a + 2]) + w * (v[c + 2] - v[a + 2]);
      if (region && (h < region.low || h > region.high)) continue;
      const d = Math.abs(h - z);
      if (d <= tolerance) {
        result = h;
        tolerance = d;
      }
    }
    return result;
  }
  function move([x, y, z], dx, dy) {
    // Subdivide long frame steps and slide along edges. Never skip a gap or
    // jump up onto the next storey when the frame rate drops.
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.14));
    const sx = dx / count,
      sy = dy / count;
    for (let i = 0; i < count; i++) {
      let h = height(x + sx, y + sy, z);
      if (h !== null) {
        x += sx;
        y += sy;
        z = h;
        continue;
      }
      h = sx && height(x + sx, y, z);
      if (sx && h !== null) {
        x += sx;
        z = h;
        continue;
      }
      h = sy && height(x, y + sy, z);
      if (sy && h !== null) {
        y += sy;
        z = h;
        continue;
      }
      break;
    }
    return [x, y, z];
  }
  return { height, move };
}

// At a new stop, look into a passage instead of the nearest wall. Score the
// clearance on the chosen storey in adjacent directions as well as straight ahead.
export function passageHeading(index, point, preferred) {
  const n = 32;
  const lengths = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const angle = preferred + (i * 2 * Math.PI) / n;
    const dx = Math.sin(angle) * 0.24,
      dy = -Math.cos(angle) * 0.24;
    let [x, y, z] = point;
    for (let j = 0; j < 80; j++) {
      x += dx;
      y += dy;
      z = index.height(x, y, z);
      if (z == null) break;
      lengths[i]++;
    }
  }
  let best = 0,
    score = -1;
  for (let i = 0; i < n; i++) {
    const margin = lengths[(i + n - 1) % n] + lengths[(i + 1) % n];
    const value = lengths[i] + 0.45 * margin + 0.65 * Math.cos((i * 2 * Math.PI) / n);
    if (value > score) {
      best = i;
      score = value;
    }
  }
  return preferred + (best * 2 * Math.PI) / n;
}

// Exactly one continuous navmesh corridor. Sample in metres so frame rate
// never affects the speed, and clamp at the end rather than crossing a gap.
export function walkTrack(points) {
  const stations = [0];
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (let i = 1; i < points.length; i++)
    stations.push(stations[i - 1] + distance(points[i - 1], points[i]));
  const length = stations.at(-1);
  function sample(at) {
    if (at <= 0) return points[0];
    if (at >= length) return points.at(-1);
    let low = 0, high = points.length - 1;
    while (high - low > 1) {
      const mid = (high + low) >> 1;
      if (stations[mid] <= at) low = mid;
      else high = mid;
    }
    const t = (at - stations[low]) / (stations[high] - stations[low]);
    return points[low].map((x, k) => x + t * (points[high][k] - x));
  }
  function heading(at) {
    const a = sample(Math.min(at, Math.max(0, length - .5))), b = sample(at + 3);
    return Math.atan2(b[0] - a[0], a[1] - b[1]);
  }
  return { sample, heading, length, points };
}
