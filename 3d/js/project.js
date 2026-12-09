// «Проекция фото» — экспериментальный режим. Фото-кадр пресета комнаты проецируется на геометрию из своей
// точки съёмки: рядом с ней сцена выглядит как фото, и картинка держится при шаге в сторону, потому что
// лежит на настоящих стенах и мебели. Что камера съёмки не видела (за мебелью, вне кадра) — остаётся обычной сценой.
// Работает только с кадрами 16:9 (кадры Blender и большинство нейросетевых) и только в пресете, с которого они сняты.
import * as THREE from "three";
import { LAYER } from "./hide.js";
import { facing, lensToFov } from "./nav.js";

const ASPECT = 16 / 9;
const NEAR = 1.2, FAR = 3.0; // м от точки съёмки: ближе — фото целиком, дальше — гаснет

const material = () => new THREE.ShaderMaterial({
  uniforms: { projector: { value: new THREE.Matrix4() }, photo: { value: null }, seen: { value: null }, opacity: { value: 0 } },
  vertexShader: /* glsl */ `
    uniform mat4 projector; // проекция × вид камеры съёмки
    varying vec4 vShot;
    void main() {
      vec4 world = modelMatrix * vec4( position, 1.0 );
      vShot = projector * world;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D photo;
    uniform sampler2D seen; // глубина сцены из точки съёмки: что дальше — камера не видела
    uniform float opacity;
    varying vec4 vShot;
    void main() {
      vec3 ndc = vShot.xyz / vShot.w;
      if ( vShot.w <= 0.0 || abs( ndc.x ) > 1.0 || abs( ndc.y ) > 1.0 ) discard;
      vec2 uv = ndc.xy * 0.5 + 0.5;
      if ( ndc.z * 0.5 + 0.5 > texture2D( seen, uv ).x + 0.0006 ) discard;
      vec2 edge = smoothstep( 0.0, 0.05, uv ) * smoothstep( 0.0, 0.05, 1.0 - uv ); // край кадра — без резкой границы
      gl_FragColor = vec4( texture2D( photo, uv ).rgb, opacity * edge.x * edge.y );
    }`,
  transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
});

export class Projection {
  /** meshes — меши сцены; shots — камеры сцены; photoOf(cam) → адрес фото-кадра пресета её комнаты или null;
   *  skip(url) → Set мешей без проекции для фото url. */
  constructor({ renderer, scene, camera, meshes, shots, photoOf, skip }) {
    Object.assign(this, { renderer, scene, camera, meshes, shots, photoOf, skip });
    this.enabled = false;
    this.current = null; // { cam, url, texture }
    this.material = material();
    this.eye = new THREE.PerspectiveCamera(lensToFov(18, ASPECT), ASPECT, 0.05, 60);
    // Скрытое на сайте на фото есть и заслоняет то, что за ним: в карту глубины идёт и оно — иначе штора с фото легла бы на стену.
    this.eye.layers.enable(LAYER);
    this.depth = new THREE.WebGLRenderTarget(2048, 1152, { depthTexture: new THREE.DepthTexture(2048, 1152) });
    this.material.uniforms.seen.value = this.depth.depthTexture;
    this.loader = new THREE.TextureLoader();
    // Проекция рисуется в том же проходе, что и сцена: у каждого меша — двойник с той же геометрией и проекционным
    // материалом, поверх него. Отдельный проход не годится: сглаженный буфер кадра между проходами не сохраняется.
    this.twins = new Map();
  }

  /** Набор мешей сцены сменился (стену разрезали на секции): двойники строятся заново при следующем показе. */
  setMeshes(meshes) {
    for (const twin of this.twins.values()) twin.removeFromParent();
    this.twins.clear();
    this.meshes = meshes;
  }

  /** Показать или спрятать двойников; перекрашенное поверх пресета остаётся как есть, без фото. */
  show(on) {
    if (on && this.twins.size === 0) {
      for (const mesh of this.meshes) {
        const twin = new THREE.Mesh(mesh.geometry, this.material);
        twin.renderOrder = 10;
        mesh.add(twin);
        this.twins.set(mesh, twin);
      }
    }
    const skip = on ? this.skip(this.current?.url) : null;
    for (const [mesh, twin] of this.twins) twin.visible = on && !skip.has(mesh);
  }

  /** Сменить точку проекции: фото и карта глубины из неё. */
  aim(cam, url) {
    this.current?.texture.dispose();
    this.current = { cam, url, texture: null };
    this.loader.load(url, (texture) => {
      if (this.current?.url !== url) return texture.dispose();
      if (Math.abs(texture.image.width / texture.image.height - ASPECT) > 0.02) return; // кадр других пропорций: угол обзора неизвестен
      texture.colorSpace = THREE.SRGBColorSpace;
      this.current.texture = texture;
      this.material.uniforms.photo.value = texture;
      this.eye.position.fromArray(cam.at);
      this.eye.quaternion.copy(facing(new THREE.Vector3(...cam.dir)));
      this.eye.fov = lensToFov(cam.lens, ASPECT);
      this.eye.updateProjectionMatrix();
      this.eye.updateMatrixWorld(true);
      this.material.uniforms.projector.value.multiplyMatrices(this.eye.projectionMatrix, this.eye.matrixWorldInverse);
      this.show(false);
      const target = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.depth);
      this.renderer.clear();
      this.renderer.render(this.scene, this.eye);
      this.renderer.setRenderTarget(target);
    });
  }

  /** Каждый кадр: ближайшая точка съёмки с подходящим фото; чем дальше от неё, тем прозрачнее проекция. */
  update() {
    this.show(false);
    if (!this.enabled) return;
    let best = null, least = FAR;
    for (const cam of this.shots) {
      const distance = this.camera.position.distanceTo(new THREE.Vector3(...cam.at));
      if (distance < least && this.photoOf(cam)) [best, least] = [cam, distance];
    }
    if (!best) return;
    const url = this.photoOf(best);
    if (this.current?.url !== url) this.aim(best, url);
    if (!this.current.texture) return;
    this.material.uniforms.opacity.value = 1 - THREE.MathUtils.smoothstep(least, NEAR, FAR);
    this.show(true);
  }
}
