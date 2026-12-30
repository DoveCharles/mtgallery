import * as THREE from 'three';
import { SCREEN_STENCIL } from './ao.js';

// A mirror on a wall, drawn the way the portals are (see portals.js): the room as seen by a
// camera reflected in the mirror's plane, with everything behind the mirror clipped away, goes
// into a texture that the mirror's face samples in screen space. The reflected camera is also
// flipped left to right (a reflection turns the scene's triangles inside out: this turns them
// back), so the face reads the picture flipped.
// It shows through portals too: what's seen through a slit in the mirror is that portal's view
// from the reflected camera, and a view out of a slit has its own reflection (one level deep:
// in that, the slits are flat black).
// Two mirrors that meet in a corner (see joinMirrors) show each other, each with the reflection
// of a reflection in it. At a right angle that's all there is: a third is never seen.

const FLIP = new THREE.Matrix4().makeScale(-1, 1, 1);
// What's seen through glass in the mirror is drawn at this scale (three draws the whole room
// again for it, all over the screen): in the mirror, and in one mirror's picture in the other.
const THROUGH_GLASS = { direct: 0.5, inOther: 0.25 };
const PAD = 4; // px round the mirror's rectangle on screen that are drawn too

const vertexShader = /* glsl */ `
  #include <common>
  #include <clipping_planes_pars_vertex>
  void main() {
    #include <begin_vertex>
    #include <project_vertex>
    #include <clipping_planes_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D map;
  uniform sampler2D aoMap;
  uniform bool useAo;
  uniform vec2 resolution;
  uniform vec3 tint;
  uniform float cover;
  #include <common>
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    vec2 uv = gl_FragCoord.xy / resolution;
    uv.x = 1.0 - uv.x;
    vec4 seen = texture2D(map, uv);
    gl_FragColor = vec4(seen.rgb * tint, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // (But not over the other mirror in the picture: that has its own already.)
    if (useAo) gl_FragColor.rgb *= mix(1.0, texture2D(aoMap, uv).r, clamp(seen.a, 0.0, 1.0));
    gl_FragColor.a = cover; // 0 in the other mirror's picture, to mark it there
  }
`;

const _v = new THREE.Vector4();
const _m = new THREE.Matrix4();
const _viewProj = new THREE.Matrix4();
const _plane = new THREE.Plane();
const _p = new THREE.Vector4();
let drawingSlits = false; // drawing the views out of the slits a mirror shows

