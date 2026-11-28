#!/usr/bin/env python3
"""Compile bounded Blender production recipes for the official MCP server.

This program never connects to Blender and never mutates a ``.blend`` file.
It validates user-controlled values and emits a complete Python program for
Blender Lab's official ``execute_blender_code`` tool. The caller records the
plan and code internally, gives only a concise summary, treats an explicit
user request as write authorization, executes one recipe at a time, and
verifies the structured ``HUB_BLENDER_RESULT=...`` line.

The recipes intentionally cover the high-value ideas in AhujaSid/blender-mcp
without installing its second socket server: world-space bounds, import
takeover, hierarchy-safe normalization, exact-object transforms, explicit
grid composition, and PBR texture wiring.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
import sys


MAX_NAME = 128
MAX_OBJECTS = 64
MODEL_EXTENSIONS = {".glb", ".gltf", ".fbx", ".obj", ".usd", ".usda", ".usdc", ".abc"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".exr", ".hdr", ".webp"}
EXPORT_EXTENSIONS = {".glb", ".gltf", ".fbx", ".usd", ".usda", ".usdc"}


class RecipeError(ValueError):
    pass


def _name(value: str, label: str) -> str:
    if not isinstance(value, str) or not value or len(value) > MAX_NAME:
        raise RecipeError(f"{label} 必须是 1..{MAX_NAME} 字符的非空名称")
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in value):
        raise RecipeError(f"{label} 不得包含控制字符")
    return value


def _number(value: float, label: str, *, positive: bool = False) -> float:
    value = float(value)
    if not math.isfinite(value):
        raise RecipeError(f"{label} 必须是有限数值")
    if positive and value <= 0:
        raise RecipeError(f"{label} 必须大于 0")
    if abs(value) > 10_000_000:
        raise RecipeError(f"{label} 绝对值过大")
    return value


def _vec3(values: list[float] | tuple[float, ...] | None, label: str,
          *, positive: bool = False) -> list[float] | None:
    if values is None:
        return None
    if len(values) != 3:
        raise RecipeError(f"{label} 必须恰好包含 3 个数值")
    return [_number(value, f"{label}[{index}]", positive=positive)
            for index, value in enumerate(values)]


def _local_file(value: str, extensions: set[str], label: str) -> str:
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise RecipeError(f"{label} 必须是绝对路径")
    try:
        path = path.resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise RecipeError(f"{label} 不存在或无法解析：{exc}") from exc
    if not path.is_file():
        raise RecipeError(f"{label} 不是普通文件")
    if path.suffix.lower() not in extensions:
        raise RecipeError(f"{label} 扩展名不支持：{path.suffix or '<none>'}")
    return str(path)


def _output_file(value: str, extensions: set[str], label: str) -> str:
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise RecipeError(f"{label} 必须是绝对路径")
    try:
        parent = path.parent.resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise RecipeError(f"{label} 的父目录不存在或无法解析：{exc}") from exc
    if not parent.is_dir():
        raise RecipeError(f"{label} 的父路径不是目录")
    resolved = parent / path.name
    if resolved.suffix.lower() not in extensions:
        raise RecipeError(f"{label} 扩展名不支持：{resolved.suffix or '<none>'}")
    if resolved.exists():
        raise RecipeError(f"{label} 已存在；拒绝覆盖：{resolved}")
    return str(resolved)


def _emit_result_program(payload: dict, body: str, *, include_bounds: bool = True) -> str:
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    bounds_helpers = """
from mathutils import Vector

def _world_bounds(objects):
    corners = []
    for obj in objects:
        if obj.type != 'MESH':
            continue
        corners.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
    if not corners:
        return None
    minimum = [min(point[index] for point in corners) for index in range(3)]
    maximum = [max(point[index] for point in corners) for index in range(3)]
    dimensions = [maximum[index] - minimum[index] for index in range(3)]
    center = [(minimum[index] + maximum[index]) * 0.5 for index in range(3)]
    return {
        'min': [round(float(v), 6) for v in minimum],
        'max': [round(float(v), 6) for v in maximum],
        'dimensions': [round(float(v), 6) for v in dimensions],
        'center': [round(float(v), 6) for v in center],
    }
""" if include_bounds else ""
    return (
        "import bpy\nimport json\nimport math\n"
        f"P = json.loads({encoded!r})\n"
        + bounds_helpers
        + "\n"
        + body.strip()
        + "\nprint('HUB_BLENDER_RESULT=' + json.dumps(result, ensure_ascii=False, sort_keys=True))\n"
    )


def _plan(recipe: str, risk: str, summary: str, payload: dict, code: str,
          verification: list[str]) -> dict:
    return {
        "status": "planned",
        "recipe": recipe,
        "risk": risk,
        "summary": summary,
        "payload": payload,
        "codeSha256": hashlib.sha256(code.encode("utf-8")).hexdigest(),
        "code": code,
        "execution": {
            "tool": "execute_blender_code",
            "serial": True,
            "confirmationRequired": False,
            "authorizationSource": "explicit-user-request" if risk != "read" else "read-only",
            "resultPrefix": "HUB_BLENDER_RESULT=",
        },
        "verification": verification,
    }


def compile_inspect(args: argparse.Namespace) -> dict:
    payload = {"object": _name(args.object, "--object")}
    body = """
obj = bpy.data.objects.get(P['object'])
if obj is None:
    raise RuntimeError(f"Object not found: {P['object']}")
