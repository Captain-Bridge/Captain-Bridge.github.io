"""Offline showroom poses fitted to the game's screenshots for build 27320986."""
import numpy as np

from equipment_models import bind_pose, tag, uint


def joints(raw, stream):
    # Position.w encodes either one bone or a 32-byte block of 2- or
    # 4-influence vertices. Each pair is stored as id0, id1, weight0, weight1.
    selectors = raw[:, 3].astype(np.int32)
    ids = np.zeros((len(raw), 4), np.int32)
    weights = np.zeros((len(raw), 4), np.float32)
    ids[:, 0] = selectors
    weights[:, 0] = 255
    for n, condition in ((2, selectors >= 2048), (4, selectors < 0)):
        rows = np.flatnonzero(condition)
        starts = (np.abs(selectors[rows])-2048) * 32 + (rows % (16//n)) * n * 2
        for j in range(n // 2):
            for v in range(2):
                p = starts + 4*j + v
                ids[rows, 2*j+v] = stream[p]
                weights[rows, 2*j+v] = stream[p+2]
    if not np.all(weights.sum(1) == 255):
        raise ValueError('Skin weight check failed')
    return ids, weights / 255


def rotation(before, after):
    a = before / np.linalg.norm(before)
    b = after / np.linalg.norm(after)
    x, y, z = np.cross(a, b)
    skew = np.array([[0., -z, y], [z, 0., -x], [-y, x, 0.]])
    return np.eye(3) + skew + skew @ skew / (1 + np.dot(a, b))


def turn(degrees):
    a = np.radians(degrees)
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


# Each arm has two direction vectors in shell space. The last two vectors
# specify the position of each ankle relative to the neutral stance.
REST = ((-3, 6, -29), (5, 0, -25))
POSES = {
    0: (66, -3, -10, ((1, 9, -29), (9, -2, -24)), REST, (4, 3), (-6, -3)),
    1: (9, -3, -44, ((-7, 5, -29), (2, -2, -23)), ((18, -8, -19), (24, 1, -13)), (20, -6), (-29, 5)),
    2: (53, -3, -17, ((0, 10, -29), (6, -3, -26)), REST, (10, -3), (-9, 4)),
    3: (115, -4, 9, ((-2, 12, -29), (8, 0, -26)), ((4, -11, -29), (9, 1, -24)), (2, 4), (5, -5)),
    4: (109, -3, 14, ((-9, 13, -25), (9, -22, -5)), ((-2, -6, -30), (10, 0, -27)), (-7, 7), (12, -4)),
    5: (67, -2, -6, ((-12, 6, -28), (2, 1, -25)), ((9, -7, -27), (6, 0, -25)), (-24, -8), (28, 7)),
    6: (136, -1, 17, ((19, -4, -22), (7, -23, 10)), ((18, 0, -23), (9, 12, 18)), (-7, -6), (10, 14)),
    43: (94, -3, -7, ((0, 10, -28), (5, -1, -25)), REST, (-4, 5), (4, -6)),
    49: (50, -3, -22, ((0, 7, -29), (7, 0, -25)), ((-2, -10, -29), (9, 1, -25)), (16, 3), (-17, -2)),
}
# These limited appearances have their own poses in the archive.
SPECIAL = {
    554: (54, -2, -20, REST, ((3, -9, -29), (7, -2, -24)), (-21, -12), (21, 11)),
    528: (82, -3, -5, REST, REST, (0, 0), (1, 4)),
}


# The shop preview rigs in sr_ui use AF42 parent links and BF47 bind matrices.
# The three 81-joint variants have identical names, parents and bind transforms.
PREVIEW_RIGS = {
    0: '80A666C6', 1: '80A669D7', 2: '80A66B37', 3: '80A6695E', 4: '80A668F2',
    5: '80A6666D', 6: '80A666C6', 43: '80A666C6', 49: '80A6643E',
}
# Name hashes in the order hip, knee, ankle, shoulder, elbow, wrist. Ordinal
# bone indices differ even between two skeletons with the same joint count.
LIMBS = {
    1: (0x09AF5D69, 0x1B4DB135, 0x5D508B0F, 0xA22B23D1, 0x04157A89, 0x67CB838C),
    -1: (0x8CD20F9F, 0x3F4AD48B, 0x5DE0B9B9, 0x505F0217, 0xCD1D78A3, 0xEA6B9DDE),
}
NECK = 0x10BB4E0D


def preview_rig(dump, category):
    key = PREVIEW_RIGS[category]
    data = dump.read(key)
    pivots = np.array(bind_pose(data))[:, :3, 3].astype(float)
    count = len(pivots)
    p = data.index(bytes.fromhex('42 AF 80 80'))
    if uint(data, p-12) != 0x8080BFCD or uint(data, p-8) != count:
        raise ValueError(f'外壳骨架与绑定矩阵不符 {key}')
    joints = np.frombuffer(data, '<i4', count*4, p+8).reshape(count, 4)
    parents = joints[:, 1]
    if parents[0] != -1 or np.any(parents[1:] < 0) or np.any(parents >= np.arange(count)):
        raise ValueError(f'外壳骨架层级不符 {key}')
    ids = {int(name): i for i, name in enumerate(joints[:, 0].view('<u4'))}
    return pivots, parents, ids


def pose_mesh(dump, mesh, vertices, normals, tangents, pose, head=False, head_turn=None, rig=None):
    # Apply the same rotation to separate faces and helmet bones in body meshes.
    look = turn(pose[2] if head_turn is None else head_turn)
    if pose in (POSES[6], POSES[1]):
        # The hood is pitched down towards the raised hands.
        a = np.radians(27 if pose == POSES[6] else 15)
        look = look @ np.array([[np.cos(a), 0., np.sin(a)], [0., 1., 0.],
                                [-np.sin(a), 0., np.cos(a)]])
    pivot = rig[0][rig[2][NECK]] if rig else np.array([.0, 0., 1.56])
    if head:
        return (((vertices-pivot) @ look.T + pivot).astype(np.float32),
                (normals @ look.T).astype(np.float32), tangents @ look.T)
    model = dump.read(mesh)
    raw = np.frombuffer(dump.read(dump.buffers[tag(model, 304)]), '<i2').reshape(-1, 12)
    data = dump.read(dump.buffers[tag(model, 328)])
    ids, weight = joints(raw, np.frombuffer(data, np.uint8))
    if rig:
        centers, parents, names = rig
        if ids.max() >= len(centers):
            raise ValueError(f'外壳网格引用超出绑定骨架 {mesh}')
        rotations = {names[NECK]: look}
    else:
        # Legacy archive exports do not require the separate UI resource dump.
        index = ids.ravel()
        mass = np.bincount(index, weights=weight.ravel())
        centers = np.column_stack([np.bincount(index, weights=(coord[:, None]*weight).ravel())
                                   for coord in vertices.T]) / np.maximum(.01, mass[:, None])
    linear = np.repeat(np.eye(3)[None], len(centers), axis=0)
    move = np.zeros_like(centers)
    for side, arm, step in ((1, pose[3], pose[5]), (-1, pose[4], pose[6])):
        if rig and pose == POSES[5]:
            arm = ((8, 10, -29), (2, 2, -27)) if side == 1 else ((-11, -7, -27), (3, -3, -25))
        elif rig and pose == POSES[6]:
            arm = ((20, 3, -26), (12, -23, 14)) if side == 1 else ((18, -3, -25), (8, 13, 13))
        if side == -1 and arm == REST:
            arm = ((-3, -8, -29), (6, 0, -26))
        if rig:
            chain = [names[name] for name in LIMBS[side]]
            hip, knee, ankle, shoulder, elbow, wrist = centers[chain]
        else:
            shoulder = np.array([.0, .204*side, 1.472])
            elbow = np.array([.087, .371*side, 1.23])
            wrist = np.array([.309, .422*side, 1.143])
            knee = np.array([.025, .151*side, .52])
            hip = np.array([0, .112*side, .975])
            ankle = np.array([-.035, .184*side, .104])
        upper = rotation(elbow - shoulder, arm[0])
        target = shoulder + upper @ (elbow-shoulder)
        lower = rotation(wrist - elbow, arm[1])
        stride = np.array([*step, 0]) * .01
        # Lift the rear heel and bend the knee independently during a step.
        bend, toe = 0., 0.
        if side < 0 and pose == POSES[1]:
            bend, toe = .085, 28.
        elif side > 0 and pose in (POSES[5], SPECIAL[554]):
            bend, toe = .092, 27.
        elif side < 0 and pose == POSES[6]:
            bend, toe = .122, 21.
        elif side > 0 and pose == POSES[49]:
            bend, toe = .17, 15.
        mid_step = stride*.52 + [bend, 0., 0.]
        thigh = rotation(knee-hip, knee + mid_step - hip)
        shin = rotation(ankle-knee, ankle + stride - mid_step - knee)
        foot = rotation(np.array([1., 0., 0.]), np.array([1., 0., -np.tan(np.radians(toe))]))
        if rig:
            rotations.update(zip(chain[:5], (thigh, shin, foot, upper, lower)))
            if pose == POSES[6] and side == 1:
                rotations[chain[5]] = rotation(np.array([.12, 0., -.05]), np.array([.035, -.094, .145]))
            if pose == POSES[1] and side == -1:
                rotations[chain[5]] = rotation(np.array([.12, 0., -.05]), np.array([.12, .01, -.02]))
            continue
        for j, (x, y, z) in enumerate(centers):
            if y*side < 0:
                continue
            if z > 1.56:
                linear[j], move[j] = look, pivot - look @ pivot
            elif abs(y) > .20 and z > 1.02 and z < 1.52:
                if x > .118 and abs(y) > .32:
                    linear[j], move[j] = lower, target - lower @ elbow
                else:
                    linear[j], move[j] = upper, shoulder - upper @ shoulder
            elif z < .925 and abs(y) > .062:
                if z < .16:
                    linear[j] = foot
                    move[j] = hip + thigh @ (knee-hip) + shin @ (ankle-knee) - foot @ ankle
                elif z < .52:
                    linear[j], move[j] = shin, hip + thigh @ (knee-hip) - shin @ knee
                else:
                    linear[j], move[j] = thigh, hip - thigh @ hip
    if rig:
        # Children follow the rotated joint without pulling armour, fingers
        # or the helmet towards the nearest estimated vertex centre.
        for j, parent in enumerate(parents[1:], 1):
            linear[j] = rotations.get(j, linear[parent])
            move[j] = move[parent] + (linear[parent] - linear[j]) @ centers[j]
    elif pose == POSES[1]:
        # Keep the near hand open in the outstretched pose.
        hand = (centers[:, 1] < -.33) & (centers[:, 0] > .30)
        base = np.array([.31, -.422, 1.143])
        tilt = rotation(np.array([.12, 0., -.05]), np.array([.12, 0., .064]))
        move[hand] += linear[hand] @ (base - tilt @ base)
        linear[hand] = linear[hand] @ tilt
        # Uncurl the distal fingers around the knuckle line, leaving
        # the thumb on its own chain.
        fingers = hand & (centers[:, 2] < 1.119) & (centers[:, 1] < -.39)
        knuckles = np.array([.382, -.428, 1.128])
        extend = rotation(np.array([.07, 0., -.046]), np.array([.07, 0., .005]))
        move[fingers] += linear[fingers] @ (knuckles - extend @ knuckles)
        linear[fingers] = linear[fingers] @ extend
    transforms = (linear[ids] * weight[:, :, None, None]).sum(1)
    delta = (move[ids] * weight[:, :, None]).sum(1)
    pts = np.einsum('nij,nj->ni', transforms, vertices) + delta
    ns = np.einsum('nij,nj->ni', transforms, normals)
    ns /= np.maximum(np.linalg.norm(ns, axis=1, keepdims=True), 1e-8)
    ts = np.einsum('nij,nj->ni', transforms, tangents)
    return pts.astype(np.float32), ns.astype(np.float32), ts.astype(np.float32)
