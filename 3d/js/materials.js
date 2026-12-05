// Материалы three.js из свойств набора. glb материалов не несёт: отделка приходит из data/apartment.json,
// поэтому смена набора и перекраска — это просто новый вызов paint().
import * as THREE from "three";
import { data as file } from "./object.js";
import { addFace, origin, span } from "./placement.js";

// Рисунок поверхности — та же формула, что узлы paint._pattern в Blender:
//   цвет = цвет материала × (альфа картинки × gain) + RGB картинки.
// Альфа — множитель к цвету (швы, доски, прожилки), RGB — вставки своего цвета; у картины альфа 0 и RGB — сама картина.
const PATTERN = /* glsl */ `
#ifdef USE_MAP
  vec4 patternTexel = texture2D( map, vMapUv );
  diffuseColor.rgb = diffuseColor.rgb * ( patternTexel.a * patternGain ) + patternTexel.rgb;
#endif
`;
// Рисунок библиотеки (ext: jpg, pipeline/textures.py save_grey) — серая картинка: тон в яркости, альфы и вставок нет.
const PATTERN_GREY = /* glsl */ `
#ifdef USE_MAP
  diffuseColor.rgb *= texture2D( map, vMapUv ).r * patternGain;
#endif
`;

/** Развёртка glb (метры, v сверху вниз) → координаты картинки, как узел Mapping в Blender:
 *  v = 1 − v_glb, масштаб 1000 / размер в мм, поворот; начало рисунка — точка развёртки [u, v] (placement.origin):
 *  картинка = Поворот · Масштаб · (развёртка − начало). */
function uvMatrix(meta, [u0, v0]) {
  const sx = 1000 / meta.size[0], sy = 1000 / meta.size[1];
  const angle = THREE.MathUtils.degToRad(meta.rotate ?? 0), c = Math.cos(angle), s = Math.sin(angle);
  const tx = -(c * sx * u0 - s * sy * v0), ty = -(s * sx * u0 + c * sy * v0);
  return new THREE.Matrix3().set(c * sx, s * sy, tx - s * sy, s * sx, -c * sy, ty + c * sy, 0, 0, 1);
}

/** Развёртка меша в координатах Blender: corner — её левый нижний угол; faces — грани по ориентациям с краями
 *  развёртки каждой (placement.addFace): по ним считается привязка рисунка. Нормали — в осях модели, в осях меша:
 *  развёртка писалась до того, как предмет повернули. */
function uvFaces(mesh) {
  if (!mesh.userData.uvFaces) {
    const { position, uv } = mesh.geometry.attributes, index = mesh.geometry.index, faces = new Map();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    let u0 = Infinity, v1 = -Infinity;
    for (let i = 0; i < uv.count; i++) {
      u0 = Math.min(u0, uv.getX(i));
      v1 = Math.max(v1, uv.getY(i));
    }
    for (let i = 0, count = index ? index.count : position.count; i < count; i += 3) {
      const tri = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k)), us = tri.map((vertex) => uv.getX(vertex));
      const n = b.fromBufferAttribute(position, tri[1]).sub(a.fromBufferAttribute(position, tri[0])).cross(c.fromBufferAttribute(position, tri[2]).sub(a)), area = n.length() / 2;
      if (area > 1e-9) addFace(faces, [n.x / (area * 2), -n.z / (area * 2), n.y / (area * 2)], area, Math.min(...us), Math.max(...us)); // оси three.js → оси модели
    }
    mesh.userData.uvFaces = { corner: [u0, 1 - v1], faces };
  }
  return mesh.userData.uvFaces;
}

export class Painter {
  /** meshes: Map id объекта → Mesh; environment — окружение для металлов; anisotropy — резкость рисунка под углом. */
  constructor(meshes, data, environment, anisotropy = 1) {
    Object.assign(this, { meshes, data, environment, anisotropy });
    this.patterns = true; // рисунок поверхностей включён
    // Запечённый свет (data.light, пишет pipeline/bake_web.py): атлас на комнату, вторая развёртка uv1 у мешей.
    this.lit = false; // включён ли запечённый свет
    this.reindex();
    this.lightmaps = new Map();
    this.cache = new Map(); // одинаковые свойства — один материал, как бы он ни назывался
    this.images = new Map(); // имя рисунка → текстура или null, пока картинка грузится
    this.loader = new THREE.TextureLoader();
    this.loading = new Set(); // загрузки картинок: их ждёт ready()
  }