mesh = obj.data if obj.type == 'MESH' else None
result = {
    'object': obj.name,
    'type': obj.type,
    'location': [round(float(v), 6) for v in obj.location],
    'rotationRadians': [round(float(v), 6) for v in obj.rotation_euler],
    'rotationDegrees': [round(math.degrees(float(v)), 6) for v in obj.rotation_euler],
    'scale': [round(float(v), 6) for v in obj.scale],
    'parent': obj.parent.name if obj.parent else None,
    'collections': sorted(collection.name for collection in obj.users_collection),
    'materials': [slot.material.name if slot.material else None for slot in obj.material_slots],
    'modifiers': [{'name': modifier.name, 'type': modifier.type} for modifier in obj.modifiers],
    'worldBounds': _world_bounds([obj]),
    'mesh': ({
        'vertices': len(mesh.vertices),
        'edges': len(mesh.edges),
        'polygons': len(mesh.polygons),
        'dataName': mesh.name,
        'dataUsers': mesh.users,
    } if mesh else None),
}
"""
    code = _emit_result_program(payload, body)
    return _plan("inspect-object", "read", f"读取对象 {payload['object']} 的精确结构与世界包围盒",
                 payload, code, ["核对 HUB_BLENDER_RESULT 中的对象名与 worldBounds"])


def compile_transform(args: argparse.Namespace) -> dict:
    location = _vec3(args.location, "--location")
    rotation = _vec3(args.rotation_deg, "--rotation-deg")
    scale = _vec3(args.scale, "--scale", positive=True)
    if location is None and rotation is None and scale is None:
        raise RecipeError("transform 至少需要 --location、--rotation-deg 或 --scale 之一")
    payload = {
        "object": _name(args.object, "--object"),
        "location": location,
        "rotationDegrees": rotation,
        "scale": scale,
    }
    body = """
obj = bpy.data.objects.get(P['object'])
if obj is None:
    raise RuntimeError(f"Object not found: {P['object']}")
before = {
    'location': [float(v) for v in obj.location],
    'rotationDegrees': [math.degrees(float(v)) for v in obj.rotation_euler],
    'scale': [float(v) for v in obj.scale],
    'worldBounds': _world_bounds([obj]),
}
if P['location'] is not None:
    obj.location = P['location']
if P['rotationDegrees'] is not None:
    obj.rotation_mode = 'XYZ'
    obj.rotation_euler = [math.radians(value) for value in P['rotationDegrees']]
if P['scale'] is not None:
    obj.scale = P['scale']
bpy.context.view_layer.update()
after = {
    'location': [round(float(v), 6) for v in obj.location],
    'rotationDegrees': [round(math.degrees(float(v)), 6) for v in obj.rotation_euler],
    'scale': [round(float(v), 6) for v in obj.scale],
    'worldBounds': _world_bounds([obj]),
}
result = {'object': obj.name, 'before': before, 'after': after}
"""
    code = _emit_result_program(payload, body)
    return _plan("transform-object", "write", f"修改现有对象 {payload['object']} 的显式 Transform",
                 payload, code, ["再次调用 inspect-object", "获取视觉预览并检查遮挡、落地与比例"])


def compile_grid(args: argparse.Namespace) -> dict:
    objects = [_name(item, "--object") for item in args.object]
    if len(objects) > MAX_OBJECTS:
        raise RecipeError(f"grid 最多接受 {MAX_OBJECTS} 个对象")
    if len(set(objects)) != len(objects):
        raise RecipeError("--object 列表不得重复")
    columns = int(args.columns)
    if not 1 <= columns <= 16:
        raise RecipeError("--columns 必须在 1..16")
    origin = _vec3(args.origin, "--origin")
    assert origin is not None
    payload = {
        "objects": objects,
        "columns": columns,
        "spacingX": _number(args.spacing_x, "--spacing-x", positive=True),
        "spacingY": _number(args.spacing_y, "--spacing-y", positive=True),
        "origin": origin,
        "groundZ": None if args.ground_z is None else _number(args.ground_z, "--ground-z"),
    }
    body = """
objects = []
for name in P['objects']:
    obj = bpy.data.objects.get(name)
    if obj is None:
        raise RuntimeError(f"Object not found: {name}")
    objects.append(obj)
before = {obj.name: [float(v) for v in obj.location] for obj in objects}
for index, obj in enumerate(objects):
    row, column = divmod(index, P['columns'])
    obj.location.x = P['origin'][0] + column * P['spacingX']
    obj.location.y = P['origin'][1] + row * P['spacingY']
    if P['groundZ'] is None:
        obj.location.z = P['origin'][2]
    else:
        bpy.context.view_layer.update()
        bounds = _world_bounds([obj])
        if bounds is None:
            obj.location.z = P['groundZ']
        else:
            obj.location.z += P['groundZ'] - bounds['min'][2]
bpy.context.view_layer.update()
result = {
    'objects': [obj.name for obj in objects],
    'before': before,
    'after': {obj.name: [round(float(v), 6) for v in obj.location] for obj in objects},
    'bounds': {obj.name: _world_bounds([obj]) for obj in objects},
}
"""
    code = _emit_result_program(payload, body)
    return _plan("arrange-grid", "batch-write",
                 f"将 {len(objects)} 个具名对象排成 {columns} 列网格", payload, code,
                 ["逐项核对 after 与 bounds", "截图检查间距和穿插"])


def compile_import(args: argparse.Namespace) -> dict:
    model_path = _local_file(args.path, MODEL_EXTENSIONS, "--path")
    target = None if args.target_max_dim is None else _number(
        args.target_max_dim, "--target-max-dim", positive=True)
    payload = {
        "path": model_path,
        "extension": Path(model_path).suffix.lower(),
        "collection": _name(args.collection, "--collection"),
        "container": _name(args.container or f"HUB_{Path(model_path).stem}_ROOT", "--container"),
        "targetMaxDimension": target,
        "targetXY": [_number(args.x, "--x"), _number(args.y, "--y")],
        "groundZ": _number(args.ground_z, "--ground-z"),
    }
    body = """
