"""Exports the rooms behind the 5555 doors from blender/Room5555.blend.

Run from the web/ folder:  npm run level:5555
(or: blender -b blender/Room5555.blend --python tools/build_room5555.py)

Room5555.blend holds one room in two versions: everything outside the "Left" and "Right"
collections is in both, and each collection only goes into its own door's room. Writes
public/levels/room5555-left.glb and room5555-right.glb (see ROOMS in src/main.js).

The faces with the "PortalFace" material are where the door's portal goes: they are cut
out of their mesh into a portal plane named "Entrance". The room was modelled at 0.8x the
starting area's scale (that opening is 2 x 3.16, the doors 2.5 x 3.955), so it is
exported scaled up by SCALE. glTF has no Glass BSDF, so glass materials are exported as
clear, mostly transparent surfaces instead. The .blend itself is left untouched.

The Left room is a cinema: the "CardMovie" screen shows every sentence once, and the
"Curtains" in front of it open as you walk in (see src/movie.js, which makes them in code,
pleated, down to the floor; no stage). It used to be the sentence cards instead, with CARDS
on: the "Card" mesh is the template for them, and the game lays one card per line of
public/sentences.txt over the faces of the Room mesh's "Floor" vertex group, copied out
here into a `cardarea` mesh (see src/cards.js). With CARDS off the template is dropped.

The wax frames' "Cover" vertex group (the covers over the scans) is exported in a material
of its own, COVER_MATERIAL, so the game can fade the covers (see GALLERY in src/main.js).

The wax frames' rows are each one frame repeated by an Array modifier: exported FRAMES
long (the .blend has 6, the Unity project's rows 5), moved along to stay centred.

Objects in UNIFORM are exported with every face in one material (the Ceiling had a
leftover face in another).

The Left room's foyer has a higher ceiling than the Right room's (so the lightbulb lying on
its floor fits): "CeilingFoyer" in the Left collection, exported as "Ceiling" (see RENAME).
"""
import bpy
import bmesh
import numpy as np
import os
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLEND = os.path.join(ROOT, "blender", "Room5555.blend")
SCALE = 1.25
# The room with the wax paintings and the mirror cube: where it runs front to back, and how
# far its side walls stand from the cube (drawn at 11.7), all in .blend units (metres / SCALE).
CUBE_ROOM_X = (-19.44, -9.87)
CUBE_ROOM_HALF_WIDTH = 5.92
VARIANTS = {"Left": "room5555-left", "Right": "room5555-right"}
PORTAL_MATERIAL = "PortalFace"
GLASS_ALPHA = 0.15
CARDS = False  # the sentence cards in the Left room (it's the cinema now, see above)
CARD_FLOOR_GROUP = "Floor"  # vertex group on the Room mesh: the faces the cards are spread over
UNIFORM = {"Ceiling": "Material.003"}  # objects exported all in one material (the walls')
RENAME = {"CeilingFoyer": "Ceiling"}  # objects named in the .blend for one variant only
# The Dierama (Right room): a box whose doors (DieramaDoors) each have a slit through them,
# with a portal over each slit's outside to one configuration of the bedroom (see
# tools/build_bedroom.py and EXTRA_WORLDS in src/main.js). By the side of the box (its +x
# or -x, in its own axes) the slit is on.
SLIT_DOORS = "DieramaDoors"
SLITS = {+1: "SlitClosed", -1: "SlitOpen"}
SLIT_DEPTH = 0.07  # how far into the slit the portal sits (the door is 0.207 thick)
# How far the Dierama floats off the floor (before SCALE), its doors, slits and pictures with it.
DIERAMA_LIFT = 0.192  # 24 cm after scaling
# How far it's moved out from the back wall (before SCALE), so that it stands as far from that
# wall as from the one you come in by, straight out from their corner. (Its light hangs off the
# rail over it, which has to line up: see TRACK in src/main.js.)
DIERAMA_OUT = 0.9224  # 1.153 m after scaling: 7.07 m from both
# Textures missing from the .blend's paths, from blender/textures.
TEXTURES = {
    "test 3 1.tiff": "wax_scan.jpg",  # downsized from Wax Scans/test 3 1.tiff
    "gettyimages-92216986-2048x2048 (2).jpg.001": "gettyimages-92216986.jpg",
}
COVER_GROUP = "Cover"
COVER_MATERIAL = "WaxCover"
WAX_ROWS = ["WaxFrame", "WaxFrame.001"]
FRAMES = 5
# glTF can't do the wax frames' procedural walnut: a flat colour like it instead.
FLAT = {"Material.011": (0.07, 0.045, 0.03, 1)}


