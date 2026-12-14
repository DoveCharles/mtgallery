import * as THREE from 'three';

// A reflection probe: a cube camera at an object's centre that photographs the room around it
// (the object itself hidden), blurred into an environment map for the object's own material.
// Metal otherwise reflects scene.environment, the blurred sky, which tints it blue indoors.
//   probe.update(renderer, scene) re-photographs the room (lights and textures as they are now).
// `cap`: the brightest the photograph gets (linear, before `intensity`), so a boost that lifts a
// dark room's walls doesn't blow out its few bright things (a sunlit doorway) into a white wash.
// Brighter colours are scaled down whole, keeping their hue.
// `room`: the room's walls as a box (THREE.Box3) or `scene` to measure it (rays out from the centre),
// so each reflection is looked up where it would really meet the walls (box projection), not just by
// its direction: otherwise every face sees the room as if from the centre (a light straight overhead
// turns up low on a side face, which can't see it).
// `cover`: meshes the probe can't see through as the player does (portals: it would see this
// world's sky behind them, not the world they lead to), drawn flat in `coverColour` instead ([r, g, b], linear: above 1 for a sunlit view).
// `through`: { portals, setWorld, world } to see the real view through the doorways instead (portals
// at least `minArea` m² wide, see portals.js): the world beyond each one is photographed too, at each
// update (`size` px a face: it's only a small part of the probe's photo), from the probe's centre
// carried through it, and the doorway's
// screen shows that photo, looked up in the direction from the centre, as if it were an opening.
// `world` is the probe's own, restored after. Other portals stay flat `coverColour`.
export function reflectionProbe(object, { size = 128, near = 0.05, far = 60, intensity = 1, cap = Infinity, hide = [], cover = [], coverColour = [1, 1, 1], room = null, through = null } = {}) {
  const box = new THREE.Box3().setFromObject(object);
  const centre = box.getCenter(new THREE.Vector3());
  const walls = room?.isBox3 ? room : room && measureRoom(room, centre, [object, ...hide, ...cover]);
  const cubeTarget = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubeCamera = new THREE.CubeCamera(near, far, cubeTarget);
  cubeCamera.position.copy(centre);
  cubeCamera.updateMatrixWorld();

  // The cap: the photograph drawn onto the inside of a box, clamped, and photographed again.
  const cappedTarget = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
  const capCamera = new THREE.CubeCamera(0.1, 10, cappedTarget);
  const capMaterial = new THREE.ShaderMaterial({
    uniforms: { room: { value: cubeTarget.texture }, cap: { value: cap } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform samplerCube room;
      uniform float cap;
      varying vec3 vDir;
      void main() {
        vec3 c = textureCube(room, vDir).rgb;
        float peak = max(c.r, max(c.g, c.b));
        gl_FragColor = vec4(c * min(1.0, cap / max(peak, 1e-6)), 1.0);
      }`,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  const capScene = new THREE.Scene();
  capScene.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), capMaterial));

  const coverMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  coverMaterial.color.setRGB(...coverColour);

  const doors = through ? doorViews(through, centre, near, far) : [];

  let pmrem = null;
  let envTarget = null;
  const materials = [];
  object.traverse((o) => {
    if (!o.isMesh || !(o.material.metalness > 0)) return;
    // Its own copy, so other meshes sharing the material keep the sky
    // (clone() leaves out a shader patch, e.g. the shade zones': carried over by hand).
    const { onBeforeCompile, customProgramCacheKey } = o.material;
    o.material = Object.assign(o.material.clone(), { onBeforeCompile, customProgramCacheKey, envMapIntensity: intensity });
    if (walls) boxProject(o.material, walls, centre);
    materials.push(o.material);
  });

  const update = (renderer, scene) => {
    pmrem ??= new THREE.PMREMGenerator(renderer);
    for (const d of doors) d.update(renderer, scene, cover, coverMaterial);
    const shown = [object, ...hide].map((o) => [o, o.visible]);
    for (const [o] of shown) o.visible = false;
    const covered = cover.map((o) => [o, o.visible, o.material]);
    for (const [o] of covered) Object.assign(o, { visible: true, material: doors.find((d) => d.showing(o))?.material ?? coverMaterial });
    const planes = renderer.clippingPlanes;
    renderer.clippingPlanes = [];
    renderer.shadowMap.needsUpdate = true;
    cubeCamera.update(renderer, scene);
    renderer.clippingPlanes = planes;
    for (const [o, v] of shown) o.visible = v;
    for (const [o, v, m] of covered) Object.assign(o, { visible: v, material: m });
    let photo = cubeTarget;
    if (Number.isFinite(probe.cap)) {
      capMaterial.uniforms.cap.value = probe.cap;
      capCamera.update(renderer, capScene);
      photo = cappedTarget;
    }
    envTarget = pmrem.fromCubemap(photo.texture, envTarget);
    for (const m of materials) {
      if (m.envMap === envTarget.texture) continue;
      m.envMap = envTarget.texture;
      m.needsUpdate = true;
    }
  };
  const probe = { update, materials, centre, cap, coverMaterial, walls };
  return probe;
}

// The view through each of `portals` in `world` that's linked and big enough (see reflectionProbe's
// `through`): a cube photo of the far side, from `centre` carried through the portal, its near side
// clipped away as the portal's own view does (portals.js), and a material for the portal's screen
// that shows it in the direction from `centre`.
function doorViews({ portals, setWorld, world, size = 256, minArea = 1 }, centre, near, far) {
  return portals
    .filter((p) => p.world === world && p.width * p.height >= minArea)
    .map((portal) => {
      const target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
      const camera = new THREE.CubeCamera(near, far, target);
      const turn = new THREE.Matrix3();
      const material = new THREE.ShaderMaterial({
        uniforms: { beyond: { value: target.texture }, turn: { value: turn }, centre: { value: centre } },
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          uniform samplerCube beyond;
          uniform mat3 turn;
          uniform vec3 centre;
          varying vec3 vWorld;
          void main() {
            gl_FragColor = vec4(textureCube(beyond, turn * normalize(vWorld - centre)).rgb, 1.0);
          }`,
        side: THREE.DoubleSide,
      });
      let live = false;
      const update = (renderer, scene, screens, flat) => {
        const exit = portal.linked;
        live = !!exit;
        if (!live) return;
        turn.setFromMatrix4(portal.toLinked);
        camera.position.copy(centre).applyMatrix4(portal.toLinked);
        camera.updateMatrixWorld();
        // Other portals flat, as in the probe's own photo; the exit is on the clipping plane.
        const covered = screens.map((o) => [o, o.visible, o.material]);
        for (const [o] of covered) Object.assign(o, { visible: o !== exit.screen, material: flat });
        const planes = renderer.clippingPlanes;
        renderer.clippingPlanes = [exit.plane];
        setWorld(exit.world);
        camera.update(renderer, scene);
        setWorld(world);
        renderer.clippingPlanes = planes;
        for (const [o, v, m] of covered) Object.assign(o, { visible: v, material: m });
      };
      return { update, material, showing: (screen) => live && screen === portal.screen };
    });
}