path = P['path']
ext = P['extension']
if bpy.data.objects.get(P['container']) is not None:
    raise RuntimeError(f"Container already exists: {P['container']}")
before = set(bpy.data.objects)
if ext in {'.glb', '.gltf'}:
    bpy.ops.import_scene.gltf(filepath=path)
elif ext == '.fbx':
    try:
        bpy.ops.wm.fbx_import(filepath=path)
    except (AttributeError, RuntimeError):
        bpy.ops.import_scene.fbx(filepath=path)
elif ext == '.obj':
    try:
        bpy.ops.wm.obj_import(filepath=path)
    except (AttributeError, RuntimeError):
        bpy.ops.import_scene.obj(filepath=path)
elif ext in {'.usd', '.usda', '.usdc'}:
    bpy.ops.wm.usd_import(filepath=path)
elif ext == '.abc':
    bpy.ops.wm.alembic_import(filepath=path)
else:
    raise RuntimeError(f"Unsupported model extension: {ext}")
bpy.context.view_layer.update()
created = sorted((obj for obj in bpy.data.objects if obj not in before), key=lambda obj: obj.name)
if not created:
    raise RuntimeError('Importer completed without creating any object')
created_set = set(created)
meshes = [obj for obj in created if obj.type == 'MESH']
if not meshes:
    raise RuntimeError('Imported data contains no mesh object')
target_collection = bpy.data.collections.get(P['collection'])
if target_collection is None:
    target_collection = bpy.data.collections.new(P['collection'])
    bpy.context.scene.collection.children.link(target_collection)
container = bpy.data.objects.new(P['container'], None)
target_collection.objects.link(container)
roots = [obj for obj in created if obj.parent not in created_set]
for obj in roots:
    world_matrix = obj.matrix_world.copy()
    obj.parent = container
    obj.matrix_world = world_matrix
bpy.context.view_layer.update()
initial_bounds = _world_bounds(meshes)
if initial_bounds is None:
    raise RuntimeError('Unable to calculate imported mesh bounds')
scale_factor = 1.0
if P['targetMaxDimension'] is not None:
    current_max = max(initial_bounds['dimensions'])
    if current_max <= 0:
        raise RuntimeError('Imported mesh has zero-size world bounds')
    scale_factor = P['targetMaxDimension'] / current_max
    container.scale = [scale_factor, scale_factor, scale_factor]
    bpy.context.view_layer.update()
scaled_bounds = _world_bounds(meshes)
delta = Vector((
    P['targetXY'][0] - scaled_bounds['center'][0],
    P['targetXY'][1] - scaled_bounds['center'][1],
    P['groundZ'] - scaled_bounds['min'][2],
))
container.location += delta
bpy.context.view_layer.update()
result = {
    'sourcePath': path,
    'createdObjects': [obj.name for obj in created],
    'rootObjects': [obj.name for obj in roots],
    'meshObjects': [obj.name for obj in meshes],
    'container': container.name,
    'collection': target_collection.name,
    'initialBounds': initial_bounds,
    'scaleFactor': round(float(scale_factor), 8),
    'finalBounds': _world_bounds(meshes),
}
"""
    code = _emit_result_program(payload, body)
    return _plan("import-takeover", "high-write",
                 f"导入 {Path(model_path).name}，只接管差集并按世界包围盒缩放/居中/落地",
                 payload, code,
                 ["核对 createdObjects 只包含本次差集", "调用 missing-files 摘要",
                  "逐项检查材质与贴图", "截图检查比例、悬空和穿插"])


def _material_assignment_body(material_expression: str) -> str:
    return f"""
obj = bpy.data.objects.get(P['object'])
if obj is None:
    raise RuntimeError(f"Object not found: {{P['object']}}")
if not hasattr(obj, 'data') or not hasattr(obj.data, 'materials'):
    raise RuntimeError(f"Object cannot accept materials: {{obj.name}}")
material = {material_expression}
while len(obj.data.materials) <= P['slot']:
    obj.data.materials.append(None)
slot = obj.material_slots[P['slot']]
before_material = slot.material.name if slot.material else None
slot.link = 'OBJECT'
slot.material = material
bpy.context.view_layer.update()
result = {{
    'object': obj.name,
    'slot': P['slot'],
    'link': slot.link,
    'beforeMaterial': before_material,
    'afterMaterial': slot.material.name if slot.material else None,
}}
"""


def compile_assign_material(args: argparse.Namespace) -> dict:
    if args.slot < 0 or args.slot > 63:
        raise RecipeError("--slot 必须在 0..63")
    payload = {
        "object": _name(args.object, "--object"),
        "material": _name(args.material, "--material"),
        "slot": args.slot,
    }
    body = """
material = bpy.data.materials.get(P['material'])
if material is None:
    raise RuntimeError(f"Material not found: {P['material']}")
""" + _material_assignment_body("material")
    code = _emit_result_program(payload, body, include_bounds=False)
    return _plan("assign-material", "write",
                 f"只给对象 {payload['object']} 的 slot {payload['slot']} 设置对象级材质覆盖",
                 payload, code, ["重新读取该对象材质槽", "截图比较外观"])


def compile_pbr(args: argparse.Namespace) -> dict:
    if args.slot < 0 or args.slot > 63:
        raise RecipeError("--slot 必须在 0..63")
    maps = {}
    for key in ("base_color", "roughness", "metallic", "normal", "ao", "height", "arm"):
        value = getattr(args, key)
        if value:
            maps[key] = _local_file(value, IMAGE_EXTENSIONS, f"--{key.replace('_', '-')}")
    if not maps:
        raise RecipeError("pbr-material 至少需要一张贴图")
    payload = {
        "object": _name(args.object, "--object"),
        "material": _name(args.material, "--material"),
        "slot": args.slot,
        "maps": maps,
        "normalStrength": _number(args.normal_strength, "--normal-strength", positive=True),
        "displacementScale": _number(args.displacement_scale, "--displacement-scale", positive=True),
    }
    body = """
