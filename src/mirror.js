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

const FLIP = new THREE.Matrix4().makeScale(-1, 1, 1);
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
  #include <common>
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    vec2 uv = gl_FragCoord.xy / resolution;
    uv.x = 1.0 - uv.x;
    gl_FragColor = vec4(texture2D(map, uv).rgb * tint, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    if (useAo) gl_FragColor.rgb *= texture2D(aoMap, uv).r;
  }
`;

const _v = new THREE.Vector4();
const _m = new THREE.Matrix4();
const _viewProj = new THREE.Matrix4();
const _scissor = new THREE.Vector4();

export class Mirror {
  // On the wall of `root`'s mesh `wall` that a ray `from` a point (root-local m) going `toward`
  // meets: `size` m square and `depth` thick, its middle at that point. `tint`: what the
  // silvering gives back (linear rgb). `edge`: the material of its sides. `box` (world): the room
  // it's in, the only place it's seen from; `world`: that room's lighting (see PortalSystem).
  // `occlude(camera, scissor, key)` returns the AO of what a camera sees (see ao.js), if wanted.
  constructor(renderer, scene, root, wall, { from, toward, size, depth, tint }, { edge, box, world, occlude = () => null }) {
    Object.assign(this, { renderer, scene, box, world, occlude, size });
    root.updateMatrixWorld(true);
    const origin = root.localToWorld(new THREE.Vector3(...from));
    const hit = new THREE.Raycaster(origin, new THREE.Vector3(...toward).normalize()).intersectObject(wall, true)[0];
    if (!hit) throw new Error('mirror: no wall there');
    this.normal = new THREE.Vector3(...toward).normalize().negate();

    this.frame = new THREE.Group(); // its +z out of the wall
    this.frame.name = 'Mirror';
    this.frame.position.copy(hit.point);
    this.frame.lookAt(hit.point.clone().add(this.normal));
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(size, size, depth), edge);
    sheet.position.z = depth / 2;
    sheet.receiveShadow = true;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.uniforms = {
      map: { value: this.target.texture },
      aoMap: { value: null },
      useAo: { value: false },
      resolution: { value: new THREE.Vector2(1, 1) },
      tint: { value: new THREE.Vector3(...tint) },
    };
    this.face = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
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
    this.corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => this.face.localToWorld(new THREE.Vector3((a * size) / 2, (b * size) / 2, 0)));
    this.camera = new THREE.PerspectiveCamera();
    this.setSize();
  }

  setSize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target.setSize(size.x, size.y);
    this.uniforms.resolution.value.copy(size);
  }

  // The pixel rectangle it covers for `camera`, flipped as its picture is, or null if out of view.
  scissorFor(camera) {
    const { width, height } = this.target;
    _viewProj.multiplyMatrices(camera.projectionMatrix, _m.copy(camera.matrixWorld).invert());
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    let behind = 0;
    for (const c of this.corners) {
      _v.set(c.x, c.y, c.z, 1).applyMatrix4(_viewProj);
      if (_v.w <= 0) {
        behind++;
        continue;
      }
      [x0, x1] = [Math.min(x0, _v.x / _v.w), Math.max(x1, _v.x / _v.w)];
      [y0, y1] = [Math.min(y0, _v.y / _v.w), Math.max(y1, _v.y / _v.w)];
    }
    if (behind === 4) return null;
    if (behind) [x0, x1, y0, y1] = [-1, 1, -1, 1]; // partly beside the camera: be conservative
    if (x1 < -1 || x0 > 1 || y1 < -1 || y0 > 1) return null;
    const px = (n, size) => ((n + 1) / 2) * size;
    const left = Math.max(0, Math.floor(px(-x1, width)) - PAD);
    const right = Math.min(width, Math.ceil(px(-x0, width)) + PAD);
    const bottom = Math.max(0, Math.floor(px(y0, height)) - PAD);
    const top = Math.min(height, Math.ceil(px(y1, height)) + PAD);
    return _scissor.set(left, bottom, right - left, top - bottom);
  }

  // Photographs the reflection `camera` sees, before that camera's own view is drawn. Seen
  // straight on (not in a portal's view, `nested`), with the portals live in it. `camera` must
  // have its world matrix up to date. True if it's in view.
  capture(camera, portals, { nested = false } = {}) {
    if (this.plane.distanceToPoint(camera.position) <= 0) return false;
    const seen = this.scissorFor(camera);
    if (!seen) return false;
    const scissor = seen.clone();

    const cam = this.camera;
    cam.fov = camera.fov;
    cam.near = camera.near;
    cam.far = camera.far;
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    _m.multiplyMatrices(this.reflection, camera.matrixWorld).multiply(FLIP);
    _m.decompose(cam.position, cam.quaternion, cam.scale);
    cam.updateMatrixWorld();

    const { renderer, scene, target } = this;
    const planes = renderer.clippingPlanes;
    const before = portals.portals.map(({ screen, uniforms: u }) => [screen.visible, u.enabled.value, u.useAo.value, u.map.value, u.aoMap.value]);
    const live = nested ? [] : portals.drawSeen(scene, cam, (p) => this.box.containsPoint(p.frame.position));
    portals.setWorld(this.world);
    portals.showOnly(live);

    this.frame.visible = false;
    renderer.clippingPlanes = [this.plane];
    target.scissor.copy(scissor);
    target.scissorTest = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, cam);
    const ao = this.occlude(cam, scissor, this);
    this.uniforms.aoMap.value = ao;
    this.uniforms.useAo.value = !!ao;
    this.frame.visible = true;

    renderer.setRenderTarget(null);
    renderer.clippingPlanes = planes;
    portals.portals.forEach(({ screen, uniforms: u }, i) => {
      [screen.visible, u.enabled.value, u.useAo.value, u.map.value, u.aoMap.value] = before[i];
    });
    return true;
  }
}