  /** Загрузить картинку; промис загрузки лежит в loading, пока она идёт (и при ошибке не висит). */
  load(url, done) {
    let texture;
    const job = new Promise((resolve) => (texture = this.loader.load(url, (loaded) => resolve(done?.(loaded)), undefined, resolve)));
    this.loading.add(job);
    job.then(() => this.loading.delete(job));
    return texture;
  }

  /** Все начатые загрузки рисунков и атласов света закончились и сцена перекрашена: кадр съёмки (shoot.js) полный. */
  async ready() {
    while (this.loading.size) await Promise.all([...this.loading]);
  }

  /** Кто в какой атлас света запечён — из data.light; звать заново, если объекты сменились (стену разрезали на секции). */
  reindex() {
    this.lightRoom = new Map(); // id объекта → комната, в чей атлас он запечён
    for (const [room, ids] of Object.entries(this.data.light?.rooms ?? {})) for (const id of ids) this.lightRoom.set(id, room);
  }

  /** Картинка рисунка; пока не загрузилась — null, по загрузке сцена перекрашивается. Адрес — в мете: src (библиотека
   *  или объект, web/3d/js/object.js), у своего материала (own.js) — url. */
  image(name) {
    if (!this.images.has(name)) {
      this.images.set(name, null);
      const meta = this.data.patterns[name];
      this.load(meta?.url ?? meta?.src ?? file(`3d/tex/${name}.${meta?.ext ?? "png"}`), (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace; // RGB — цвет вставок, у серой — тон в sRGB; альфа остаётся линейной
        texture.wrapS = texture.wrapT = this.data.patterns[name]?.mirror ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping; // скан дерева не бесшовный
        texture.anisotropy = this.anisotropy;
        this.images.set(name, texture);
        if (this.table) this.paint(this.table);
      });
    }
    return this.images.get(name);
  }

  /** Мета рисунка поменялась (свой материал: размер): готовые материалы с ним собрать заново. */
  forget(name) {
    for (const [key, material] of this.cache) {
      if (JSON.parse(key).pattern !== name) continue;
      material.dispose();
      this.cache.delete(key);
    }
  }

  /** Атлас запечённого света комнаты. В картинке sRGB-кодированное (свет / scale): выборка сама разворачивает гамму. */
  lightmap(room) {
    if (!this.lightmaps.has(room)) {
      const texture = this.load(file(`3d/light/${room}.jpg`));
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = false; // развёртка из glb: v сверху вниз
      texture.channel = 1; // вторая развёртка меша — uv1
      this.lightmaps.set(room, texture);
    }
    return this.lightmaps.get(room);
  }