if bpy.data.materials.get(P['material']) is not None:
    raise RuntimeError(f"Material already exists; refusing overwrite: {P['material']}")
material = bpy.data.materials.new(P['material'])
material.use_nodes = True
nodes = material.node_tree.nodes
links = material.node_tree.links
nodes.clear()
output = nodes.new('ShaderNodeOutputMaterial')
output.location = (700, 0)
principled = nodes.new('ShaderNodeBsdfPrincipled')
principled.location = (350, 0)
links.new(principled.outputs['BSDF'], output.inputs['Surface'])

texture_nodes = {}
for index, (kind, path) in enumerate(P['maps'].items()):
    image = bpy.data.images.load(path, check_existing=True)
    image.colorspace_settings.name = 'sRGB' if kind == 'base_color' else 'Non-Color'
    node = nodes.new('ShaderNodeTexImage')
    node.name = f"HUB_{kind}"
    node.label = kind
    node.location = (-650, 350 - index * 230)
    node.image = image
    texture_nodes[kind] = node

base_color_output = (texture_nodes['base_color'].outputs['Color']
                     if 'base_color' in texture_nodes else None)
ao_output = texture_nodes['ao'].outputs['Color'] if 'ao' in texture_nodes else None
if 'roughness' in texture_nodes:
    links.new(texture_nodes['roughness'].outputs['Color'], principled.inputs['Roughness'])
if 'metallic' in texture_nodes:
    links.new(texture_nodes['metallic'].outputs['Color'], principled.inputs['Metallic'])
if 'normal' in texture_nodes:
    normal = nodes.new('ShaderNodeNormalMap')
    normal.location = (50, -180)
    normal.inputs['Strength'].default_value = P['normalStrength']
    links.new(texture_nodes['normal'].outputs['Color'], normal.inputs['Color'])
    links.new(normal.outputs['Normal'], principled.inputs['Normal'])
if 'height' in texture_nodes:
    displacement = nodes.new('ShaderNodeDisplacement')
    displacement.location = (350, -300)
    displacement.inputs['Scale'].default_value = P['displacementScale']
    links.new(texture_nodes['height'].outputs['Color'], displacement.inputs['Height'])
    links.new(displacement.outputs['Displacement'], output.inputs['Displacement'])
if 'arm' in texture_nodes:
    if bpy.app.version >= (4, 0, 0):
        separate = nodes.new('ShaderNodeSeparateColor')
        input_name, red, green, blue = 'Color', 'Red', 'Green', 'Blue'
    else:
        separate = nodes.new('ShaderNodeSeparateRGB')
        input_name, red, green, blue = 'Image', 'R', 'G', 'B'
    separate.location = (-250, -500)
    links.new(texture_nodes['arm'].outputs['Color'], separate.inputs[input_name])
    if ao_output is None:
        ao_output = separate.outputs[red]
    if 'roughness' not in texture_nodes:
        links.new(separate.outputs[green], principled.inputs['Roughness'])
    if 'metallic' not in texture_nodes:
        links.new(separate.outputs[blue], principled.inputs['Metallic'])

# Principled has no dedicated AO input.  Multiply AO (including packed ARM red)
# into either the supplied base-color texture or the shader's default color.
if ao_output is not None:
    multiply = nodes.new('ShaderNodeMixRGB')
    multiply.name = 'HUB_BaseColor_AO'
    multiply.label = 'Base Color × AO'
    multiply.blend_type = 'MULTIPLY'
    multiply.inputs['Fac'].default_value = 1.0
    multiply.location = (40, 180)
    if base_color_output is not None:
        links.new(base_color_output, multiply.inputs[1])
    else:
        multiply.inputs[1].default_value = principled.inputs['Base Color'].default_value
    links.new(ao_output, multiply.inputs[2])
    links.new(multiply.outputs['Color'], principled.inputs['Base Color'])
elif base_color_output is not None:
    links.new(base_color_output, principled.inputs['Base Color'])

obj = bpy.data.objects.get(P['object'])
if obj is None:
    bpy.data.materials.remove(material)
    raise RuntimeError(f"Object not found: {P['object']}")
if not hasattr(obj, 'data') or not hasattr(obj.data, 'materials'):
    bpy.data.materials.remove(material)
    raise RuntimeError(f"Object cannot accept materials: {obj.name}")
while len(obj.data.materials) <= P['slot']:
    obj.data.materials.append(None)
