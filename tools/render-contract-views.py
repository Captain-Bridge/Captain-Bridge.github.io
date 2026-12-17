"""按游戏内放置坐标生成合约「游戏内位置」图。用法见 source/contracts/README.md。"""
import argparse
import gc
import json
from pathlib import Path

import moderngl
import numpy as np

from contract_camera import aim, approach, choose, scene
from contract_detail import Detail, Surfaces
from contract_materials import Materials
from contract_places import ATLAS, viewpoints
from contract_scenery import Objects, atlas
from contract_tables import BUILD, SOURCE, check
from contract_view_gl import Renderer

CONTRACTS = SOURCE / "contracts"
# 撤离光柱、标记贴片及激活特效只是特效用面片，不能当作实心物体。
EFFECTS = {"80B3A7D3", "80B3F0DE", "80B44C28"}
TERMINALS = {"80B3BD06", "80B3BAF4"}


def context(image):
    # Count regions with recognisable edges, avoiding featureless floors and sky.
    rgb = np.asarray(image.resize((120, 80)), dtype="f4")
    edges = np.maximum(abs(np.diff(rgb, axis=0)[:, :-1]), abs(np.diff(rgb, axis=1)[:-1]))
    tiles = edges[:72, :108].max(2).reshape(6, 12, 9, 12).mean((1, 3))
    return np.minimum(1, tiles / 9).mean() + .4*np.minimum(1, tiles[1:5, 2:7] / 9).mean()


def render(target, prop, world, nav, renderer, detail, terrain, exclude=None, preferred=()):
    center, size = target
    for eye in preferred:
        # 与常规机位相同，必须通过最终场景的深度和目标可见面积检查。
        image = renderer.draw(eye, center, prop, detail.around(eye, exclude, center))
        if image:
            return image, eye, center
    best, score = None, 0
    for wide in ((True,) if exclude is not None else (False, True)):
        if wide:
            # Tight interiors can be blocked by a simplified wall or ceiling.
            # Trace the second set of cameras against the actual local mesh.
            local = detail.around(center, exclude)
            if local:
                world = scene([local, *terrain])
        eyes = choose(world, nav, center, size, wide, anchor=not prop)
        if eyes is None:
            continue
        for eye in eyes:
            image = renderer.draw(eye, center, prop, detail.around(eye, exclude, center))
            if not image:
                continue
            if prop:
                return image, eye, center
            quality = context(image)
            if quality > score:
                best, score = (image, eye, center), quality
            if score >= .92:
                return best
        if score > .55:
            return best
    return best if score > .32 else None


def export(zone, targets, objects, assets, ctx, output, force, cameras=None):
    base = zone.removesuffix("-night")
    surface = json.loads((ATLAS / "surfaces.json").read_text("utf8"))[base]
    folder = output / zone
    folder.mkdir(exist_ok=True, parents=True)
    jobs = {}
    for key, entries in targets.items():
        entry = next(iter(entries.values()))
        point = entry["xyz"]
        tower = entry["name"] == "网络信号塔" and zone == "dire-marsh-night"
        model, tx = objects.placement(key)
        check(np.linalg.norm(np.array(tx[4:7])-point) < .02, f"位置有变 {zone}/{key}")
        if model and model[0] in EFFECTS:
            model = None
        dest = folder / (("m-" if model or tower else "p-") + key + ".webp")
        if not force and dest.is_file():
            continue
        if model:
            objects.mesh(*model)
        jobs[key] = (point, model, tx, tower, dest)
    if not jobs:
        return
    detail = Detail(assets, zone)
    meshes, navmesh = atlas(zone, surface)
    world, nav = scene(meshes), scene([navmesh])
    terrain = meshes[-1:] if surface.get("ground") else []
    if terrain:
        meshes = [*meshes[:-1], objects.materials.terrain(zone, surface["ground"]["layers"])]
    renderer = Renderer(ctx, zone, meshes, objects.materials)
    try:
        for i, (key, (point, model, tx, tower, dest)) in enumerate(jobs.items(), 1):
            prop = objects.placed((model, tx))
            console = bool(model and model[0] in TERMINALS)
            target = aim(point, prop, console=console)
            exclude = None
            if tower:
                assembly = detail.tower(point)
                check(assembly is not None, f"未匹配到信号塔外墙 {key}")
                center, exclude = assembly
                target, prop = (center, 7.6), detail.instances(exclude)
            preferred = approach(nav, target[0], model[0], tx) if model and not tower else ()
            if cameras and key in cameras:
                pose = np.array(cameras[key])
                check(pose.shape == (6,) and np.linalg.norm(target[0]-pose[3:]) < 5., key)
                preferred = [pose[:3]]
                target = pose[3:], target[1]
            result = render(target, prop, world, nav, renderer, detail, terrain, exclude, preferred)
            if console and not result:
                # Isolated terminals can be visible only from the entrance.
                result = render(aim(point, prop), prop, world, nav, renderer, detail, terrain)
            if not result:
                print(zone, key, "保留俯视", flush=True)
                continue
            image, eye, center = result
            image.save(dest, quality=88, method=5)
            print(zone, i, len(jobs), dest.name, *eye.round(3), *center.round(3), flush=True)
    finally:
        renderer.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--zone", nargs="+")
    parser.add_argument("--output", type=Path, default=CONTRACTS / "views")
    parser.add_argument("--list-files", action="store_true")
    parser.add_argument("--cameras", type=Path, help="复用各地区已审核的眼睛位置和目标坐标")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    data = json.loads((CONTRACTS / "data.json").read_text("utf8"))
    check(data["build"] == BUILD, "合约快照版本不匹配")
    objects = Objects(args.root)
    sites = viewpoints(data)
    zones = args.zone or data["maps"]
    if args.list_files:
        models = {objects.placement(key)[0] for z in zones for key in sites[z]}
        print(" ".join(sorted({v for m in models if m and m[0] not in EFFECTS for v in objects.sources(m)})))
        return
    assets = Surfaces(args.root / "views" / "fine", objects.geo)
    objects.materials = assets.materials = Materials(args.root / "views" / "materials", assets)
    poses = json.loads(args.cameras.read_text("utf8")) if args.cameras else {}
    ctx = moderngl.create_standalone_context()
    for zone in zones:
        export(zone, sites[zone], objects, assets, ctx, args.output, args.force, poses.get(zone))
        gc.collect()


if __name__ == "__main__":
    main()
