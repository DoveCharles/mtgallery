import * as THREE from 'three';

const PHYSICS_STEPS = 5;
const WALKABLE = 0.7; // a surface this upright (its normal's y) or more is ground, not wall: up to ~45°
const NO_KEYS = new Set();

const _segment = new THREE.Line3();
const _box = new THREE.Box3();
const _triPoint = new THREE.Vector3();
const _capsulePoint = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _move = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _rot = new THREE.Matrix3();
const _prevEye = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _ray = new THREE.Ray(undefined, new THREE.Vector3(0, 1, 0));
const CEILING_GAP = 0.3; // how close the eye may come to a ceiling when raised above 3 m
const JOY_RADIUS = 50; // px the knob can travel from the base's centre

// How high you see from, standing (m above the floor): 8 ft.
export const EYE_HEIGHT = 2.4384;

// First-person walker: pointer-lock mouse look (or the arrow keys), WASD, capsule-vs-level collision.
export class Player {
  radius = 0.3;
  height = 1.95;
  eyeHeight = EYE_HEIGHT;
  eyeTarget = this.eyeHeight; // scroll sets this; eyeHeight eases toward it
  eyePull = null; // {height, amount 0..1}: draws the eye from eyeTarget toward height (the wax paintings)
  minEye = 0.5;
  maxEye = 3;
  walkSpeed = 3.3;
  runSpeed = 6.75;
  gravity = -20;
  lookSpeed = 0.002;
  keyLookSpeed = 2; // rad/s, arrow keys

  position = new THREE.Vector3(); // feet
  velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  onGround = false;
  enabled = true; // false while a cutscene owns the camera
  // While a cutscene walks the player (the cinema): a world-space direction (length up to 1,
  // of walkSpeed) used in place of the keys, and whether the joystick stays up (so
  // wantsToMove() can still hear it) though control is taken.
  steer = null;
  held = false;
  blockers = []; // Box3s that move (doors), checked on top of the static collider
  funnels = []; // narrow openings the player is steered into (see addFunnel)