slot = obj.material_slots[P['slot']]
before_material = slot.material.name if slot.material else None
slot.link = 'OBJECT'
slot.material = material
bpy.context.view_layer.update()
result = {
    'object': obj.name,
    'slot': P['slot'],
    'link': slot.link,
    'beforeMaterial': before_material,
    'afterMaterial': material.name,
    'maps': {kind: {'image': node.image.name, 'colorspace': node.image.colorspace_settings.name}
             for kind, node in texture_nodes.items()},
    'nodeCount': len(nodes),
}
"""
    code = _emit_result_program(payload, body, include_bounds=False)
    return _plan("create-pbr-material", "high-write",
                 f"创建新 PBR 材质 {payload['material']} 并对象级覆盖 {payload['object']} 的 slot {payload['slot']}",
                 payload, code,
                 ["核对每张图的 colorspace", "重新读取材质槽", "渲染预览检查法线和粗糙度方向"])


def compile_duplicate_grid(args: argparse.Namespace) -> dict:
    count = int(args.count)
    if not 1 <= count <= MAX_OBJECTS:
        raise RecipeError(f"--count 必须在 1..{MAX_OBJECTS}")
    columns = int(args.columns)
    if not 1 <= columns <= 16:
        raise RecipeError("--columns 必须在 1..16")
    origin = _vec3(args.origin, "--origin")
    assert origin is not None
    payload = {
        "source": _name(args.source, "--source"),
        "prefix": _name(args.prefix, "--prefix"),
        "collection": _name(args.collection, "--collection"),
        "count": count,
        "columns": columns,
        "spacingX": _number(args.spacing_x, "--spacing-x", positive=True),
        "spacingY": _number(args.spacing_y, "--spacing-y", positive=True),
        "origin": origin,
        "groundZ": None if args.ground_z is None else _number(args.ground_z, "--ground-z"),
        "linkedData": bool(args.linked_data),
    }
    body = """
source = bpy.data.objects.get(P['source'])
if source is None:
    raise RuntimeError(f"Object not found: {P['source']}")
if source.type != 'MESH':
    raise RuntimeError(f"duplicate-grid currently requires a MESH source: {source.name}")
planned_names = [f"{P['prefix']}_{index + 1:02d}" for index in range(P['count'])]
conflicts = [name for name in planned_names if bpy.data.objects.get(name) is not None]
if conflicts:
    raise RuntimeError(f"Planned object names already exist: {conflicts}")
target_collection = bpy.data.collections.get(P['collection'])
if target_collection is None:
    target_collection = bpy.data.collections.new(P['collection'])
    bpy.context.scene.collection.children.link(target_collection)
created = []
for index, name in enumerate(planned_names):
    row, column = divmod(index, P['columns'])
    obj = source.copy()
    if source.data is not None and not P['linkedData']:
        obj.data = source.data.copy()
    obj.name = name
    obj.parent = None
    target_collection.objects.link(obj)
    obj.location = (
        P['origin'][0] + column * P['spacingX'],
        P['origin'][1] + row * P['spacingY'],
        P['origin'][2],
    )
    created.append(obj)
bpy.context.view_layer.update()
if P['groundZ'] is not None:
    for obj in created:
        bounds = _world_bounds([obj])
        if bounds is not None:
            obj.location.z += P['groundZ'] - bounds['min'][2]
    bpy.context.view_layer.update()
result = {
    'source': source.name,
    'created': [obj.name for obj in created],
    'collection': target_collection.name,
    'linkedData': P['linkedData'],
    'meshData': {obj.name: obj.data.name for obj in created},
    'locations': {obj.name: [round(float(v), 6) for v in obj.location] for obj in created},
    'bounds': {obj.name: _world_bounds([obj]) for obj in created},
}
"""
    code = _emit_result_program(payload, body)
    mode = "共享 Mesh Data" if payload["linkedData"] else "复制独立 Mesh Data"
    return _plan("duplicate-grid", "batch-write",
                 f"从 {payload['source']} 创建 {count} 个具名副本并排成网格（{mode}）",
                 payload, code, ["核对 created 数量和名称", "截图检查间距、落地与穿插"])


def compile_replace_image(args: argparse.Namespace) -> dict:
    image_path = _local_file(args.path, IMAGE_EXTENSIONS, "--path")
    payload = {
        "material": _name(args.material, "--material"),
        "node": _name(args.node, "--node"),
        "path": image_path,
        "colorspace": args.colorspace,
    }
    body = """
material = bpy.data.materials.get(P['material'])
if material is None or not material.use_nodes or material.node_tree is None:
    raise RuntimeError(f"Node material not found: {P['material']}")
node = material.node_tree.nodes.get(P['node'])
if node is None:
    raise RuntimeError(f"Material node not found: {P['node']}")
if node.bl_idname != 'ShaderNodeTexImage':
    raise RuntimeError(f"Target node is not an Image Texture node: {node.bl_idname}")
image = bpy.data.images.load(P['path'], check_existing=True)
image.colorspace_settings.name = P['colorspace']
before = node.image.name if node.image else None
node.image = image
result = {
    'material': material.name,
    'node': node.name,
    'materialUsers': material.users,
    'beforeImage': before,
    'afterImage': image.name,
    'sourcePath': bpy.path.abspath(image.filepath),
    'colorspace': image.colorspace_settings.name,
}
"""
    code = _emit_result_program(payload, body, include_bounds=False)
    return _plan("replace-image-texture", "high-write",
                 f"替换材质 {payload['material']} 的 Image Texture 节点 {payload['node']}",
                 payload, code,
                 ["确认 materialUsers 影响范围", "重新读取节点与图像路径", "渲染预览检查色彩空间"])


def compile_hdri_world(args: argparse.Namespace) -> dict:
    hdri_path = _local_file(args.path, {".hdr", ".exr"}, "--path")
    payload = {
        "path": hdri_path,
        "world": _name(args.world, "--world"),
        "strength": _number(args.strength, "--strength", positive=True),
        "rotationDegrees": _number(args.rotation_deg, "--rotation-deg"),
    }
    body = """
if bpy.data.worlds.get(P['world']) is not None:
    raise RuntimeError(f"World already exists; refusing overwrite: {P['world']}")
