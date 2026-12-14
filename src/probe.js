import * as THREE from 'three';

// A reflection probe: a cube camera at an object's centre that photographs the room around it
// (the object itself hidden), blurred into an environment map for the object's own material.
// Metal otherwise reflects scene.environment, the blurred sky, which tints it blue indoors.
//   probe.update(renderer, scene) re-photographs the room (lights and textures as they are now).
// `cap`: the brightest the photograph gets (linear, before `intensity`), so a boost that lifts a
// dark room's walls doesn't blow out its few bright things (a sunlit doorway) into a white wash.
// Brighter colours are scaled down whole, keeping their hue.
// `cover`: meshes the probe can't see through as the player does (portals: it would see this
// world's sky behind them, not the world they lead to), drawn flat in `coverColour` instead ([r, g, b], linear: above 1 for a sunlit view).
export function reflectionProbe(object, { size = 128, near = 0.05, far = 60, intensity = 1, cap = Infinity, hide = [], cover = [], coverColour = [1, 1, 1] } = {}) {
  const box = new THREE.Box3().setFromObject(object);
  const centre = box.getCenter(new THREE.Vector3());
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

  let pmrem = null;
  let envTarget = null;
  const materials = [];
  object.traverse((o) => {
    if (!o.isMesh || !(o.material.metalness > 0)) return;
    // Its own copy, so other meshes sharing the material keep the sky
    // (clone() leaves out a shader patch, e.g. the shade zones': carried over by hand).
    const { onBeforeCompile, customProgramCacheKey } = o.material;
    o.material = Object.assign(o.material.clone(), { onBeforeCompile, customProgramCacheKey, envMapIntensity: intensity });
    materials.push(o.material);
  });

  const update = (renderer, scene) => {
    pmrem ??= new THREE.PMREMGenerator(renderer);
    const shown = [object, ...hide].map((o) => [o, o.visible]);
    for (const [o] of shown) o.visible = false;
    const covered = cover.map((o) => [o, o.visible, o.material]);
    for (const [o] of covered) Object.assign(o, { visible: true, material: coverMaterial });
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
  const probe = { update, materials, centre, cap, coverMaterial };
  return probe;
}
