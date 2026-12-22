"""Path-traced sets for Quarter Turn.

Usage: python scenes.py <scene id> <cache dir> <out dir> [scale]
Needs `pip install bpy numpy pillow`. Scenery uses CC0 assets from polyhaven.com.

For each scene this writes
  <id>-plate.png  the room, table and brass base, seen from the game camera
  <id>-env.png    lighting around the cube, equirectangular, value = 16 * v^2
The cube itself is not in the plate; its soft shadow and reflections are.
One unit is one cube edge (12 cm). The game camera must match CAM below.
"""
import json, math, os, sys, urllib.request
import bpy, numpy as np
from PIL import Image

CAM = dict(pos=(0, 1.85, 5.8), look=(0, 0.95, 0), vfov=38.0, aspect=1.3)
CUBE_Y = 0.95
SCENES = {
    'maple':     dict(hdri='carpentry_shop_02', rot=20, table='wood_table_001', tile=2.4, prop='hand_plane_no4', at=(-1.75, -1.0), turn=35, ev=0.42),
    'porcelain': dict(hdri='photo_studio_loft_hall', rot=60, table='rough_linen', tile=2.2, prop='ceramic_vase_01', at=(1.75, -1.35), turn=0, ev=0.6),
    'steel':     dict(hdri='machine_shop_02', rot=120, table='metal_plate_02', tile=2.6, prop='metal_toolbox', at=(-2.0, -1.5), turn=-25, ev=0.42),
    'seaglass':  dict(hdri='spiaggia_di_mondello', rot=90, table='coast_sand_03', tile=5.0, prop='lambis_shell', at=(1.5, -0.7), turn=40, ev=0.6, open=True),
    'marble':    dict(hdri='ballroom', rot=0, table='marble_01', tile=4.0, prop='brass_candleholders', at=(1.8, -1.3), turn=0, ev=0.5, size=2.4),
    'meteorite': dict(hdri='rogland_moonlit_night', rot=0, table='moon_dusted_01', tile=5.0, prop='moon_rock_03', at=(-1.9, -1.4), turn=20, ev=0.15, tint=(.22, .42, 1), open=True, key=True),
}
API = 'https://api.polyhaven.com/files/'
UA = {'User-Agent': 'asset-fetch/1.0'}
b = lambda v: (v[0], -v[2], v[1])  # game space (y up) to Blender (z up)


def fetch(url, path):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r, open(path, 'wb') as f:
            f.write(r.read())
    return path


def files(asset):
    with urllib.request.urlopen(urllib.request.Request(API + asset, headers=UA)) as r:
        return json.load(r)


def texture_set(asset, cache):
    info, out = files(asset), {}
    for key, name in (('Diffuse', 'diff'), ('nor_gl', 'nor'), ('Rough', 'rough'), ('Displacement', 'disp')):
        if key in info:
            out[name] = fetch(info[key]['2k']['jpg']['url'], f'{cache}/{asset}/{name}.jpg')
    return out


def model(asset, cache):
    entry = files(asset)['gltf']['1k']['gltf']
    root = f'{cache}/{asset}'
    for rel, f in entry['include'].items():
        fetch(f['url'], f'{root}/{rel}')
    return fetch(entry['url'], f'{root}/{asset}.gltf')


def principled(name, **inputs):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    node = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    for k, v in inputs.items():
        node.inputs[k.replace('_', ' ')].default_value = v
    return mat, node