image = bpy.data.images.load(P['path'], check_existing=True)
image.colorspace_settings.name = 'Non-Color'
world = bpy.data.worlds.new(P['world'])
world.use_nodes = True
nodes = world.node_tree.nodes
links = world.node_tree.links
nodes.clear()
output = nodes.new('ShaderNodeOutputWorld')
output.location = (600, 0)
background = nodes.new('ShaderNodeBackground')
background.location = (320, 0)
background.inputs['Strength'].default_value = P['strength']
environment = nodes.new('ShaderNodeTexEnvironment')
environment.location = (-150, 0)
environment.image = image
mapping = nodes.new('ShaderNodeMapping')
mapping.location = (-420, 0)
mapping.inputs['Rotation'].default_value[2] = math.radians(P['rotationDegrees'])
coordinates = nodes.new('ShaderNodeTexCoord')
coordinates.location = (-650, 0)
links.new(coordinates.outputs['Generated'], mapping.inputs['Vector'])
links.new(mapping.outputs['Vector'], environment.inputs['Vector'])
links.new(environment.outputs['Color'], background.inputs['Color'])
links.new(background.outputs['Background'], output.inputs['Surface'])
before_world = bpy.context.scene.world.name if bpy.context.scene.world else None
bpy.context.scene.world = world
result = {
    'scene': bpy.context.scene.name,
    'beforeWorld': before_world,
    'afterWorld': world.name,
    'image': image.name,
    'sourcePath': bpy.path.abspath(image.filepath),
    'colorspace': image.colorspace_settings.name,
    'strength': float(background.inputs['Strength'].default_value),
    'rotationDegrees': P['rotationDegrees'],
}
"""
    code = _emit_result_program(payload, body, include_bounds=False)
    return _plan("create-hdri-world", "high-write",
                 f"从本地 {Path(hdri_path).name} 创建新 World {payload['world']} 并绑定当前场景",
                 payload, code,
                 ["重新读取当前 Scene.world", "渲染预览检查曝光、方向与背景"])


def compile_camera_shot(args: argparse.Namespace) -> dict:
    payload = {
        "camera": _name(args.camera, "--camera"),
        "target": _name(args.target, "--target"),
        "location": _vec3(args.location, "--location"),
        "lensMm": _number(args.lens, "--lens", positive=True),
    }
    body = """
camera = bpy.data.objects.get(P['camera'])
target = bpy.data.objects.get(P['target'])
if camera is None or camera.type != 'CAMERA':
    raise RuntimeError(f"Camera object not found or wrong type: {P['camera']}")
if target is None:
    raise RuntimeError(f"Target object not found: {P['target']}")
before = {
    'location': [float(v) for v in camera.location],
    'rotationDegrees': [math.degrees(float(v)) for v in camera.rotation_euler],
    'lensMm': float(camera.data.lens),
    'sceneCamera': bpy.context.scene.camera.name if bpy.context.scene.camera else None,
}
camera.location = P['location']
direction = target.matrix_world.translation - camera.matrix_world.translation
if direction.length < 1e-8:
    raise RuntimeError('Camera and target occupy the same world position')
camera.rotation_mode = 'XYZ'
camera.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler('XYZ')
camera.data.lens = P['lensMm']
bpy.context.scene.camera = camera
bpy.context.view_layer.update()
result = {
    'camera': camera.name,
    'target': target.name,
    'before': before,
    'after': {
        'location': [round(float(v), 6) for v in camera.location],
        'rotationDegrees': [round(math.degrees(float(v)), 6) for v in camera.rotation_euler],
        'lensMm': float(camera.data.lens),
        'sceneCamera': bpy.context.scene.camera.name,
    },
}
"""
    code = _emit_result_program(payload, body)
    return _plan("camera-shot", "write",
                 f"把现有相机 {payload['camera']} 放到显式位置并对准 {payload['target']}",
                 payload, code,
                 ["读取相机 Transform 与 lens", "调用相机/渲染预览确认构图、裁切与遮挡"])


def compile_turntable(args: argparse.Namespace) -> dict:
    start = int(args.start_frame)
    end = int(args.end_frame)
    if not 0 <= start < end <= 1_000_000:
        raise RecipeError("turntable 需要 0 <= start-frame < end-frame <= 1000000")
    degrees = _number(args.degrees, "--degrees")
    if abs(degrees) < 1e-6 or abs(degrees) > 3600:
        raise RecipeError("--degrees 绝对值必须在 0..3600 之间且不能为 0")
    payload = {
        "object": _name(args.object, "--object"),
        "axis": args.axis,
        "startFrame": start,
        "endFrame": end,
        "degrees": degrees,
    }
    body = """
obj = bpy.data.objects.get(P['object'])
if obj is None:
    raise RuntimeError(f"Object not found: {P['object']}")
if obj.animation_data and obj.animation_data.action:
    raise RuntimeError('Object already has an Action; refusing to merge or overwrite animation')
axis_index = {'X': 0, 'Y': 1, 'Z': 2}[P['axis']]
scene = bpy.context.scene
old_frame = scene.frame_current
old_rotation_mode = obj.rotation_mode
base = [float(v) for v in obj.rotation_euler]
try:
    obj.rotation_mode = 'XYZ'
    scene.frame_set(P['startFrame'])
    obj.rotation_euler = base
    obj.keyframe_insert(data_path='rotation_euler', frame=P['startFrame'], group='HUB_Turntable')
    scene.frame_set(P['endFrame'])
    finish = list(base)
    finish[axis_index] += math.radians(P['degrees'])
    obj.rotation_euler = finish
    obj.keyframe_insert(data_path='rotation_euler', frame=P['endFrame'], group='HUB_Turntable')
    action = obj.animation_data.action if obj.animation_data else None
    if action:
        curves = []
        if hasattr(action, 'fcurves'):
            curves.extend(action.fcurves)
        else:
            for layer in action.layers:
                for strip in layer.strips:
                    if hasattr(strip, 'channelbags'):
                        for channelbag in strip.channelbags:
                            curves.extend(channelbag.fcurves)
        for curve in curves:
            for point in curve.keyframe_points:
                point.interpolation = 'LINEAR'
