"""只从导航三角面选择站位，先检查视线，再在可见机位中选择构图。"""
import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.spatial.transform import Rotation

# 从模型局部坐标系的操作面接近，角度（度）和距离（米）随设备而异。
APPROACH = {
    "80B36225": ((60, 5.7), (90, 5.7), (60, 4.8)),  # 提取机
    "80B3F19E": ((0, 4.7), (-20, 4.1), (20, 4.1)),  # 焚烧炉
    "80B457EE": ((90, 4.0), (60, 4.0)),  # 冷冻柜
    "80B4490D": ((30, 2.65), (-30, 2.65), (0, 2.65)),  # 样本分析仪
    "80B41BAC": ((0, 1.65), (25, 1.7), (-25, 1.7), (10, 2.05)),  # 网络终端
    "80B41C6A": ((90, 3.35), (65, 3.0), (115, 3.0)),  # 撤离终端
    "80B3B3B1": ((0, 2.8), (-30, 2.8), (-60, 2.8), (30, 2.8)),  # 材料合成仪
    "80B43087": ((0, 1.9), (30, 1.9), (-30, 1.9)),  # 合成丝绸提取设备
}


def scene(meshes):
    world = EmbreeScene()
    for vertices, triangles in meshes:
        TriangleMesh(world, np.ascontiguousarray(vertices[:, :3], dtype="f4"),
                     np.ascontiguousarray(triangles, dtype="i4"))
    return world


def rays(world, origins, directions):
    a, b = np.broadcast_arrays(origins, directions)
    hit = world.run(np.array(a.reshape(-1, 3), "f4"), np.array(b.reshape(-1, 3), "f4"), query="DISTANCE")
    return hit.reshape(a.shape[:-1])


def unit(v):
    return v / np.maximum(1e-8, np.linalg.norm(v, axis=-1, keepdims=True))


def basis(forward):
    right = unit(np.cross(forward, [0, 0, 1]))
    return right, np.cross(right, forward)


def aim(xyz, mesh, console=False):
    if not mesh:
        return np.array(xyz), .6
    v = mesh[0][:, :3]
    if console:
        # Some terminals are built into a desk. Their feet are below the
        # placement origin, so center on the controls above it.
        v = v[v[:, 2] >= xyz[2]]
    a, b = np.percentile(v, (2, 98), axis=0)
    return (a + b)*.5, max(1.15 if console else 0, np.linalg.norm(b-a))


def approach(nav, center, key, tx):
    if key not in APPROACH:
        return
    rotation = Rotation.from_quat(tx[:4])
    for angle, distance in APPROACH[key]:
        a = np.deg2rad(angle)
        eye = center + rotation.apply([np.cos(a), np.sin(a), 0.]) * distance
        eye[2] = tx[6] + 1.15
        dz = rays(nav, eye, [0, 0, -1])
        if dz <= 3:
            eye[2] += 1.62 - dz
            yield eye


def choose(world, nav, center, size, wide=False, anchor=False):
    # Search several rings on the actual navigation surface. A second downward
    # probe reaches lower floors and balconies even under an overhang.
    radius = 6.6 if anchor else max(2.3, min(size * 1.65 + 1.92, 16))
    radii = [1, 1.22, .79, .58, 1.65, 2.2] if not wide else [.23, .34, .45, .7, 1.1, 1.6, 2.7, 4, 5]
    angles = np.arange(48 if not wide else 80) * 2.39996323
    rings = np.outer(radii, np.exp(1j*angles)).ravel() * radius
    xy = np.c_[rings.real, rings.imag]
    candidates = []
    for z in ([.65, -2.5, 2.65] if not wide else [0, 4, 7, -3, -7, -12]):
        starts = np.c_[xy, np.full(len(xy), z)] + center
        dz = rays(nav, starts, [0, 0, -1])
        hit = dz < (7 if not wide else 15)
        floors = starts[hit]
        floors[:, 2] -= dz[hit]
        candidates.append(floors)
    floor = np.unique(np.vstack(candidates).round(4), axis=0)
    eye = floor + [0, 0, 1.62]
    if wide:
        # A low opening may require the player to crouch.
        eye = np.vstack((eye, floor + [0, 0, 1.05]))
    if not len(eye):
        return
    to = center - eye
    dist = np.linalg.norm(to, axis=1)
    forward = unit(to)
    right, up = basis(forward)
    clearance = rays(world, eye, [0, 0, -1])
    headroom = rays(world, eye, [0, 0, 1])
    direct = rays(world, eye, forward)
    # Anchors are sometimes at the back of a panel or sunk in the floor.
    # A hit deep inside the building cannot count as a visible target.
    tolerance = min(1.3, max(.25, .28*size))
    if wide:
        tolerance = .52 if anchor else max(.25, min(size * .5, 1.3))
    ok = ((clearance > .9) & (headroom > .18) & (direct > dist - tolerance)
          & (np.abs(forward[:, 2]) < (.89 if wide else .76)) & (dist > (.45 if wide else .55)*size))
    if wide:
        ok &= dist < (17 if anchor else min(18, max(6.5, size * 6)))
    if not ok.any():
        return
    eye, dist, forward, right, up = (v[ok] for v in [eye, dist, forward, right, up])
    gaps = rays(world, eye[:, None], np.array([[1,0,0], [-1,0,0], [0,1,0], [0,-1,0]]))
    around = np.array([[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]])
    def ring(x, y):
        return forward[:, None] + right[:, None]*around[None,:,0:1]*x + up[:, None]*around[None,:,1:]*y
    near = rays(world, eye[:, None], ring(.135, .11))
    far = rays(world, eye[:, None], ring(.66, .42))
    # Reward a readable silhouette, a clear approach and architecture in the background.
    score = (-2.35*np.abs(np.log(dist / radius)) - 1.5*np.abs(forward[:, 2] + .145)
             + 1.5*np.minimum(1, near / dist[:, None]).mean(1)
             + .95*np.minimum(1, far / (dist[:, None]*.85)).mean(1)
             - 2.4*(near < dist[:, None]*.65).mean(1) - 2.5*(far < 1.1).mean(1)
             - .55*(far > 70).mean(1) + .58*np.minimum(1, gaps.min(1))
             + .45*(abs(clearance[ok] - 1.62) < .55) - 3.*(gaps.min(1) < .2))
    # A featureless wall is hard to recognise. Prefer an adjacent corner,
    # doorway or receding sightline when the target is equally visible.
    score += .64*np.std(np.minimum(far/dist[:, None], 2.4), axis=1)
    if anchor:
        # Frame landmarks on the horizon behind a beacon or trigger volume.
        horizon = rays(world, eye[:, None], ring(.43, .22))
        score += (1.25*((horizon > dist[:, None] * .75) & (horizon < 45)).mean(1)
                  - 1.6*(horizon > 120).mean(1) - 2.5*abs(forward[:, 2] + .12))
    choices = []
    for j in np.argsort(-score):
        if any(forward[j] @ forward[k] > (.95 if wide else .84) for k in choices):
            continue
        choices.append(j)
        if len(choices) == (8 if wide else 5):
            break
    return eye[choices]