def cut_portal():
    """Moves the PortalFace faces out of their mesh into a portal plane."""
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        slots = [i for i, m in enumerate(o.data.materials) if m and m.name == PORTAL_MATERIAL]
        if not slots:
            continue
        bm = bmesh.new()
        bm.from_mesh(o.data)
        faces = [f for f in bm.faces if f.material_index in slots]
        if not faces:
            bm.free()
            continue

        # The plane: a copy of just those faces.
        plane = bmesh.new()
        verts = {}
        for f in faces:
            for v in f.verts:
                if v not in verts:
                    verts[v] = plane.verts.new(v.co)
            plane.faces.new([verts[v] for v in f.verts])
        me = bpy.data.meshes.new("Entrance")
        plane.to_mesh(me)
        plane.free()
        portal = bpy.data.objects.new("Portal_Entrance", me)
        portal.matrix_world = o.matrix_world
        portal["portal"] = "Entrance"
        for c in o.users_collection:
            c.objects.link(portal)

        bmesh.ops.delete(bm, geom=faces, context="FACES_ONLY")
        bm.to_mesh(o.data)
        bm.free()
        return portal
    raise SystemExit(f"No faces with the {PORTAL_MATERIAL} material")


def slit_portals():
    """A portal partway into each slit through the Dierama's doors (so the slit's depth
    shows around it, as a doorway's would): the faces
    lining a slit run along the box's x axis, so they're the door's faces whose normals
    are square to it; each connected group of them on one side is a hole through the door,
    and the slit is the smallest one (the rest are the doors' edges)."""
    doors = bpy.data.objects.get(SLIT_DOORS)
    if not doors:
        return
    doors["nocollide"] = 1  # the slits are walked through
    box = doors.parent or doors
    to_box = box.matrix_world.inverted() @ doors.matrix_world
    bm = bmesh.new()
    bm.from_mesh(doors.data)
    bm.transform(to_box)
    bm.normal_update()
    lining = {f for f in bm.faces if abs(f.normal.x) < 0.1}
    groups = []
    while lining:
        group, todo = set(), [lining.pop()]
        while todo:
            f = todo.pop()
            group.add(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g in lining:
                        lining.discard(g)
                        todo.append(g)
        groups.append([v.co for f in group for v in f.verts])
    for side, name in SLITS.items():
        holes = [g for g in groups if sum(v.x for v in g) * side > 0]
        if not holes:
            raise SystemExit(f"No slit on the {'+' if side > 0 else '-'}x side of {SLIT_DOORS}")
        size = lambda g: (max(v.y for v in g) - min(v.y for v in g)) * (max(v.z for v in g) - min(v.z for v in g))
        slit = min(holes, key=size)
        x = side * (max(abs(v.x) for v in slit) - SLIT_DEPTH)
        y0, y1 = min(v.y for v in slit), max(v.y for v in slit)
        z0, z1 = min(v.z for v in slit), max(v.z for v in slit)
        me = bpy.data.meshes.new(name)
        me.from_pydata([Vector((x, y0, z0)), Vector((x, y1, z0)), Vector((x, y1, z1)), Vector((x, y0, z1))], [], [(0, 1, 2, 3)])
        if me.polygons[0].normal.x * side < 0:  # facing out of the box
            me.polygons[0].flip()
        me.update()
        portal = bpy.data.objects.new("Portal_" + name, me)
        portal.matrix_world = box.matrix_world
        portal["portal"] = name
        for c in doors.users_collection:
            c.objects.link(portal)
        print(f"{name}: {y1 - y0:.3f} x {z1 - z0:.3f}, centre {(z0 + z1) / 2:.3f} up, {max(abs(v.x) for v in slit) - abs(x):.3f} deep, at", tuple(round(c, 3) for c in box.matrix_world @ Vector((x, (y0 + y1) / 2, (z0 + z1) / 2))))
    bm.free()


def fix_materials():
    """Relinks the TEXTURES and flattens the FLAT materials. Image textures feeding
    anything but a Principled BSDF directly (colour tweaks) are wired straight in, and
    those still missing are dropped."""
    for name, file in TEXTURES.items():
        image = bpy.data.images.get(name)
        if image:
            image.filepath = os.path.join(ROOT, "blender", "textures", file)
            image.reload()
    for m in bpy.data.materials:
        if not (m.use_nodes and m.node_tree):
            continue
        tree = m.node_tree
        bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        if m.name in FLAT:
            for link in list(bsdf.inputs["Base Color"].links):
                tree.links.remove(link)
            bsdf.inputs["Base Color"].default_value = FLAT[m.name]
            continue
        for n in [n for n in tree.nodes if n.type == "TEX_IMAGE"]:
            if not n.image or not os.path.exists(bpy.path.abspath(n.image.filepath)):
                tree.nodes.remove(n)
                continue
            for link in list(n.outputs["Color"].links):
                to = link.to_node
                if to.type in ("HUE_SAT", "BRIGHTCONTRAST") and to.outputs["Color"].links:
                    target = to.outputs["Color"].links[0].to_socket
                    if target.node is bsdf:
                        tree.links.new(n.outputs["Color"], target)


def convert_glass():
    """Glass BSDF -> a Principled BSDF the exporter understands: thin, clear, see-through."""
    for m in bpy.data.materials:
        nodes = m.node_tree.nodes if m.use_nodes and m.node_tree else []
        glass = next((n for n in nodes if n.type == "BSDF_GLASS"), None)
        out = next((n for n in nodes if n.type == "OUTPUT_MATERIAL"), None)
        if not glass or not out:
            continue
        bsdf = nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = glass.inputs["Color"].default_value
        bsdf.inputs["Roughness"].default_value = 0.05
        bsdf.inputs["Alpha"].default_value = GLASS_ALPHA
        m.node_tree.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        m.blend_method = "BLEND"


def tag_cards(keep):
    """Card template and the floor area they're scattered over (both walk-through)."""
    card = bpy.data.objects.get("Card")
    if not card:
        return
    if not CARDS:
        bpy.data.objects.remove(card)
        return
    card["nocollide"] = 1
    room = bpy.data.objects["Room"]
    group = room.vertex_groups.get(CARD_FLOOR_GROUP)
    if not group:
        raise SystemExit(f'Room has no "{CARD_FLOOR_GROUP}" vertex group for the cards')
    src = room.data
    inside = {v.index for v in src.vertices if any(g.group == group.index and g.weight > 0 for g in v.groups)}
    faces = [p for p in src.polygons if all(i in inside for i in p.vertices)]
    if not faces:
        raise SystemExit(f'No faces lie wholly in the "{CARD_FLOOR_GROUP}" vertex group')
    used = sorted({i for p in faces for i in p.vertices})
    remap = {old: new for new, old in enumerate(used)}
    me = bpy.data.meshes.new("CardArea")
    me.from_pydata([room.matrix_world @ src.vertices[i].co for i in used], [], [[remap[i] for i in p.vertices] for p in faces])
    area = bpy.data.objects.new("CardArea", me)
    area["cardarea"] = 1
    area["nocollide"] = 1
    bpy.data.collections[keep].objects.link(area)


def tag_cinema():
    """The curtains change size as you walk in, so they're walked through. And there's no
    stage (left out: the floor runs flat under it, and the curtains hang to the floor). Its
    walls are dark (cinema_walls())."""
    stage = bpy.data.objects.get("Stage")
    if stage:
        bpy.data.objects.remove(stage)
    curtains = bpy.data.objects.get("Curtains")
    if curtains:
        curtains["nocollide"] = 1
    cinema_walls()


# The cinema's walls and ceiling are a cinema's: near-black, matt (they were the corridor's
# pale paint). The cinema is Room.001 from the screen's wall back to BACK_X (Blender units:
# its back wall, the corridor's on the far side of it).
CINEMA = {"back_x": -25.1, "color": (0.016, 0.015, 0.017, 1), "roughness": 0.95}


def cinema_walls():
    room = bpy.data.objects.get("Room.001")
    if not room:
        return
    M = room.matrix_world
    paint = room.material_slots.find("Material.003")
    if paint < 0:
        return
    mat = bpy.data.materials.get("CinemaWall") or bpy.data.materials.new("CinemaWall")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = CINEMA["color"]
    bsdf.inputs["Roughness"].default_value = CINEMA["roughness"]
    bsdf.inputs["Metallic"].default_value = 0
    room.data.materials.append(mat)
    index = len(room.data.materials) - 1
    for p in room.data.polygons:
        if p.material_index == paint and (M @ p.center).x < CINEMA["back_x"]:
            p.material_index = index


# Each room's way in (the corridor from the room to the door's portal: the cinema's foyer,
# the diorama's and cube's rooms) has a floor of its own in the .blend: it's the room's (metal,
# see src/floor.js) right up to the door, ending in a SOLE plate there (along x, Blender units: `depth` deep, `height` tall, its top
# chamfered `chamfer` in at the front; `gap` clear of the portal).
SOLE = {"depth": 0.16, "height": 0.014, "chamfer": 0.025, "gap": 0.002,
        "color": (0.2623, 0.2747, 0.2918, 1), "metallic": 0.85, "roughness": 0.38}  # the floor's METAL (src/floor.js), linear


ROOM_MESH = {"Left": "Room.001", "Right": "Room"}  # the mesh with each variant's corridor


def corridor_floor(keep):
    room = bpy.data.objects.get(ROOM_MESH[keep])
    portal = bpy.data.objects.get("Portal_Entrance")
    if not room or "Floor" not in room.material_slots:
        return
    floor = room.material_slots.find("Floor")
    M = room.matrix_world
    me = room.data
    uv = me.uv_layers.active.data
    door = None
    if portal:
        pb = [portal.matrix_world @ v.co for v in portal.data.vertices]
        door = (min(v.x for v in pb), min(v.y for v in pb), max(v.y for v in pb), min(v.z for v in pb))
    for p in me.polygons:
        n = (M.to_3x3() @ p.normal).normalized()
        c = M @ p.center
        if p.material_index == floor or n.z < 0.9 or abs(c.z) > 0.01:
            continue
        # Only the bit in front of the door (the foyer's own floor is Floor already).
        if not door or not (door[0] - 3 < c.x < door[0] and door[1] - 0.01 <= c.y <= door[2] + 0.01):
            continue
        p.material_index = floor
        for li in p.loop_indices:
            w = M @ me.vertices[me.loops[li].vertex_index].co
            uv[li].uv = (w.x, w.y)  # the Floor's UVs are world x, y (see src/floor.js)
    if door:
        sole_plate(keep, *door)


def sole_plate(keep, x, y0, y1, z):
    d, h, k, g = SOLE["depth"], SOLE["height"], SOLE["chamfer"], SOLE["gap"]
    back = x - g
    front = back - d
    # Its profile across the doorway: flat on the floor, chamfered down at the front.
    profile = [(front, z), (front + k, z + h), (back, z + h), (back, z)]
    verts = [(px, y, pz) for y in (y0, y1) for px, pz in profile]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7)] + [(i, i + 1, i + 5, i + 4) for i in range(3)] + [(3, 0, 4, 7)]
    me = bpy.data.meshes.new("SolePlate")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    for f in me.polygons:
        f.use_smooth = False
    mat = bpy.data.materials.new("SolePlate")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = SOLE["color"]
    bsdf.inputs["Metallic"].default_value = SOLE["metallic"]
    bsdf.inputs["Roughness"].default_value = SOLE["roughness"]
    me.materials.append(mat)
    o = bpy.data.objects.new("SolePlate", me)
    o["nocollide"] = 1
    bpy.data.collections[keep].objects.link(o)


