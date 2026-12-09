// Материалы three.js из свойств набора. glb материалов не несёт: отделка приходит из data/apartment.json,
// поэтому смена набора и перекраска — это просто новый вызов paint().
import * as THREE from "three";
import { data as file } from "./object.js";
import { addFace, layoutOrigin, origin, quarter, span, turned, uvFrame } from "./placement.js";
import { face as faceImage, isGrey, name as layoutName, pixels, steps } from "./tiles.js";

// Рисунок поверхности — та же формула, что узлы paint._pattern в Blender:
//   цвет = цвет материала × (альфа картинки × gain) + RGB картинки.
// Альфа — множитель к цвету (швы, доски, прожилки), RGB — вставки своего цвета; у картины альфа 0 и RGB — сама картина.
const PATTERN = /* glsl */ `
#ifdef USE_MAP
  vec4 patternTexel = texture2D( map, vMapUv );
  diffuseColor.rgb = diffuseColor.rgb * ( patternTexel.a * patternGain ) + patternTexel.rgb;
#endif
`;
// Рисунок библиотеки (isGrey: grey в записи, pipeline/textures.py save_grey) — серая картинка: тон в яркости, альфы и вставок нет.
const PATTERN_GREY = /* glsl */ `
#ifdef USE_MAP
  diffuseColor.rgb *= texture2D( map, vMapUv ).r * patternGain;
#endif
`;

/** Развёртка glb (метры, v сверху вниз) → координаты картинки, как узел Mapping в Blender:
 *  v = 1 − v_glb, масштаб 1000 / размер в мм, поворот; начало рисунка — точка развёртки [u, v] (placement.origin):
 *  картинка = Поворот · Масштаб · (развёртка − начало).
 *  angle — угол раскладки плитки, любой; turn — поворот рисунка четвертями оборота (placement.turned): стороны
 *  картинки на поверхности меняются местами, поворот — rotate − turn, плюс сдвиг на целые картинки. */
function uvMatrix(meta, [u0, v0], angle = 0, turn = 0) {
  const { angle: spin, swap, offset } = turned(turn), [w, h] = swap ? [meta.size[1], meta.size[0]] : meta.size, sx = 1000 / w, sy = 1000 / h;
  if (angle) { // раскладка под углом: рисунок повёрнут на angle градусов против часовой вокруг начала — картинка = Масштаб · Поворот(−angle) · (развёртка − начало)
    const a = THREE.MathUtils.degToRad(angle), c = Math.cos(a), s = Math.sin(a);
    return new THREE.Matrix3().set(sx * c, -sx * s, sx * (-c * u0 + s * (1 - v0)), -sy * s, -sy * c, sy * (s * u0 + c * (1 - v0)), 0, 0, 1);
  }
  const a = THREE.MathUtils.degToRad((meta.rotate ?? 0) - spin), c = Math.cos(a), s = Math.sin(a);
  const tx = offset[0] - (c * sx * u0 - s * sy * v0), ty = offset[1] - (s * sx * u0 + c * sy * v0);
  return new THREE.Matrix3().set(c * sx, s * sy, tx - s * sy, s * sx, -c * sy, ty + c * sy, 0, 0, 1);
}

/** Развёртка меша в координатах Blender: corner — её левый нижний угол; faces — грани по ориентациям с краями
 *  развёртки каждой (placement.addFace): по ним считается привязка рисунка. Нормали — в осях модели, в осях меша:
 *  развёртка писалась до того, как предмет повернули. */