def table_material(asset, tile, cache):
    mat, bsdf = principled('table')
    nt = mat.node_tree
    coord, mapping = nt.nodes.new('ShaderNodeTexCoord'), nt.nodes.new('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = (1 / tile,) * 3
    nt.links.new(coord.outputs['Object'], mapping.inputs['Vector'])
    def img(path, data):
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(path)
        if data: n.image.colorspace_settings.name = 'Non-Color'
        nt.links.new(mapping.outputs['Vector'], n.inputs['Vector'])
        return n
    t = texture_set(asset, cache)
    nt.links.new(img(t['diff'], False).outputs['Color'], bsdf.inputs['Base Color'])
    if 'rough' in t: nt.links.new(img(t['rough'], True).outputs['Color'], bsdf.inputs['Roughness'])
    if 'nor' in t:
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(img(t['nor'], True).outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def lathe(name, profile, mat, steps=160):
    """Turned metal: revolve (radius, height) pairs around the vertical axis."""
    verts, faces, n = [], [], len(profile)
    for s in range(steps):
        a = 2 * math.pi * s / steps
        verts += [(r * math.cos(a), r * math.sin(a), z) for r, z in profile]
    for s in range(steps):
        for i in range(n - 1):
            p, q = s * n + i, ((s + 1) % steps) * n + i
            faces.append((p, q, q + 1, p + 1))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(mat)
    bev = ob.modifiers.new('bevel', 'BEVEL'); bev.width = 0.006; bev.segments = 3; bev.limit_method = 'ANGLE'
    for p in me.polygons: p.use_smooth = True
    ob.modifiers.new('wn', 'WEIGHTED_NORMAL')
    return ob


def build(sid, cache):
    s = SCENES[sid]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene

    # Lighting: scale the HDRI so every room lands at a similar exposure.
    hdr = bpy.data.images.load(fetch(files(s['hdri'])['hdri']['2k']['hdr']['url'], f"{cache}/{s['hdri']}.hdr"))
    px = np.empty(len(hdr.pixels), np.float32); hdr.pixels.foreach_get(px)
    lum = px.reshape(hdr.size[1], hdr.size[0], 4)[..., :3] @ np.array([.2126, .7152, .0722])
    weight = np.sin(np.linspace(0, math.pi, lum.shape[0]))[:, None]
    mean = float((np.minimum(lum, 20) * weight).sum() / (weight.sum() * lum.shape[1]))
    world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
    nt = world.node_tree
    bg = next(n for n in nt.nodes if n.type == 'BACKGROUND')
    bg.inputs['Strength'].default_value = s['ev'] / mean
    env, co, mp = (nt.nodes.new(k) for k in ('ShaderNodeTexEnvironment', 'ShaderNodeTexCoord', 'ShaderNodeMapping'))
    env.image = hdr
    mp.inputs['Rotation'].default_value[2] = math.radians(s['rot'])
    nt.links.new(co.outputs['Generated'], mp.inputs['Vector'])
    nt.links.new(mp.outputs['Vector'], env.inputs['Vector'])
    if 'tint' in s:  # moonlight: photographed bright, graded to night
        mix = nt.nodes.new('ShaderNodeVectorMath'); mix.operation = 'MULTIPLY'
        mix.inputs[1].default_value = s['tint']
        nt.links.new(env.outputs['Color'], mix.inputs[0]); nt.links.new(mix.outputs[0], bg.inputs['Color'])
    else:
        nt.links.new(env.outputs['Color'], bg.inputs['Color'])

    # A large softbox, as a photographer would add, keeps the front of the cube readable.
    def area(pos, size, power, color):
        d = bpy.data.lights.new('key', 'AREA'); d.size = size; d.energy = power; d.color = color
        o = bpy.data.objects.new('key', d); bpy.context.collection.objects.link(o)
        o.location = b(pos); o.visible_camera = False
        from mathutils import Vector
        o.rotation_euler = (Vector(b((0, CUBE_Y, 0))) - Vector(b(pos))).to_track_quat('-Z', 'Y').to_euler()
    area((-3.2, 4.2, 3.4), 2.4, 190 if s.get('key') else 110, (1, .93, .84) if s.get('key') else (1, .97, .93))

    # Table (finite indoors, open ground outside)
    half = 40 if s.get('open') else 4.2
    bpy.ops.mesh.primitive_plane_add(size=2, location=(0, 0, 0))
    top = bpy.context.object
    top.scale = (half * (1 if s.get('open') else 1.35), half * (1 if s.get('open') else .8), 1)
    bpy.ops.object.transform_apply(scale=True)
    if not s.get('open'):
        top.modifiers.new('t', 'SOLIDIFY').thickness = 0.35
        bv = top.modifiers.new('b', 'BEVEL'); bv.width = 0.05; bv.segments = 4
    top.data.materials.append(table_material(s['table'], s['tile'], cache))

    # Levitation base: turned brass with a dark glass lens
    brass, _ = principled('brass', Base_Color=(.78, .53, .22, 1), Metallic=1.0, Roughness=.24)
    dark, _ = principled('dark', Base_Color=(.012, .012, .014, 1), Roughness=.08)
    steel, _ = principled('steel', Base_Color=(.55, .55, .57, 1), Metallic=1.0, Roughness=.32)
    lathe('foot', [(0, 0), (.60, 0), (.62, .015), (.62, .05), (.60, .065), (.585, .065), (.585, .08), (.57, .08), (.545, .125), (.50, .14), (.44, .14), (.43, .128), (0, .128)], brass)
    lathe('lens', [(0, .152), (.2, .150), (.36, .142), (.415, .13)], dark)
    lathe('ring', [(.585, .062), (.602, .062), (.602, .082), (.585, .082)], steel)
    for k in range(48):  # degree marks
        a = 2 * math.pi * k / 48
        bpy.ops.mesh.primitive_cube_add(size=1, location=(.472 * math.cos(a), .472 * math.sin(a), .1405), rotation=(0, 0, a))
        o = bpy.context.object; o.scale = (.045 if k % 12 == 0 else .025, .004, .002); o.data.materials.append(dark)

    # Prop
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=model(s['prop'], cache))
    new = [o for o in bpy.data.objects if o not in before]
    root = bpy.data.objects.new('prop', None); bpy.context.collection.objects.link(root)
    for o in new:
        if o.parent is None: o.parent = root
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ v.co for o in new if o.type == 'MESH' for v in o.data.vertices]
    span = max(max(p[i] for p in pts) - min(p[i] for p in pts) for i in range(3))
    k = s.get('size', 1.35) / span
    root.scale = (k,) * 3
    root.rotation_euler[2] = math.radians(s['turn'])
    cx, cy = (sum((min(p[i] for p in pts), max(p[i] for p in pts))) / 2 * k for i in (0, 1))
    c, sn = math.cos(root.rotation_euler[2]), math.sin(root.rotation_euler[2])
    root.location = (s['at'][0] - (cx * c - cy * sn), -s['at'][1] - (cx * sn + cy * c), -min(p[2] for p in pts) * k)

    # Stand-in cube: casts the shadow and shows up in reflections, hidden from camera
    bpy.ops.mesh.primitive_cube_add(size=.98, location=(0, 0, CUBE_Y), rotation=(0, 0, math.radians(-24)))
    cube = bpy.context.object; cube.visible_camera = False
    m, _ = principled('proxy', Base_Color=(.25, .2, .16, 1), Roughness=.4); cube.data.materials.append(m)
    return sc, cube