def split_covers():
    """The COVER_GROUP faces of each mesh into a copy of their material, COVER_MATERIAL."""
    for o in bpy.data.objects:
        group = o.vertex_groups.get(COVER_GROUP) if o.type == "MESH" else None
        if not group:
            continue
        me = o.data
        inside = {v.index for v in me.vertices if any(g.group == group.index and g.weight > 0 for g in v.groups)}
        faces = [p for p in me.polygons if all(i in inside for i in p.vertices)]
        if not faces:
            continue
        index = next((i for i, m in enumerate(me.materials) if m and m.name == COVER_MATERIAL), None)
        if index is None:  # (meshes shared between objects only need it once)
            cover = bpy.data.materials.get(COVER_MATERIAL)
            if not cover:
                cover = me.materials[faces[0].material_index].copy()
                cover.name = COVER_MATERIAL
            me.materials.append(cover)
            index = len(me.materials) - 1
        for p in faces:
            p.material_index = index


def wax_rows():
    """Each WAX_ROWS row FRAMES frames long, centred where it was."""
    for name in WAX_ROWS:
        o = bpy.data.objects.get(name)
        array = o and next((m for m in o.modifiers if m.type == "ARRAY"), None)
        if not array:
            raise SystemExit(f"{name} has no Array modifier")
        xs = [v.co.x for v in o.data.vertices]
        step = array.relative_offset_displace[0] * (max(xs) - min(xs))  # local x, frame to frame
        shift = (array.count - FRAMES) * step / 2
        o.location += o.matrix_world.to_3x3() @ Vector((shift, 0, 0))
        array.count = FRAMES