  constructor(camera, dom, collider) {
    this.camera = camera;
    this.dom = dom;
    this.collider = collider;
    this.keys = new Set();

    addEventListener('keydown', (e) => this.keys.add(e.code));
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', (e) => {
      if (!this.enabled || document.pointerLockElement !== dom) return;
      this.yaw -= e.movementX * this.lookSpeed;
      this.pitch -= e.movementY * this.lookSpeed;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.5, 1.5);
    });
    // Scroll down raises the camera, scroll up lowers it. (Disabled for now.)
    // addEventListener('wheel', (e) => {
    //   if (!this.enabled) return;
    //   this.eyeTarget = THREE.MathUtils.clamp(this.eyeTarget + e.deltaY * 0.002, this.minEye, this.maxEye);
    // }, { passive: true });

    this.stick = { x: 0, y: 0 }; // on-screen joystick, -1..1 (y up = forward)
    if (matchMedia('(pointer: coarse)').matches) this.initTouch();
  }

  // Phones: a joystick bottom-left for walking, and dragging anywhere else to look.
  initTouch() {
    const base = (this.joystick = document.createElement('div'));
    base.id = 'joystick';
    const knob = document.createElement('div');
    base.append(knob);
    document.body.append(base);

    // iOS Safari ignores the viewport's user-scalable=no and can still pinch-zoom the page.
    for (const type of ['gesturestart', 'gesturechange']) addEventListener(type, (e) => e.preventDefault());

    let stickId = null;
    let origin = null;
    const moveStick = (e) => {
      let dx = e.clientX - origin.x;
      let dy = e.clientY - origin.y;
      const d = Math.hypot(dx, dy);
      if (d > JOY_RADIUS) {
        dx *= JOY_RADIUS / d;
        dy *= JOY_RADIUS / d;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.stick.x = dx / JOY_RADIUS;
      this.stick.y = -dy / JOY_RADIUS;
    };
    const releaseStick = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      knob.style.transform = '';
      this.stick.x = this.stick.y = 0;
    };
    base.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      stickId = e.pointerId;
      base.setPointerCapture(e.pointerId);
      const r = base.getBoundingClientRect();
      origin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      moveStick(e);
    });
    base.addEventListener('pointermove', (e) => e.pointerId === stickId && moveStick(e));
    base.addEventListener('pointerup', releaseStick);
    base.addEventListener('pointercancel', releaseStick);

    // One finger looks around; two fingers dragged up/down raise/lower the camera (the scroll wheel on desktop).
    const touches = new Map(); // pointerId -> last {x, y}, fingers that went down on the canvas
    this.dom.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || touches.size >= 2) return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    addEventListener('pointermove', (e) => {
      const last = touches.get(e.pointerId);
      if (!last) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      last.x = e.clientX;
      last.y = e.clientY;
      if (!this.enabled) return;
      if (touches.size === 1) {
        this.yaw -= dx * this.lookSpeed * 2;
        this.pitch -= dy * this.lookSpeed * 2;
        this.pitch = THREE.MathUtils.clamp(this.pitch, -1.5, 1.5);
      }
      // Two-finger drag to raise/lower the camera: disabled for now, along with the scroll wheel.
      // else {
      //   // Both fingers report their moves, so this totals 0.004 per pixel the pair travels. Dragging up raises the camera.
      //   this.eyeTarget = THREE.MathUtils.clamp(this.eyeTarget - dy * 0.002, this.minEye, this.maxEye);
      // }
    });
    const releaseTouch = (e) => touches.delete(e.pointerId);
    addEventListener('pointerup', releaseTouch);
    addEventListener('pointercancel', releaseTouch);
  }

  // Start at an object's position, looking along its local -Z (Blender local +Y).
  spawnAt(obj) {
    obj.getWorldPosition(this.position);
    obj.getWorldDirection(_dir);
    this.yaw = Math.atan2(_dir.x, _dir.z);
    this.pitch = 0;
    this.velocity.set(0, 0, 0);
    this.spawnPoint = obj;
  }

  getEye(target) {
    return target.copy(this.position).setY(this.position.y + this.eyeHeight);
  }

  // Above 3 m (only reachable where maxEye allows it) the eye stays under the ceiling,
  // so it can't rise through a lower corridor or doorway. Scrolling up is capped there too.
  ceilingEye(target) {
    if (target <= 3) return target;
    _ray.origin.copy(this.position).setY(this.position.y + this.height);
    const hit = this.collider.raycastFirst(_ray, THREE.DoubleSide);
    const top = hit ? Math.max(3, hit.point.y - this.position.y - CEILING_GAP) : Infinity;
    this.eyeTarget = Math.min(this.eyeTarget, top);
    return top;
  }

  // Movement input held (WASD or the joystick), whether or not the player has control.
  wantsToMove() {
    const k = this.keys;
    return k.has('KeyW') || k.has('KeyA') || k.has('KeyS') || k.has('KeyD') || Math.hypot(this.stick.x, this.stick.y) > 0.3;
  }

  update(dt) {
    const k = this.enabled ? this.keys : NO_KEYS;
    if (this.joystick) this.joystick.hidden = !this.enabled && !this.held;
    const stick = this.enabled ? this.stick : { x: 0, y: 0 };
    const forward = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0) + stick.y;
    const strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + stick.x;
    const turn = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0);
    const tilt = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
    this.yaw += turn * this.keyLookSpeed * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + tilt * this.keyLookSpeed * 0.75 * dt, -1.5, 1.5);
    const speed = k.has('ShiftLeft') || k.has('ShiftRight') ? this.runSpeed : this.walkSpeed;

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    _move.set(-sin * forward + cos * strafe, 0, -cos * forward - sin * strafe);
    if (this.steer) _move.set(this.steer.x, 0, this.steer.z);
    if (_move.lengthSq() > 1) _move.normalize();
    _move.multiplyScalar(this.steer ? this.walkSpeed : speed);

    const pull = this.eyePull;
    const target = pull ? THREE.MathUtils.lerp(this.eyeTarget, THREE.MathUtils.clamp(pull.height, this.minEye, this.maxEye), pull.amount) : this.eyeTarget;
    this.eyeHeight += (Math.min(target, this.ceilingEye(target)) - this.eyeHeight) * (1 - Math.exp(-12 * dt));

    this.getEye(_prevEye);
    const step = dt / PHYSICS_STEPS;
    for (let i = 0; i < PHYSICS_STEPS; i++) this.step(step, _move);
    for (const f of this.funnels) this.funnel(f, _prevEye);

    if (this.position.y < -50 && this.spawnPoint) this.spawnAt(this.spawnPoint);
  }

  step(dt, move) {
    // On the ground, also pressed down as fast as it walks (held to slopes up to 45° walking
    // down them, rather than stepping off into the air each step).
    if (this.onGround) this.velocity.y = dt * this.gravity - Math.hypot(move.x, move.z);
    else this.velocity.y += dt * this.gravity;

    this.position.addScaledVector(this.velocity, dt);
    this.position.addScaledVector(move, dt);

    // Push the capsule out of any triangles it overlaps.
    const r = this.radius;
    _segment.start.copy(this.position).setY(this.position.y + r);
    _segment.end.copy(this.position).setY(this.position.y + this.height - r);
    _box.makeEmpty().expandByPoint(_segment.start).expandByPoint(_segment.end);
    _box.min.addScalar(-r);
    _box.max.addScalar(r);

    this.collider.shapecast({
      intersectsBounds: (box) => box.intersectsBox(_box),
      intersectsTriangle: (tri) => {
        const distance = tri.closestPointToSegment(_segment, _triPoint, _capsulePoint);
        if (distance < r) {
          const depth = r - distance;
          const direction = _capsulePoint.sub(_triPoint).normalize();
          _segment.start.addScaledVector(direction, depth);
          _segment.end.addScaledVector(direction, depth);
        }
      },
    });

    for (const b of this.blockers) this.pushOutOfBox(b, _segment, r);

    _delta.copy(_segment.start).setY(_segment.start.y - r).sub(this.position);
    const offset = Math.max(0, _delta.length() - 1e-5);
    _delta.normalize();
    // Pushed up out of walkable ground (however hard it landed: on a slope, sliding off a
    // landing would carry on downhill like ice).
    this.onGround = offset > 0 && _delta.y > WALKABLE;
    // Out of walkable ground straight up (out along a slope's normal would slide it downhill).
    if (_delta.y > WALKABLE) this.position.y += offset / _delta.y;
    else this.position.addScaledVector(_delta, offset);

    if (!this.onGround) {
      if (offset > 0) this.velocity.addScaledVector(_delta, -_delta.dot(this.velocity));
    } else {
      this.velocity.set(0, 0, 0);
    }
  }

  // A narrow opening (a slit portal) in a face, centred on `frame` (+z out of the face, y up):
  // walking at it from within `reach` in front and `face` to either side, the eye's offset
  // from the opening (sideways, and in height) shrinks in step with the distance left, so
  // it's gone on arrival: an invisible funnel. The face is a wall `stand` off the opening,
  // but for the opening itself, and once past that line the eye is held within the opening
  // (a channel) until it's through or back out.
  addFunnel(frame, width, height, { face, reach = 1.5, stand = 0.15 }) {
    frame.updateMatrixWorld();
    this.funnels.push({
      frame,
      toLocal: frame.matrixWorld.clone().invert(),
      toWorld: frame.matrixWorld.clone(),
      halfWidth: width / 2 - 0.06, // how far off centre the eye may go through
      halfHeight: height / 2 - 0.1,
      face,
      reach,
      stand,
    });
  }

  funnel(f, prevEye) {
    const a = _a.copy(prevEye).applyMatrix4(f.toLocal);
    const b = this.getEye(_b).applyMatrix4(f.toLocal);
    if (Math.abs(a.x) > f.face || Math.abs(a.y) > 2 || a.z < 0) return;
    const outside = a.z >= f.stand - 1e-3;
    const left = a.z - f.stand;
    const progress = a.z - b.z;
    let lift = 0;
    if (outside && left > 0 && left <= f.reach && progress > 0) {
      // Shift each offset beyond the opening by its share of the distance covered, but at
      // most twice that (a funnel's slope), so nothing jumps.
      const ease = (offset, half) => {
        const over = Math.abs(offset) - half;
        if (over <= 0) return 0;
        return -Math.sign(offset) * Math.min(over * Math.min(1, progress / left), progress * 2);
      };
      b.x += ease(b.x, f.halfWidth);
    }
    // Keep the eye inside a narrowing vertical opening as it approaches.
    // This counters the return to normal eye height, even from a stop at the face.
    if (outside && left <= f.reach && progress >= -1e-5) {
      const limit = f.halfHeight + Math.max(0, b.z - f.stand) * 0.75;
      lift = THREE.MathUtils.clamp(b.y, -limit, limit) - b.y;
    }
    if (b.z < f.stand) {
      const lined = Math.abs(b.x) <= f.halfWidth + 0.01 && Math.abs(b.y + lift) <= f.halfHeight + 0.01;
      if (outside && !lined) b.z = f.stand; // the face
      else if (!outside) {
        // In the channel: kept within the opening.
        b.x = THREE.MathUtils.clamp(b.x, -f.halfWidth, f.halfWidth);
        lift = THREE.MathUtils.clamp(b.y + lift, -f.halfHeight, f.halfHeight) - b.y;
      }
    }
    this.eyeHeight += lift;
    b.applyMatrix4(f.toWorld);
    this.position.x = b.x;
    this.position.z = b.z;
  }

  // Sideways push out of an upright box (a door), if the capsule overlaps it.
  pushOutOfBox(b, seg, r) {
    if (seg.end.y + r < b.min.y || seg.start.y - r > b.max.y) return;
    const x = seg.start.x;
    const z = seg.start.z;
    const cx = THREE.MathUtils.clamp(x, b.min.x, b.max.x);
    const cz = THREE.MathUtils.clamp(z, b.min.z, b.max.z);
    let dx = x - cx;
    let dz = z - cz;
    const d = Math.hypot(dx, dz);
    if (d >= r) return;
    if (d > 1e-6) {
      dx = (dx / d) * (r - d);
      dz = (dz / d) * (r - d);
    } else {
      // Centre inside the box: leave by the nearest side.
      const out = [b.min.x - r - x, b.max.x + r - x, b.min.z - r - z, b.max.z + r - z];
      const i = out.reduce((best, v, j) => (Math.abs(v) < Math.abs(out[best]) ? j : best), 0);
      dx = i < 2 ? out[i] : 0;
      dz = i < 2 ? 0 : out[i];
    }
    seg.start.x += dx;
    seg.end.x += dx;
    seg.start.z += dz;
    seg.end.z += dz;
  }

  // Move the player through a portal. The matrix is rigid and only rotates about Y.
  applyTransform(matrix) {
    this.position.applyMatrix4(matrix);
    _dir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).transformDirection(matrix);
    this.yaw = Math.atan2(-_dir.x, -_dir.z);
    this.velocity.applyMatrix3(_rot.setFromMatrix4(matrix));
  }

  updateCamera() {
    this.getEye(this.camera.position);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.updateMatrixWorld();
  }
}