def camera(sc):
    from mathutils import Vector
    d = bpy.data.cameras.new('cam'); o = bpy.data.objects.new('cam', d)
    bpy.context.collection.objects.link(o); sc.camera = o
    o.location = b(CAM['pos'])
    v = Vector(b(CAM['look'])) - Vector(o.location)
    o.rotation_euler = v.to_track_quat('-Z', 'Y').to_euler()
    d.sensor_fit = 'VERTICAL'; d.angle = math.radians(CAM['vfov'])
    d.dof.use_dof = True; d.dof.focus_distance = v.length - .1; d.dof.aperture_fstop = .3
    return o, d


def main():
    sid, cache, out = sys.argv[1:4]
    scale = float(sys.argv[4]) if len(sys.argv) > 4 else 1
    os.makedirs(out, exist_ok=True)
    sc, cube = build(sid, cache)
    cam, data = camera(sc)
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 96 if scale >= 1 else 24
    sc.cycles.use_denoising = True
    sc.cycles.sample_clamp_indirect = 6
    h = int(1800 * scale)
    sc.render.resolution_y, sc.render.resolution_x = h, int(h * CAM['aspect'])
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.image_settings.file_format = 'PNG'
    sc.render.filepath = f'{out}/{sid}-plate.png'
    bpy.ops.render.render(write_still=True)

    # Lighting probe from the middle of the cube
    cube.hide_render = True
    data.type = 'PANO'; data.panorama_type = 'EQUIRECTANGULAR'; data.dof.use_dof = False
    cam.location = (0, 0, CUBE_Y); cam.rotation_euler = (math.pi / 2, 0, 0)
    for o in bpy.data.objects:
        if o.type == 'LIGHT': o.visible_camera = True
    sc.render.resolution_x, sc.render.resolution_y = 512, 256
    sc.cycles.samples = 64
    sc.render.image_settings.file_format = 'HDR' if 'HDR' in sc.render.image_settings.bl_rna.properties['file_format'].enum_items else 'OPEN_EXR'
    sc.render.filepath = f'{cache}/{sid}-probe'
    bpy.ops.render.render(write_still=True)
    path = next(f'{cache}/{f}' for f in os.listdir(cache) if f.startswith(f'{sid}-probe'))
    im = bpy.data.images.load(path)
    p = np.array(im.pixels[:], np.float32).reshape(256, 512, 4)[::-1, :, :3]
    print('probe', sid, 'mean', p.mean(), 'max', p.max())
    enc = np.sqrt(np.clip(p, 0, 16) / 16)
    Image.fromarray((enc * 255 + .5).astype(np.uint8)).save(f'{out}/{sid}-env.png')


main()