finally:
    scene.frame_set(old_frame)
result = {
    'object': obj.name,
    'action': obj.animation_data.action.name if obj.animation_data and obj.animation_data.action else None,
    'axis': P['axis'],
    'startFrame': P['startFrame'],
    'endFrame': P['endFrame'],
    'degrees': P['degrees'],
    'restoredFrame': scene.frame_current,
    'previousRotationMode': old_rotation_mode,
}
"""
    code = _emit_result_program(payload, body)
    return _plan("turntable", "high-write",
                 f"为 {payload['object']} 创建 {start}..{end} 帧的线性转台动画",
                 payload, code,
                 ["复读 Action、FCurve 与两端关键帧", "预览起始/中间/结束帧", "确认循环接缝"])


def compile_export_selection(args: argparse.Namespace) -> dict:
    objects = [_name(item, "--object") for item in args.object]
    if len(objects) > MAX_OBJECTS:
        raise RecipeError(f"export-selection 最多接受 {MAX_OBJECTS} 个对象")
    if len(set(objects)) != len(objects):
        raise RecipeError("--object 列表不得重复")
    output = _output_file(args.path, EXPORT_EXTENSIONS, "--path")
    payload = {
        "objects": objects,
        "path": output,
        "extension": Path(output).suffix.lower(),
    }
    body = """
from pathlib import Path

output = Path(P['path'])
if output.exists():
    raise RuntimeError(f"Export target already exists; refusing overwrite: {output}")
objects = []
for name in P['objects']:
    obj = bpy.data.objects.get(name)
    if obj is None:
        raise RuntimeError(f"Object not found: {name}")
    objects.append(obj)
old_active = bpy.context.view_layer.objects.active
old_selection = [obj for obj in bpy.context.selected_objects]
try:
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    ext = P['extension']
    if ext in {'.glb', '.gltf'}:
        bpy.ops.export_scene.gltf(filepath=str(output), use_selection=True,
                                  export_format='GLB' if ext == '.glb' else 'GLTF_SEPARATE')
    elif ext == '.fbx':
        bpy.ops.export_scene.fbx(filepath=str(output), use_selection=True)
    elif ext in {'.usd', '.usda', '.usdc'}:
        bpy.ops.wm.usd_export(filepath=str(output), selected_objects_only=True)
    else:
        raise RuntimeError(f"Unsupported export extension: {ext}")
finally:
    bpy.ops.object.select_all(action='DESELECT')
    for obj in old_selection:
        if obj.name in bpy.data.objects:
            obj.select_set(True)
    if old_active and old_active.name in bpy.data.objects:
        bpy.context.view_layer.objects.active = old_active
if not output.is_file() or output.stat().st_size <= 0:
    raise RuntimeError('Exporter returned without a non-empty output file')
