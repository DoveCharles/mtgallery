import * as THREE from 'three';

// A reflection probe: a cube camera at an object's centre that photographs the room around it
// (the object itself hidden), blurred into an environment map for the object's own material.
// Metal otherwise reflects scene.environment, the blurred sky, which tints it blue indoors.
//   probe.update(renderer, scene) re-photographs the room (lights and textures as they are now).
export function reflectionProbe(object, { size = 128, near = 0.05, far = 60, intensity = 1, hide = [] } = {}) {
  const box = new THREE.Box3().setFromObject(object);
  const centre = box.getCenter(new THREE.Vector3());
  const cubeTarget = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubeCamera = new THREE.CubeCamera(near, far, cubeTarget);
  cubeCamera.position.copy(centre);
  cubeCamera.updateMatrixWorld();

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
    const planes = renderer.clippingPlanes;
    renderer.clippingPlanes = [];
    renderer.shadowMap.needsUpdate = true;
    cubeCamera.update(renderer, scene);
    renderer.clippingPlanes = planes;
    for (const [o, v] of shown) o.visible = v;
    envTarget = pmrem.fromCubemap(cubeTarget.texture, envTarget);
    for (const m of materials) {
      if (m.envMap === envTarget.texture) continue;
      m.envMap = envTarget.texture;
      m.needsUpdate = true;
    }
  };
  return { update, materials, centre };
}
