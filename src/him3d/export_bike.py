"""Exports assets/him/bike.glb: the game's own Tso 450 with the rider seated on it (same seat, grip and peg
points as Garage.cs / RiderRig.cs in the game).
Run: blender -b ~/projects/himalaya-ride/art/rider.blend --python src/him3d/export_bike.py -- [preview_dir]"""
import bpy, math, sys, pathlib
from mathutils import Matrix, Vector
ART = pathlib.Path.home() / 'projects/himalaya-ride/art'
OUT = pathlib.Path(__file__).resolve().parents[2] / 'assets/him/bike.glb'
PREV = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1 else None
scene = bpy.context.scene

with bpy.data.libraries.load(str(ART / 'bike.blend')) as (src, dst):
    dst.objects = [n for n in src.objects if n in ('BikeBody', 'FrontEnd', 'FrontWheel', 'RearWheel')]
bike = [o for o in dst.objects if o]
for o in bike: scene.collection.objects.link(o)

rig = bpy.data.objects['RiderRig']
# game anchors (Unity x, y up, z forward) -> Blender (x, -z, y)
SEAT = Vector((0, 0.29, 1.005)); GRIP = Vector((0.365, -0.305, 1.135)); PEG = Vector((0.215, 0.10, 0.415))
pel = rig.data.bones['pelvis'].head_local
rig.location = SEAT - Vector(pel) + Vector((0, -0.02, 0.0))
bpy.context.view_layer.update()

def lean(name, deg):
    pb = rig.pose.bones[name]; M = rig.matrix_world @ pb.matrix; head = M.translation.copy()
    pb.matrix = rig.matrix_world.inverted() @ (Matrix.Translation(head) @ Matrix.Rotation(math.radians(deg), 4, 'X') @ Matrix.Translation(-head) @ M)
    bpy.context.view_layer.update()
for n, a in (('pelvis', 8), ('spine_01', 6), ('spine_02', 6), ('spine_03', 6), ('neck_01', -10), ('head', -12)): lean(n, a)

def target(name, loc):
    e = bpy.data.objects.new(name, None); e.location = loc; scene.collection.objects.link(e); return e
for side, sx in (('l', 1), ('r', -1)):
    hand = target('hand_' + side, Vector((GRIP.x * sx, GRIP.y + 0.075, GRIP.z + 0.035)))
    ankle = target('ankle_' + side, Vector((PEG.x * sx, PEG.y + 0.05, PEG.z + 0.085)))
    knee = target('knee_' + side, Vector((0.30 * sx, -0.75, 0.95)))
    elbow = target('elbow_' + side, Vector((0.75 * sx, 0.35, 0.95)))
    for bone, tgt, pole, ang in (('lowerarm_' + side, hand, elbow, None), ('calf_' + side, ankle, knee, None)):
        c = rig.pose.bones[bone].constraints.new('IK'); c.target = tgt; c.chain_count = 2
bpy.context.view_layer.update()
# feet flat on the pegs, toes forward (-Y) and slightly down
for side in ('l', 'r'):
    pb = rig.pose.bones['foot_' + side]; M = rig.matrix_world @ pb.matrix
    y = Vector((0, -1, -0.12)).normalized()                     # bone points heel -> toe
    x = Vector((1, 0, 0)); z = x.cross(y).normalized(); x = y.cross(z).normalized()
    R = Matrix((x, y, z)).transposed().to_4x4(); R.translation = M.translation
    pb.matrix = rig.matrix_world.inverted() @ R
    bpy.context.view_layer.update()

# ---- bake the posed rider into one light mesh
dg = bpy.context.evaluated_depsgraph_get(); parts = []
for name in ('Body', 'Helmet', 'Eyes', 'Brows'):
    o = bpy.data.objects.get(name)
    if not o: continue
    ev = o.evaluated_get(dg); me = bpy.data.meshes.new_from_object(ev)
    n = bpy.data.objects.new('Rider_' + name, me); n.matrix_world = ev.matrix_world.copy(); scene.collection.objects.link(n); parts.append(n)
bpy.ops.object.select_all(action='DESELECT')
for p in parts: p.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join(); rider = bpy.context.view_layer.objects.active; rider.name = 'Rider'
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
m = rider.modifiers.new('dec', 'DECIMATE'); m.ratio = 0.34; bpy.ops.object.modifier_apply(modifier='dec')
for o in list(bpy.data.objects):
    if o not in bike and o is not rider: bpy.data.objects.remove(o, do_unlink=True)
print('RIDER tris', sum(len(p.vertices) - 2 for p in rider.data.polygons), 'dims', [round(v, 2) for v in rider.dimensions])

if PREV:
    scene.render.engine = 'BLENDER_WORKBENCH'; scene.render.resolution_x, scene.render.resolution_y = 900, 760
    scene.display.shading.light = 'STUDIO'; scene.display.shading.color_type = 'MATERIAL'
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam); scene.camera = cam; cam.data.lens = 60
    for tag, pos in (('side', (4.6, -0.1, 1.0)), ('front34', (2.6, -3.6, 1.6)), ('rear34', (-2.4, 3.6, 1.9))):
        cam.location = pos
        cam.rotation_euler = (Vector((0, -0.05, 0.85)) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = f'{PREV}/pose_{tag}.png'; bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)

bpy.ops.object.select_all(action='DESELECT')
for o in bike + [rider]: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(OUT), export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                          export_animations=False, export_skins=False, export_cameras=False, export_lights=False)
print('WROTE', OUT, OUT.stat().st_size)