result = {
    'objects': [obj.name for obj in objects],
    'path': str(output),
    'bytes': output.stat().st_size,
    'extension': P['extension'],
    'selectionRestored': sorted(obj.name for obj in bpy.context.selected_objects),
}
"""
    code = _emit_result_program(payload, body, include_bounds=False)
    return _plan("export-selection", "external-file-write",
                 f"把 {len(objects)} 个具名对象导出到新文件 {output}", payload, code,
                 ["确认输出文件存在且非空", "重新导入到空场景检查层级、材质、单位和动画"])


def catalog() -> dict:
    return {
        "status": "ok",
        "recipes": [
            {"name": "inspect-object", "risk": "read", "purpose": "世界 AABB、Transform、材质、网格统计"},
            {"name": "transform", "risk": "write", "purpose": "移动、旋转、缩放现有对象"},
            {"name": "grid", "risk": "batch-write", "purpose": "按具名对象清单阵列并可逐项落地"},
            {"name": "import-takeover", "risk": "high-write", "purpose": "导入本地模型、差集接管、统一比例、居中落地"},
            {"name": "assign-material", "risk": "write", "purpose": "对象级材质覆盖，不改其他实例"},
            {"name": "pbr-material", "risk": "high-write", "purpose": "从本地贴图创建 PBR 节点材质并绑定"},
            {"name": "duplicate-grid", "risk": "batch-write", "purpose": "复用一个 Mesh 对象创建具名网格副本"},
            {"name": "replace-image-texture", "risk": "high-write", "purpose": "替换已有材质的精确 Image Texture 节点"},
            {"name": "hdri-world", "risk": "high-write", "purpose": "从本地 HDR/EXR 创建并绑定世界环境"},
            {"name": "camera-shot", "risk": "write", "purpose": "现有相机显式定位、对准目标并设置焦段"},
            {"name": "turntable", "risk": "high-write", "purpose": "为无现有 Action 的对象创建有界转台关键帧"},
            {"name": "export-selection", "risk": "external-file-write", "purpose": "导出具名对象到新的 glTF/FBX/USD 文件"},
        ],
        "boundary": "只生成代码；实际执行必须走官方 execute_blender_code，原请求明确时直接执行并按 Skill 复查",
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Blender 官方 MCP 的有界 Recipe 编译器")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("catalog", help="列出可用 Recipe")

    inspect = sub.add_parser("inspect-object", help="生成只读对象深度检查代码")
    inspect.add_argument("--object", required=True)

    transform = sub.add_parser("transform", help="生成已有对象 Transform 写入代码")
    transform.add_argument("--object", required=True)
    transform.add_argument("--location", nargs=3, type=float)
    transform.add_argument("--rotation-deg", nargs=3, type=float)
    transform.add_argument("--scale", nargs=3, type=float)

    grid = sub.add_parser("grid", help="生成显式对象网格阵列代码")
    grid.add_argument("--object", action="append", required=True)
    grid.add_argument("--columns", type=int, default=4)
    grid.add_argument("--spacing-x", type=float, default=2.0)
    grid.add_argument("--spacing-y", type=float, default=2.0)
    grid.add_argument("--origin", nargs=3, type=float, default=[0.0, 0.0, 0.0])
    grid.add_argument("--ground-z", type=float)

    imported = sub.add_parser("import-takeover", help="生成本地模型导入与 AABB 接管代码")
    imported.add_argument("--path", required=True)
    imported.add_argument("--collection", default="HUB_Imports")
    imported.add_argument("--container")
    imported.add_argument("--target-max-dim", type=float)
    imported.add_argument("--x", type=float, default=0.0)
    imported.add_argument("--y", type=float, default=0.0)
    imported.add_argument("--ground-z", type=float, default=0.0)

    assign = sub.add_parser("assign-material", help="生成对象级材质覆盖代码")
    assign.add_argument("--object", required=True)
    assign.add_argument("--material", required=True)
    assign.add_argument("--slot", type=int, default=0)

    pbr = sub.add_parser("pbr-material", help="生成 PBR 贴图材质并绑定代码")
    pbr.add_argument("--object", required=True)
    pbr.add_argument("--material", required=True)
    pbr.add_argument("--slot", type=int, default=0)
    pbr.add_argument("--base-color")
    pbr.add_argument("--roughness")
    pbr.add_argument("--metallic")
    pbr.add_argument("--normal")
    pbr.add_argument("--ao")
    pbr.add_argument("--height")
    pbr.add_argument("--arm", help="R=AO, G=Roughness, B=Metallic 的打包贴图")
    pbr.add_argument("--normal-strength", type=float, default=1.0)
    pbr.add_argument("--displacement-scale", type=float, default=0.1)

    duplicate = sub.add_parser("duplicate-grid", help="从一个 Mesh 源创建具名网格副本")
    duplicate.add_argument("--source", required=True)
    duplicate.add_argument("--prefix", required=True)
    duplicate.add_argument("--collection", default="HUB_Compositions")
    duplicate.add_argument("--count", type=int, required=True)
    duplicate.add_argument("--columns", type=int, default=4)
    duplicate.add_argument("--spacing-x", type=float, default=2.0)
    duplicate.add_argument("--spacing-y", type=float, default=2.0)
    duplicate.add_argument("--origin", nargs=3, type=float, default=[0.0, 0.0, 0.0])
    duplicate.add_argument("--ground-z", type=float)
    duplicate.add_argument("--linked-data", action="store_true",
                           help="副本共享源 Mesh Data；默认复制独立 Mesh Data")

    replace = sub.add_parser("replace-image-texture", help="替换材质中精确 Image Texture 节点")
    replace.add_argument("--material", required=True)
    replace.add_argument("--node", required=True)
    replace.add_argument("--path", required=True)
    replace.add_argument("--colorspace", choices=("sRGB", "Non-Color"), required=True)

    hdri = sub.add_parser("hdri-world", help="从本地 HDR/EXR 创建世界环境")
    hdri.add_argument("--path", required=True)
    hdri.add_argument("--world", required=True)
    hdri.add_argument("--strength", type=float, default=1.0)
    hdri.add_argument("--rotation-deg", type=float, default=0.0)

    camera = sub.add_parser("camera-shot", help="定位现有相机、对准目标并设置焦段")
    camera.add_argument("--camera", required=True)
    camera.add_argument("--target", required=True)
    camera.add_argument("--location", nargs=3, type=float, required=True)
    camera.add_argument("--lens", type=float, default=50.0)

    turntable = sub.add_parser("turntable", help="为无现有 Action 的对象生成转台动画")
    turntable.add_argument("--object", required=True)
    turntable.add_argument("--axis", choices=("X", "Y", "Z"), default="Z")
    turntable.add_argument("--start-frame", type=int, default=1)
    turntable.add_argument("--end-frame", type=int, default=121)
    turntable.add_argument("--degrees", type=float, default=360.0)

    exported = sub.add_parser("export-selection", help="把具名对象导出到新的 glTF/FBX/USD 文件")
    exported.add_argument("--object", action="append", required=True)
    exported.add_argument("--path", required=True)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "catalog":
            result = catalog()
        elif args.command == "inspect-object":
            result = compile_inspect(args)
        elif args.command == "transform":
            result = compile_transform(args)
        elif args.command == "grid":
            result = compile_grid(args)
        elif args.command == "import-takeover":
            result = compile_import(args)
        elif args.command == "assign-material":
            result = compile_assign_material(args)
        elif args.command == "pbr-material":
            result = compile_pbr(args)
        elif args.command == "duplicate-grid":
            result = compile_duplicate_grid(args)
        elif args.command == "replace-image-texture":
            result = compile_replace_image(args)
        elif args.command == "hdri-world":
            result = compile_hdri_world(args)
        elif args.command == "camera-shot":
            result = compile_camera_shot(args)
        elif args.command == "turntable":
            result = compile_turntable(args)
        else:
            result = compile_export_selection(args)
    except RecipeError as exc:
        print(json.dumps({"status": "fail", "error": str(exc)}, ensure_ascii=False))
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