  /** Свойства Principled BSDF из набора → MeshStandardMaterial. Материал односторонний, как в Blender:
   *  стены и потолки видны только изнутри, сверху квартира просматривается насквозь.
   *  light — комната атласа запечённого света; "none" — свет включён, но объект в него не запекался (стекло, вставки). */
  build({ pattern, origin: start, light, ...props }) {
    const material = new THREE.MeshStandardMaterial({ color: props.color, roughness: props.roughness, metalness: props.metallic });
    if (props.metallic > 0.5) {
      // Металл виден только отражением: общее окружение сцены приглушено, поэтому металлу — своё, в полную силу.
      material.envMap = this.environment;
      material.envMapIntensity = 1.6;
    }
    if (props.emission > 0) {
      material.emissive.set(props.color);
      material.emissiveIntensity = props.emission;
    }
    // Настоящее преломление (transmission) стоит лишнего прохода рендера; для колор-модели стекло — просто прозрачное.
    const opacity = props.alpha * (1 - 0.85 * props.transmission);
    if (opacity < 1) {
      material.transparent = true;
      material.opacity = opacity;
      material.depthWrite = false;
    }
    if (light === "none" && !(props.emission > 0)) {
      // Ламп в этом режиме нет, а запечённого света у объекта нет: чтобы стекло не стало чёрным, оно слегка светится своим цветом.
      material.emissive.set(props.color);
      material.emissiveIntensity = 0.35;
    } else if (light && light !== "none") {
      material.lightMap = this.lightmap(light);
      material.lightMapIntensity = this.data.light.scale * Math.PI; // в атласе яркость поверхности без цвета; π снимает 1/π диффузного отражения
    }
    if (pattern) {
      const meta = this.data.patterns[pattern], grey = meta.ext === "jpg";
      material.map = this.images.get(pattern).clone(); // своя матрица развёртки, картинка общая
      material.map.matrixAutoUpdate = false;
      material.map.matrix.copy(uvMatrix(meta, start));
      // Рельеф швов и досок, как в фото-режиме Blender (render.PHOTO["relief"]): высота — та же альфа рисунка.
      // У three.js сила рельефа — не метры, а относительная величина: 0,5 мм шва плитки ≈ 1.
      const depth = Object.entries(this.data.relief ?? {}).find(([prefix]) => pattern.startsWith(prefix))?.[1];
      if (depth) {
        material.bumpMap = material.map;
        material.bumpScale = depth * 2000;
      }
      material.onBeforeCompile = (shader) => {
        shader.uniforms.patternGain = { value: meta.gain };
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <map_pars_fragment>", "#include <map_pars_fragment>\nuniform float patternGain;")
          .replace("#include <map_fragment>", grey ? PATTERN_GREY : PATTERN);
        if (!grey) shader.fragmentShader = shader.fragmentShader // высота — в альфе; у серой — в яркости, как в самом three.js
          .replace("#include <bumpmap_pars_fragment>", THREE.ShaderChunk.bumpmap_pars_fragment.replace(/\)\.x/g, ").a"));
      };
      material.customProgramCacheKey = () => (grey ? "pattern-grey" : "pattern");
    }
    return material;
  }

  /** Покрасить сцену. table — id объекта → { material, свойства…, pattern, pin?, shift?, scope } из looks.painted /
   *  paintedRooms; scope — отделка, из которой взят материал (у каждой комнаты может быть своя); pin и shift — где
   *  лежит рисунок (placement.js). */
  paint(table) {
    this.table = table;
    const bounds = {}; // материал с рисунком «по месту» или с привязкой → развёртка всех его объектов: угол и грани по ориентациям
    for (const [id, { material, pattern, pin, scope }] of Object.entries(table)) {
      const mesh = this.meshes.get(id), meta = this.data.patterns[pattern];
      if (!mesh || !this.patterns || !meta || !(meta.anchor || pin)) continue;
      const { corner, faces } = uvFaces(mesh), all = (bounds[`${scope}|${material}`] ??= { corner: [Infinity, Infinity], faces: new Map() });
      all.corner = [Math.min(all.corner[0], corner[0]), Math.min(all.corner[1], corner[1])];
      for (const face of faces.values()) addFace(all.faces, face.normal, face.area, face.left, face.right);
    }
    const start = (key, pattern, pin, shift) => origin(this.data.patterns[pattern], bounds[key]?.corner, bounds[key] && span(bounds[key].faces.values()), pin, shift);
    const used = new Set();
    for (const [id, { material: name, pattern, pin, shift, scope, ...props }] of Object.entries(table)) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      const shown = this.patterns && this.data.patterns[pattern] && this.image(pattern) ? pattern : null;
      const light = this.lit ? (this.lightRoom.get(id) ?? "none") : undefined;
      const values = { ...props, pattern: shown, origin: shown ? start(`${scope}|${name}`, shown, pin, shift) : undefined, light };
      const key = JSON.stringify(values);
      if (!this.cache.has(key)) this.cache.set(key, this.build(values));
      mesh.material = this.cache.get(key);
      mesh.userData.material = name;
      used.add(key);
    }
    for (const [key, material] of this.cache) {
      if (!used.has(key)) {
        material.map?.dispose();
        material.dispose();
        this.cache.delete(key);
      }
    }
  }
}