// Tilts the camera's near plane onto `plane` (world), to leave out what's behind the glass
// (Lengyel's oblique near plane, as three's Reflector does). Clipping planes would do too, but
// they put a discard in every material, and then the GPU shades the hidden surfaces as well.
function clipAt(camera, plane) {
  _plane.copy(plane).applyMatrix4(camera.matrixWorldInverse);
  const { normal: n, constant } = _plane;
  const e = camera.projectionMatrix.elements;
  const q = _v.set((Math.sign(n.x) + e[8]) / e[0], (Math.sign(n.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
  _p.set(n.x, n.y, n.z, constant);
  _p.multiplyScalar(2 / _p.dot(q));
  [e[2], e[6], e[10], e[14]] = [_p.x, _p.y, _p.z + 1, _p.w];
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

export class Mirror {
  // On the wall of `root`'s mesh `wall` that a ray `from` a point (root-local m) going `toward`
  // meets: `width` x `height` m and `depth` thick, its middle at that point. `tint`: what the
  // silvering gives back (linear rgb). `edge`: the material of its sides. `box` (world): the room
  // it's in, the only place it's seen from; `world`: that room's lighting (see PortalSystem).
  // `occlude(camera, scissor, key)` returns the AO of what a camera sees (see ao.js), if wanted.
  constructor(renderer, scene, root, wall, { from, toward, width, height, depth, tint }, { edge, box, world, occlude = () => null }) {
    Object.assign(this, { renderer, scene, box, world, occlude });
    root.updateMatrixWorld(true);
    const origin = root.localToWorld(new THREE.Vector3(...from));
    const hit = new THREE.Raycaster(origin, new THREE.Vector3(...toward).normalize()).intersectObject(wall, true)[0];
    if (!hit) throw new Error('mirror: no wall there');
    this.normal = new THREE.Vector3(...toward).normalize().negate();

    this.frame = new THREE.Group(); // its +z out of the wall
    this.frame.name = 'Mirror';
    this.frame.position.copy(hit.point);
    this.frame.lookAt(hit.point.clone().add(this.normal));
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), edge);
    sheet.position.z = depth / 2;
    sheet.receiveShadow = true;
    // Its pictures: what's seen in it directly, and what's seen of it in the other mirror.
    const view = () => ({ target: new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }), camera: new THREE.PerspectiveCamera(), ao: null });
    this.direct = view();
    this.inOther = null; // (made by joinMirrors)
    this.other = null;
    this.makeView = view;
    this.uniforms = {
      map: { value: this.direct.target.texture },
      cover: { value: 1 },
      aoMap: { value: null },
      useAo: { value: false },
      resolution: { value: new THREE.Vector2(1, 1) },
      tint: { value: new THREE.Vector3(...tint) },
    };
    this.face = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.ShaderMaterial({
        name: 'MirrorFace', uniforms: this.uniforms, vertexShader, fragmentShader, clipping: true,
        // Marks its pixels so the main view's AO leaves them alone (see ao.js).
        stencilWrite: true, stencilRef: SCREEN_STENCIL, stencilZPass: THREE.ReplaceStencilOp,
      }),
    );
    this.face.position.z = depth + 0.001;
    this.frame.add(sheet, this.face);
    scene.add(this.frame);
    this.frame.updateMatrixWorld(true);

    const on = this.face.getWorldPosition(new THREE.Vector3());
    this.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.normal, on);
    const { x, y, z } = this.normal;
    const d = this.plane.constant;
    this.reflection = new THREE.Matrix4().set(
      1 - 2 * x * x, -2 * x * y, -2 * x * z, -2 * d * x,
      -2 * x * y, 1 - 2 * y * y, -2 * y * z, -2 * d * y,
      -2 * x * z, -2 * y * z, 1 - 2 * z * z, -2 * d * z,
      0, 0, 0, 1,
    );
    this.corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => this.face.localToWorld(new THREE.Vector3((a * width) / 2, (b * height) / 2, 0)));
    this.setSize();
  }

  setSize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    for (const v of [this.direct, this.inOther]) v?.target.setSize(size.x, size.y);
    this.uniforms.resolution.value.copy(size);
  }

  // Puts one of its pictures on its face.
  show(view) {
    const u = this.uniforms;
    u.map.value = view.target.texture;
    u.aoMap.value = view.ao;
    u.useAo.value = !!view.ao;
    u.cover.value = view === this.inOther ? 0 : 1;
  }

  // The pixel rectangle it covers for `camera`, flipped as its picture is, or null if out of view.
  scissorFor(camera) {
    const { width, height } = this.direct.target;
    _viewProj.multiplyMatrices(camera.projectionMatrix, _m.copy(camera.matrixWorld).invert());
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    const add = (v) => {
      [x0, x1] = [Math.min(x0, v.x / v.w), Math.max(x1, v.x / v.w)];
      [y0, y1] = [Math.min(y0, v.y / v.w), Math.max(y1, v.y / v.w)];
    };
    // Its outline, cut off where it passes beside the camera.
    const near = camera.near / 2;
    const points = this.corners.map((c) => new THREE.Vector4(c.x, c.y, c.z, 1).applyMatrix4(_viewProj));
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      if (a.w >= near) add(a);
      if (a.w >= near !== b.w >= near) add(_v.lerpVectors(a, b, (near - a.w) / (b.w - a.w)));
    });
    if (!(x1 >= -1 && x0 <= 1 && y1 >= -1 && y0 <= 1)) return null;
    const px = (n, size) => ((n + 1) / 2) * size;
    const left = Math.max(0, Math.floor(px(-x1, width)) - PAD);
    const right = Math.min(width, Math.ceil(px(-x0, width)) + PAD);
    const bottom = Math.max(0, Math.floor(px(y0, height)) - PAD);
    const top = Math.min(height, Math.ceil(px(y1, height)) + PAD);
    return new THREE.Vector4(left, bottom, right - left, top - bottom);
  }

  // Photographs the reflection `camera` sees, before that camera's own view is drawn. Seen
  // straight on (not in a portal's view, `nested`), with the portals live in it. `camera` must
  // have its world matrix up to date. `within`: for the other mirror's reflected camera, the
  // pixel rectangle of its picture that's drawn. True if it's in view.
  capture(camera, portals, { nested = false, within = null } = {}) {
    // (Not for a view that's itself in a reflection: its pictures are in use.)
    if (drawingSlits || this.plane.distanceToPoint(camera.position) <= 0) return false;
    const scissor = this.scissorFor(camera);
    if (!scissor) return false;
    const view = within ? this.inOther : this.direct;
    const { target, camera: cam } = view;
    if (within) {
      // Only what shows in the other's picture (this one's is the other way round).
      const left = Math.max(scissor.x, target.width - within.x - within.z - PAD);
      const right = Math.min(scissor.x + scissor.z, target.width - within.x + PAD);
      const bottom = Math.max(scissor.y, within.y);
      const top = Math.min(scissor.y + scissor.w, within.y + within.w);
      if (right <= left || top <= bottom) return false;
      scissor.set(left, bottom, right - left, top - bottom);
    }

    cam.fov = camera.fov;
    cam.near = camera.near;
    cam.far = camera.far;
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    _m.multiplyMatrices(this.reflection, camera.matrixWorld).multiply(FLIP);
    _m.decompose(cam.position, cam.quaternion, cam.scale);
    cam.updateMatrixWorld();

    // The other mirror, as it's seen in this one.
    const { renderer, scene, other } = this;
    if (other && !within) other.capture(cam, portals, { nested, within: scissor });

    const planes = renderer.clippingPlanes;
    const before = portals.portals.map(({ screen, uniforms: u }) => [screen.visible, u.enabled.value, u.useAo.value, u.map.value, u.aoMap.value]);
    drawingSlits = true;
    const live = nested ? [] : portals.drawSeen(scene, cam, (p) => this.box.containsPoint(p.frame.position));
    drawingSlits = false;
    portals.setWorld(this.world);
    portals.showOnly(live);

    const hidden = within ? [this, other] : [this];
    for (const m of hidden) m.frame.visible = false;
    target.scissor.copy(scissor);
    target.scissorTest = true;
    renderer.setRenderTarget(target);
    renderer.clippingPlanes = [];
    clipAt(cam, this.plane);
    const glass = renderer.transmissionResolutionScale;
    renderer.transmissionResolutionScale = within ? THROUGH_GLASS.inOther : THROUGH_GLASS.direct;
    renderer.render(scene, cam);
    renderer.transmissionResolutionScale = glass;
    // (The AO works depths out from the plain projection, and its materials are cheap.)
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    renderer.clippingPlanes = [this.plane];
    view.ao = this.occlude(cam, scissor, view);
    for (const m of hidden) m.frame.visible = true;
    this.show(view);
    if (!within) other?.show(other.direct); // back from its picture in this one

    renderer.setRenderTarget(null);
    renderer.clippingPlanes = planes;
    portals.portals.forEach(({ screen, uniforms: u }, i) => {
      [screen.visible, u.enabled.value, u.useAo.value, u.map.value, u.aoMap.value] = before[i];
    });
    return true;
  }
}

// Has two mirrors at a right angle show each other.
export function joinMirrors(a, b) {
  for (const [m, other] of [[a, b], [b, a]]) {
    m.other = other;
    m.inOther = m.makeView();
    m.setSize();
  }
}