// A flat screen (a quad, e.g. the video wall) reflected live in `material`, per pixel: its
// reflected ray is traced to the screen's plane and, where it lands on the screen, the screen's
// texture (as it is this frame) takes the place of the probe's photo, which only catches it
// every so often. Exact from wherever you look (the probe's photo is from the object's centre).
export function reflectScreen(material, screen, texture) {
  screen.updateMatrixWorld(true);
  const pos = screen.geometry.attributes.position;
  const uv = screen.geometry.attributes.uv;
  const p = [0, 1, 2].map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(screen.matrixWorld));
  const t = [0, 1, 2].map((i) => new THREE.Vector2().fromBufferAttribute(uv, i));
  const e1 = p[1].clone().sub(p[0]);
  const e2 = p[2].clone().sub(p[0]);
  const normal = e1.clone().cross(e2).normalize();
  // Dual basis: a = (x - p0)·d1, b = (x - p0)·d2 for x = p0 + a e1 + b e2 on the plane.
  const g = [e1.dot(e1), e1.dot(e2), e2.dot(e2)];
  const det = g[0] * g[2] - g[1] * g[1];
  const d1 = e1.clone().multiplyScalar(g[2]).addScaledVector(e2, -g[1]).divideScalar(det);
  const d2 = e2.clone().multiplyScalar(g[0]).addScaledVector(e1, -g[1]).divideScalar(det);
  const uvMin = new THREE.Vector2(Infinity, Infinity);
  const uvMax = new THREE.Vector2(-Infinity, -Infinity);
  for (let i = 0; i < uv.count; i++) {
    const v = new THREE.Vector2().fromBufferAttribute(uv, i);
    uvMin.min(v);
    uvMax.max(v);
  }
  texture.matrixAutoUpdate = true;
  const uniforms = {
    screenMap: { value: texture },
    screenUvMatrix: { value: texture.matrix },
    screenOrigin: { value: p[0] },
    screenNormal: { value: normal },
    screenD1: { value: d1 },
    screenD2: { value: d2 },
    screenUv0: { value: t[0] },
    screenUvA: { value: t[1].clone().sub(t[0]) },
    screenUvB: { value: t[2].clone().sub(t[0]) },
    screenUvMin: { value: uvMin },
    screenUvMax: { value: uvMax },
  };
  const { onBeforeCompile, customProgramCacheKey } = material;
  material.onBeforeCompile = function (shader, renderer) {
    onBeforeCompile?.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vScreenWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvScreenWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vScreenWorld;
        uniform sampler2D screenMap;
        uniform mat3 screenUvMatrix;
        uniform vec3 screenOrigin, screenNormal, screenD1, screenD2;
        uniform vec2 screenUv0, screenUvA, screenUvB, screenUvMin, screenUvMax;`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
        #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
        {
          vec3 ray = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
          float facing = dot(ray, screenNormal);
          float t = dot(screenOrigin - vScreenWorld, screenNormal) / (abs(facing) > 1e-5 ? facing : 1e-5);
          vec3 rel = vScreenWorld + ray * t - screenOrigin;
          vec2 suv = screenUv0 + dot(rel, screenD1) * screenUvA + dot(rel, screenD2) * screenUvB;
          vec2 edge = step(screenUvMin, suv) * step(suv, screenUvMax);
          if (t > 0.0 && edge.x * edge.y > 0.0) {
            vec3 shown = texture2D(screenMap, (screenUvMatrix * vec3(suv, 1.0)).xy).rgb;
            radiance = shown * envMapIntensity;
          }
        }
        #endif`,
      );
  };
  material.customProgramCacheKey = () => `${customProgramCacheKey?.call(material) ?? ''}|screen`;
  material.needsUpdate = true;
  return uniforms;
}