def narrow_cube_room():
    """The cube room's side walls (and its wax paintings) brought in to CUBE_ROOM_HALF_WIDTH
    either side of the cube. The passages at its far end, and the room beyond, stay put."""
    x0, x1 = CUBE_ROOM_X
    bpy.context.view_layer.update()
    room = bpy.data.objects["Room"]
    sides = [(room.matrix_world @ v.co) for v in room.data.vertices]
    ys = [w.y for w in sides if x0 - 0.1 < w.x < x1 + 0.1]
    middle = (min(ys) + max(ys)) / 2
    inward = (max(ys) - min(ys)) / 2 - CUBE_ROOM_HALF_WIDTH
    outer = CUBE_ROOM_HALF_WIDTH + 0.5
    for o in (room, bpy.data.objects["Ceiling"]):
        bm = bmesh.new()
        bm.from_mesh(o.data)
        inverse = o.matrix_world.inverted()
        old = {v: v.co.copy() for v in bm.verts}
        for v in bm.verts:
            w = o.matrix_world @ v.co
            if x0 - 0.1 < w.x < x1 + 0.1 and abs(w.y - middle) > outer:
                w.y -= inward * (1 if w.y > middle else -1)
                v.co = inverse @ w
        moved = {v for v in bm.verts if (v.co - old[v]).length > 1e-6}
        if len(moved) < 4:
            raise SystemExit(f"{o.name}: only {len(moved)} corners of the cube room found")
        # The faces' textures keep their size: each face's UVs carried on to its new corners.
        for uv in bm.loops.layers.uv.values():
            for f in bm.faces:
                if not any(v in moved for v in f.verts):
                    continue
                flat = [(*old[l.vert], 1) for l in f.loops]
                fit = np.linalg.lstsq(np.array(flat), np.array([l[uv].uv for l in f.loops]), rcond=None)[0]
                for l in f.loops:
                    l[uv].uv = np.array((*l.vert.co, 1)) @ fit
        bm.to_mesh(o.data)
        bm.free()
    for name in WAX_ROWS:
        o = bpy.data.objects[name]
        o.location.y -= inward * (1 if o.matrix_world.translation.y > middle else -1)
    bpy.context.view_layer.update()


