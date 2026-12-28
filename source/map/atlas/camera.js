// World space uses metres and Z up. The viewing direction is -eye.
// Rotate a pair of local axes together so every orientation (including vertical
// and inverted) stays orthogonal, with no Euler-angle limits or pole singularity.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function turn(a, b, rad) {
  const c = Math.cos(rad),
    s = Math.sin(rad);
  return [a.map((v, i) => v * c + b[i] * s), b.map((v, i) => v * c - a[i] * s)];
}

export class Camera {
  origin = [0, 0, 0];
  distance = 0;
  constructor() {
    this.orient(0, 0);
  }
  orient(angle, tilt) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    this.right = [-c, -s, 0];
    this.north = [s, -c, 0];
    [this.down, this.eye] = turn([-s, c, 0], [0, 0, 1], -tilt);
  }
  get top() {
    return !this.distance && this.eye[2] > 1 - 1e-8;
  }
  get heading() {
    return Math.atan2(dot(this.right, this.north), -dot(this.down, this.north));
  }
  startOrbitDrag(offsetY, point, unitsPerRadian) {
    // With no depth, use the pivot plane. Edge-on, grab the near side at any height.
    let sign = Math.abs(this.eye[2]) < 0.1
      ? (this.down[2] < -1e-8 ? -1 : 1)
      : (offsetY * this.eye[2] > 0 ? -1 : 1);
    let assist = 0;
    if (point) {
      // World yaw t displaces the point by motion*sin(t) + side*(cos(t)-1).
      const x = point[0] - this.origin[0], y = point[1] - this.origin[1];
      const motion = this.right[0] * y - this.right[1] * x;
      const side = this.right[0] * x + this.right[1] * y;
      if (Math.abs(motion) > 1e-8) sign = Math.sign(motion);
      // Near a turning point, yaw alone can stall or double back. Keep at least
      // one pixel of response per four dragged and a 45-degree arc in either direction.
      assist = Math.max(0, Math.max(unitsPerRadian / 4, Math.abs(side)) - Math.abs(motion));
    }
    let angle = 0, shift = 0;
    return (dx, dy) => {
      // Apply the offset from the start of the drag, so retracing it restores the pivot.
      if (shift) this.move(shift, 0);
      this.orbit(dx * sign, dy);
      angle += dx;
      shift = assist * Math.sin(angle);
      if (shift) this.move(-shift, 0);
    };
  }
  orbit(dx, dy) {
    if (this.distance) {
      [this.right, this.eye] = turn(this.right, this.eye, dx);
    } else {
      // Yaw in the world frame to keep the horizon steady while orbiting.
      const c = Math.cos(dx),
        s = Math.sin(dx);
      for (const axis of [this.right, this.down, this.eye]) {
        const [x, y] = axis;
        axis[0] = x * c - y * s;
        axis[1] = x * s + y * c;
      }
    }
    [this.down, this.eye] = turn(this.down, this.eye, dy);
  }
  roll(rad) {
    [this.right, this.down] = turn(this.right, this.down, -rad);
  }
  move(right, down, forward = 0, up = 0) {
    this.origin = this.origin.map(
      (n, i) => n + this.right[i] * right + this.down[i] * down - this.eye[i] * forward
    );
    this.origin[2] += up;
  }
  // In orbit mode origin is the pivot. In free flight it is the eye position.
  // Match the apparent scale at the pivot when switching projection.
  fly(distance) {
    this.move(0, 0, this.distance - distance);
    this.distance = distance;
  }
  view(w, h, scale, focal) {
    const { origin, right, down, eye, distance } = this;
    return { origin, right, down, eye, w, h, scale, focal: distance ? focal : 0 };
  }
}

export function project(pos, { origin, right, down, eye, w, h, scale, focal }) {
  const d = pos.map((n, i) => n - origin[i]);
  const depth = -dot(d, eye);
  if (focal && (depth < 0.2 || depth > 4000)) return null;
  const k = focal ? focal / depth : scale;
  return [w / 2 + dot(d, right) * k, h / 2 + dot(d, down) * k];
}

export function unproject(px, py, depth, { origin, right, down, eye, w, h, scale, focal }) {
  const k = focal ? depth / focal : 1 / scale;
  return origin.map((n, i) => n + ((px - w / 2) * right[i] + (py - h / 2) * down[i]) * k - eye[i] * depth);
}