// The room's extent from `centre`: along each axis, the nearest surface 25 parallel rays meet
// (their median, so a doorway in a wall doesn't push the wall out to the end of the corridor).
function measureRoom(scene, centre, skip) {
  const ignore = new Set();
  for (const o of skip) o.traverse((c) => ignore.add(c));
  const ray = new THREE.Raycaster();
  const far = (axis, sign) => {
    const dir = new THREE.Vector3().setComponent(axis, sign);
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const hits = [];
    for (const a of [-2, -1, 0, 1, 2]) for (const b of [-2, -1, 0, 1, 2]) {
      const from = centre.clone().setComponent(u, centre.getComponent(u) + a * 1.2).setComponent(v, centre.getComponent(v) + b * 1.2);
      ray.set(from, dir);
      const hit = ray.intersectObject(scene, true).find((h) => !ignore.has(h.object) && h.object.visible && h.object.isMesh);
      hits.push(hit ? hit.distance : 50);
    }
    hits.sort((x, y) => x - y);
    return centre.getComponent(axis) + sign * hits[12];
  };
  return new THREE.Box3(new THREE.Vector3(far(0, -1), far(1, -1), far(2, -1)), new THREE.Vector3(far(0, 1), far(1, 1), far(2, 1)));
}

// Box projection: the reflected ray traced from the surface to the room's walls, and the probe's
// photo looked up in the direction of that point from where it was taken.
export function boxProject(material, walls, centre) {
  const uniforms = { probeMin: { value: walls.min }, probeMax: { value: walls.max }, probeCentre: { value: centre } };
  const { onBeforeCompile, customProgramCacheKey } = material;
  material.onBeforeCompile = function (shader, renderer) {
    onBeforeCompile?.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vProbeWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvProbeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    const lookup = 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );';
    const chunk = THREE.ShaderChunk.envmap_physical_pars_fragment;
    if (!chunk.includes(lookup)) return;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vProbeWorld;
        uniform vec3 probeMin, probeMax, probeCentre;
        vec3 boxProjected(vec3 dir) {
          vec3 toMax = (probeMax - vProbeWorld) / dir;
          vec3 toMin = (probeMin - vProbeWorld) / dir;
          vec3 out3 = max(toMax, toMin);
          float t = min(min(out3.x, out3.y), out3.z);
          return vProbeWorld + dir * t - probeCentre;
        }`)
      .replace('#include <envmap_physical_pars_fragment>', chunk.replace(lookup, `${lookup}\nreflectVec = boxProjected(reflectVec);`));
  };
  material.customProgramCacheKey = () => `${customProgramCacheKey?.call(material) ?? ''}|box`;
}