def uniform_materials():
    """Every face of each UNIFORM object in its one material (leftover slots ignored)."""
    for name, material in UNIFORM.items():
        o = bpy.data.objects.get(name)
        if not o:
            continue
        index = next((i for i, s in enumerate(o.material_slots) if s.material and s.material.name == material), None)
        if index is None:
            raise SystemExit(f'{name} has no "{material}" material slot')
        for p in o.data.polygons:
            p.material_index = index


def build(keep):
    bpy.ops.wm.open_mainfile(filepath=BLEND)
    # Whatever's switched off in the .blend while editing (an excluded collection's objects
    # aren't evaluated, so they'd export at the origin).
    def include(layer):
        layer.exclude = False
        for child in layer.children:
            include(child)
    include(bpy.context.view_layer.layer_collection)
    bpy.context.view_layer.update()
    for name in VARIANTS:
        if name != keep:
            for o in list(bpy.data.collections[name].all_objects):
                bpy.data.objects.remove(o)
    for old, new in RENAME.items():
        if old in bpy.data.objects:
            bpy.data.objects[old].name = new
    cut_portal()
    if "Dierama" in bpy.data.objects:
        bpy.data.objects["Dierama"].location.z += DIERAMA_LIFT
        bpy.data.objects["Dierama"].location.y -= DIERAMA_OUT
        bpy.context.view_layer.update()
    slit_portals()
    fix_materials()
    split_covers()
    convert_glass()
    uniform_materials()
    if keep == "Right":
        wax_rows()
        narrow_cube_room()
    tag_cards(keep)
    tag_cinema()
    corridor_floor(keep)

    # Everything under one scaled root (scaling the objects themselves would change
    # their bevel/solidify modifiers).
    root = bpy.data.objects.new("Room5555", None)
    bpy.context.scene.collection.objects.link(root)
    for o in bpy.data.objects:
        if o is not root and o.parent is None:
            o.parent = root
    root.scale = (SCALE,) * 3

    glb = os.path.join(ROOT, "public", "levels", VARIANTS[keep] + ".glb")
    bpy.ops.export_scene.gltf(
        filepath=glb,
        export_format="GLB",
        export_extras=True,
        export_lights=True,
        export_apply=True,
        export_yup=True,
        export_import_convert_lighting_mode="COMPAT",
        # No material uses the vertex colours (and the wax frames are dense).
        export_vertex_color="NONE",
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=False,
    )
    print("Exported", glb)


for variant in VARIANTS:
    build(variant)