function uvFaces(mesh) {
  if (!mesh.userData.uvFaces) {
    const { position, uv } = mesh.geometry.attributes;
    mesh.userData.uvFaces = uvFrame({ position: position.array, uv: uv.array, index: mesh.geometry.index?.array });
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
    this.sources = new Map(); // имя рисунка → его точки, как в файле (pixelsOf): из них собирается «рисунок в ячейке» плитки
    this.renderer = null; // рендерер сцены (ставит main.js): им читаются точки рисунка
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

  /** Рисунок раскладки плитки (tiles.js): картинка одного периода строится на месте, имя — от плитки, шва и схемы.
   *  Запись в data.patterns — как у рисунка из файла; префикс tile — рельеф швов. */
  tiled(layout, turn = 0) {
    // Рисунок в ячейке (поле face — образец с рисунком на отдельной плитке): картинка периода собирается из сетки и
    // точек рисунка. Пока его картинка грузится (или рисунка нет) — сетка без него; загрузится — сцена перекрасится.
    // turn — поворот рисунка в ячейке (свойство материала): сетка и шов на месте.
    const { face, ...plain } = layout, known = face && this.data.patterns[face], name = layoutName(plain);
    const made = known && !known.tiled ? this.faced(plain, face, turn) : null;
    if (made) return made;
    if (!this.images.has(name)) this.period(name, pixels(plain), { size: steps(plain).size, gain: 1, tiled: true });
    return name;
  }

  /** Текстура периода раскладки из точек { width, height, data } и запись о ней в data.patterns. */
  period(name, { width, height, data }, meta) {
    const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
    Object.assign(texture, { colorSpace: THREE.SRGBColorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: this.anisotropy,
      generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
    this.images.set(name, texture);
    this.data.patterns[name] = meta;
  }

  /** Раскладка с рисунком face в каждой плитке (tiles.face): имя её картинки или null, пока точек рисунка нет.
   *  У повёрнутого рисунка (turn) картинка своя: к имени рисунка в ключе добавлен угол. */
  faced(layout, face, turn = 0) {
    const spin = quarter(turn), name = layoutName({ ...layout, face: spin ? `${face}@${spin}` : face });
    if (this.images.has(name)) return name;
    const source = this.image(face) && this.pixelsOf(face);
    if (!source) return null;
    const made = faceImage(layout, source, this.data.patterns[face], spin);
    this.period(name, made, { size: steps(layout).size, gain: made.gain, tiled: true });
    return name;
  }

  /** Точки загруженного рисунка, как они лежат в файле: { width, height, data } — RGBA, ряды снизу вверх; не больше
   *  2048 по стороне. Читаются видеокартой: 2D-холст потерял бы цвет вставок под нулевой альфой (PNG рисунков). */
  pixelsOf(name) {
    if (!this.sources.has(name)) {
      const texture = this.images.get(name), image = texture?.image, renderer = this.renderer;
      if (!image?.width || !renderer) return null;
      const k = Math.min(1, 2048 / Math.max(image.width, image.height)), width = Math.max(1, Math.round(image.width * k)), height = Math.max(1, Math.round(image.height * k));
      const raw = texture.clone(), target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false }), data = new Uint8Array(width * height * 4);
      Object.assign(raw, { colorSpace: THREE.NoColorSpace, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, needsUpdate: true }); // точки как есть, без разворота гаммы
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { map: { value: raw } }, blending: THREE.NoBlending, depthTest: false, depthWrite: false,
        vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: "uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = texture2D(map, vUv); }" }));
      const scene = new THREE.Scene().add(quad), was = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, new THREE.Camera());
      renderer.readRenderTargetPixels(target, 0, 0, width, height, data);
      renderer.setRenderTarget(was);
      for (const item of [raw, target, quad.geometry, quad.material]) item.dispose();
      this.sources.set(name, { width, height, data });
    }
    return this.sources.get(name);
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
  build({ pattern, origin: start, angle, turn, light, ...props }) {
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
      const meta = this.data.patterns[pattern], grey = isGrey(meta);
      material.map = this.images.get(pattern).clone(); // своя матрица развёртки, картинка общая
      if (material.map.isDataTexture) material.map.needsUpdate = true; // раскладка плитки: точки — в самой текстуре
      material.map.matrixAutoUpdate = false;
      material.map.matrix.copy(uvMatrix(meta, start, angle, turn));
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

  /** Покрасить сцену. table — id объекта → { material, свойства…, pattern, pin?, shift?, turn?, layout?, scope } из
   *  looks.painted / paintedRooms; scope — отделка, из которой взят материал (у каждой комнаты может быть своя); pin и
   *  shift — где лежит рисунок, turn — как он повёрнут (placement.js); layout — раскладка плитки (tiles.js): рисунок
   *  строится из неё, turn поворачивает рисунок в её ячейке (layout.face). */
  paint(table) {
    this.table = table;
    const bounds = {}; // материал с рисунком «по месту» или с привязкой → развёртка всех его объектов: угол и грани по ориентациям
    for (const [id, { material, pattern, pin, layout, scope }] of Object.entries(table)) {
      const mesh = this.meshes.get(id), meta = this.data.patterns[pattern];
      if (!mesh || !this.patterns || !(layout || (meta && (meta.anchor || pin))) || (layout && mesh.userData.uvHome)) continue; // плитка секции: рамка — её секции
      const { corner, faces } = uvFaces(mesh), all = (bounds[`${scope}|${material}`] ??= { corner: [Infinity, Infinity], faces: new Map() });
      all.corner = [Math.min(all.corner[0], corner[0]), Math.min(all.corner[1], corner[1])];
      for (const face of faces.values()) addFace(all.faces, face.normal, face.area, face.left, face.right);
    }
    const start = (key, pattern, pin, shift, turn) => origin(this.data.patterns[pattern], bounds[key]?.corner, bounds[key] && span(bounds[key].faces.values()), pin, shift, turn);
    const used = new Set();
    for (const [id, { material: name, pattern, pin, shift, turn, layout, scope, ...props }] of Object.entries(table)) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      // Плитка секции, разрезанной по плитке (main.js, resplit): начало раскладки — от рамки секции, какой бы материал плитка ни носила.
      const tiled = this.patterns && layout ? this.tiled(layout, turn) : null, all = (tiled && mesh.userData.uvHome) || bounds[`${scope}|${name}`];
      const shown = tiled ?? (this.patterns && this.data.patterns[pattern] && this.image(pattern) ? pattern : null);
      const light = this.lit ? (this.lightRoom.get(id) ?? "none") : undefined;
      const at = tiled ? layoutOrigin(all.corner, all.faces.values(), layout) : shown ? start(`${scope}|${name}`, shown, pin, shift, turn) : undefined;
      // angle — угол раскладки; turn — поворот рисунка: у раскладки он уже в картинке ячейки (faced), матрице не нужен
      const values = { ...props, pattern: shown, origin: at, angle: (tiled && layout.angle) || undefined, turn: (!tiled && shown && quarter(turn)) || undefined, light };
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
