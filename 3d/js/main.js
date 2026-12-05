// 3D-сайт: загрузка данных из data/ (их пишет pipeline/export_web.py), сцена, панель.
// Адрес: #cam=<id> — встать в точку съёмки, #room=<id> — в комнату; ?ui=0 — одна сцена без панели (для снимков).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { Catalog } from "./catalog.js";
import { Cutter } from "./cutter.js";
import { Shifter } from "./shifter.js";
import { Editor } from "./editor.js";
import { buildLibrary, caption, describe } from "./library.js";
import { apply, baseLook, paintedRooms, roomOf as roomOfObject, stacked } from "./looks.js";
import { Painter } from "./materials.js";
import { Mover } from "./mover.js";
import { EYE, Nav } from "./nav.js";
import { data as file, key, patterns, query } from "./object.js";
import { Own } from "./own.js";
import { Photos } from "./photo.js";
import { Projection } from "./project.js";
import { Ruler } from "./ruler.js";
import { Saves, unpack } from "./saves.js";
import { moved, repainted } from "./myphotos.js";
import { Shooter } from "./shoot.js";
import { clean, cutWall, derive, measureWall } from "./splits.js";
import { aged, dimmed, misfit } from "./stale.js";
import { Sync, bundle, cleared, settled } from "./sync.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const vec = (a) => new THREE.Vector3(...a);
if (new URLSearchParams(location.search).get("ui") === "0") document.body.classList.add("bare");
// Объекта нет или у него нет 3D — web/object.js уже уводит на выбор объекта или в галерею: дальше не грузиться.
if (!window.OBJECT?.meta?.model) await new Promise(() => {});

// --- полоса разделов слева ---
// Кнопка полосы открывает свой раздел в панели #side рядом с ней, клик по открытому сворачивает панель до полосы.
// Открыт один раздел; какой — помнит браузер. Работает с первой секунды, пока модель ещё грузится.
const RAIL = "apartment-3d-rail";
const phone = window.matchMedia("(max-width: 900px)"); // ≤ 900 px: нижняя панель и листы, без редактора
let section = null, settingsDrawn = false;
function setSection(name) {
  section = name;
  for (const button of document.querySelectorAll("[data-section]")) button.setAttribute("aria-pressed", String(button.dataset.section === name));
  for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== name;
  $("#side").hidden = !name;
  if (!phone.matches) try { localStorage.setItem(RAIL, name ?? ""); } catch { /* закрытое хранилище: раздел просто не запомнится */ }
  if (name === "settings" && !settingsDrawn) { // палитры грузятся при первом открытии; не загрузились — попробуем при следующем
    settingsDrawn = true;
    window.theme.menu($("#settings")).then((ok) => (settingsDrawn = ok));
  }
}
$("#rail").addEventListener("click", (event) => {
  const button = event.target.closest("[data-section]");
  if (button) setSection(section === button.dataset.section ? null : button.dataset.section);
});
{
  let saved = null; // записи нет — первый визит: «Перейти»; пустая строка — панель свёрнута
  try { saved = localStorage.getItem(RAIL); } catch { /* то же */ }
  // телефон: лист поверх сцены не открывается сам; выбор раздела там не пишется, чтобы не менять панель на широком окне
  setSection(phone.matches ? null : saved === null ? "go" : $(`[data-section="${CSS.escape(saved)}"]`) ? saved : null);
}

const canvas = $("#view");
const renderer = new THREE.WebGLRenderer({ canvas });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
scene.background = new THREE.Color(cssColor("--background")); // фон сцены — цвет страницы выбранной темы
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);

// Свет без теней и без ламп сцены: цвета поверхностей сравнимы между собой, как в Blender при Standard.
// Три направленных источника дают каждой из шести сторон свою яркость — иначе белые стены сливаются на углах;
// затенение в углах добавляет AO ниже. Окружение нужно металлам (хром, ручки).
const pmrem = new THREE.PMREMGenerator(renderer);
const studio = new RoomEnvironment();
const environment = pmrem.fromScene(studio, 0.04).texture;
studio.dispose();
pmrem.dispose();
scene.environment = environment;
scene.environmentIntensity = 0.25;
const lamps = [new THREE.AmbientLight(0xffffff, 0.58)];
for (const [x, y, z, intensity] of [[-0.5, 0.75, 0.45, 0.58], [0.6, 0.3, -0.7, 0.3], [0.2, -1, 0.1, 0.34]]) {
  const light = new THREE.DirectionalLight(0xffffff, intensity);
  light.position.set(x, y, z); // светит из этой точки в начало координат: важно только направление
  lamps.push(light);
}
scene.add(...lamps);

let data, nav, published, egger, palettes, agt, kerama, glass;
try {
  // данные объекта — web/o/<id>/ (web/3d/js/object.js), библиотека материалов — общая, web/3d/
  const [json, gltf, shared, decors, colors, panels, tiles, library, blocks] = await Promise.all([
    fetch(file("3d/apartment.json")).then((response) => (response.ok ? response.json() : Promise.reject(new Error(response.status)))),
    new GLTFLoader().loadAsync(file("3d/apartment.glb")),
    fetch(file("saves.json")).then((response) => (response.ok ? response.json() : [])).catch(() => []), // опубликованные чекпоинты
    // библиотека материалов редактора: декоры Egger (pipeline/egger.py), палитры RAL / NCS (pipeline/palettes.py),
    // панели AGT (pipeline/agt.py), плитка KERAMA MARAZZI (pipeline/kerama.py), стеклоблоки (pipeline/glassblock.py)
    fetch("egger.json").then((response) => (response.ok ? response.json() : null)).catch(() => null),
    fetch("palettes.json").then((response) => (response.ok ? response.json() : null)).catch(() => null),
    fetch("agt.json").then((response) => (response.ok ? response.json() : null)).catch(() => null),
    fetch("kerama.json").then((response) => (response.ok ? response.json() : null)).catch(() => null),
    fetch("lib/tex/index.json").then((response) => (response.ok ? response.json() : {})).catch(() => ({})), // рисунки библиотеки
    fetch("glassblocks.json").then((response) => (response.ok ? response.json() : null)).catch(() => null),
  ]);
  data = json;
  data.patterns = patterns(library, json.patterns); // рисунки объекта поверх общих, у каждого — адрес картинки
  egger = decors;
  palettes = colors;
  agt = panels;
  kerama = tiles;
  glass = blocks;
  published = shared;
  scene.add(gltf.scene);
} catch (error) {
  $("#status").textContent = "Модель не загрузилась. Локально её собирает команда npm run export3d.";
  throw error;
}
// Свои материалы (own.js): их рисунки — в data.patterns до первой покраски, иначе правка с own-… потеряет рисунок.
const own = new Own({ data, toast });
await own.load();

// --- сцена ---

const meshes = new Map(); // id объекта → Mesh
scene.traverse((object) => {
  if (object.isMesh && object.userData.gen_id in data.objects) meshes.set(object.userData.gen_id, object);
});
scene.updateMatrixWorld(true);
const painter = new Painter(meshes, data, environment, renderer.capabilities.getMaxAnisotropy());

// --- отделка по комнатам ---
// Выбор комнаты: "current" — как сейчас в Blender (отделка дизайнера + отличия сцены на момент экспорта),
// "designer" — отделка дизайнера, иначе id пресета галереи: его стек наборов — поле variants в web/presets.json.
const gallery = window.PHOTOS ?? { sets: [], has: {}, cams: {}, rooms: [], letters: {} };
const choice = {}; // комната → выбор; записи нет — "current"
const lookCache = new Map();
function lookOf(key) {
  if (!lookCache.has(key)) {
    const preset = data.presets.find((p) => p.id === key);
    lookCache.set(key, key === "designer" ? baseLook(data) : preset ? stacked(data, preset.variants) : apply(baseLook(data), data.current, data));
  }
  return lookCache.get(key);
}
/** Пресеты комнаты: у которых записан стек наборов и есть кадры этой комнаты в галерее. */
const presetsOf = (room) => data.presets.filter((p) => p.variants?.length && gallery.has[p.id]?.[room.gallery]);
let editor; // правки пользователя — слой поверх отделки каждой комнаты
let mover; // перестановка: положения предметов поверх модели
let saves; // чекпоинты; им сообщаем о каждой смене отделки
let projection; // «Проекция фото»: ей сообщаем о смене набора мешей
let cutter; // режим «Разделить»: стену режут на секции
let shifter; // режим «Двигать рисунок»: рисунок выделенной поверхности тянут мышью
let ruler; // режим «Линейка» и слой линеек поверх сцены
let tool = "paint"; // включённый инструмент плашки: "paint" | "move" | "rule"

// --- деление стен на секции (splits.js) ---
// Разрезанная стена заменена секциями и в сцене (meshes), и в данных (data.objects): дальше секция — обычная поверхность,
// её красят, ищут, кладут в группы и в набор как любую другую. Разрезы — часть состояния (editor.splits).
const whole = new Map(meshes); // меши модели как пришли из glb: секции режутся из них заново при каждой правке разрезов
const source = { objects: data.objects, light: data.light, current: data.current, variants: data.variants, presets: data.presets }; // данные до деления
Object.assign(data, { splits: {}, parts: {} }); // действующие разрезы и секции: { id стены: { key: id секции } }
const cutMeshes = new Map(); // id секции → её меш
const homes = new Map(); // id разрезанной стены → узел сцены, в котором лежал её меш
const paths = new Map(); // id → путь стены (splits.measureWall) или null
const arrays = ({ attributes: a, index }) => ({ position: a.position.array, normal: a.normal?.array, uv: a.uv?.array, uv1: a.uv1?.array, index: index?.array });
/** Путь стены для деления: длина, верх, грани (splits.measureWall) и её геометрия массивами — geometry.
 *  null — не делится: не стена, остров, повёрнута или несёт на себе другие объекты. */
function measure(id) {
  if (!paths.has(id)) {
    const mesh = whole.get(id);
    const plain = mesh && source.objects[id].kind === "wall" && mesh.geometry.attributes.normal && Math.abs(mesh.getWorldQuaternion(new THREE.Quaternion()).w) > 0.99999
      && !mesh.children.some((child) => child.userData.gen_id in source.objects);
    const geometry = plain && arrays(mesh.geometry), wall = plain && measureWall(geometry, mesh.getWorldPosition(new THREE.Vector3()).y); // начало меша над чистовым полом

    paths.set(id, wall ? { ...wall, geometry } : null);
  }
  return paths.get(id);
}
/** Пересобрать сцену под разрезы (уже очищенные): секции прежних разрезов убрать, стены вернуть, нарезать заново. */
function resplit(splits) {
  for (const [id, mesh] of cutMeshes) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    meshes.delete(id);
  }
  cutMeshes.clear();
  for (const [id, home] of homes) {
    home.add(whole.get(id));
    meshes.set(id, whole.get(id));
  }
  homes.clear();
  Object.assign(data, derive(source, splits, measure), { splits });
  for (const [id, ids] of Object.entries(data.parts)) {
    const wall = whole.get(id), home = wall.parent;
    for (const { key, ...attributes } of cutWall(measure(id).geometry, measure(id), splits[id])) {
      const geometry = new THREE.BufferGeometry();
      for (const [name, array] of Object.entries(attributes)) geometry.setAttribute(name, new THREE.BufferAttribute(array, name.startsWith("uv") ? 2 : 3));
      const mesh = new THREE.Mesh(geometry, wall.material);
      mesh.position.copy(wall.position);
      mesh.quaternion.copy(wall.quaternion);
      mesh.scale.copy(wall.scale);
      mesh.userData = { gen_id: ids[key] };
      home.add(mesh);
      mesh.updateMatrixWorld(true);
      meshes.set(ids[key], mesh);
      cutMeshes.set(ids[key], mesh);
    }
    homes.set(id, home);
    wall.removeFromParent();
    meshes.delete(id);
  }
  // Все, кто помнит набор мешей или считает что-то по объектам. Раскраска — сразу, по прежним правкам: дальше контуры
  // и списки считаются по painter.table, а в ней ещё прежние объекты; с новыми правками сцену перекрасит редактор.
  lookCache.clear();
  painter.reindex();
  repaint();
  nav.targets = [...meshes.values()];
  projection?.setMeshes([...meshes.values()]);
  mover.index();
  if (mover.picked && !meshes.has(mover.picked)) mover.pick(null);
  editor.forget();
  cutter?.refresh();
}
function repaint() {
  const edits = editor?.edits, edited = edits && (Object.keys(edits.materials).length || Object.keys(edits.assign).length);
  const made = new Map(); // комнаты с одним выбором делят одну отделку
  const final = (key) => {
    if (!made.has(key)) made.set(key, edited ? apply(structuredClone(lookOf(key)), edits, data) : lookOf(key));
    return made.get(key);
  };
  const looks = Object.fromEntries(data.rooms.map((room) => [room.id, final(choice[room.id] ?? "current")]));
  const table = paintedRooms(looks, final("current"), data);
  painter.paint(table);
  // Что перекрашено поверх выбранной отделки комнат: на эти поверхности фото не проецируется.
  overpainted.clear();
  if (edited) {
    const plain = paintedRooms(Object.fromEntries(data.rooms.map((room) => [room.id, lookOf(choice[room.id] ?? "current")])), lookOf("current"), data);
    const look = ({ scope, ...entry }) => JSON.stringify(entry);
    for (const [id, mesh] of meshes) if (look(table[id]) !== look(plain[id])) overpainted.add(mesh);
  }
}
const overpainted = new Set();
repaint();

const roomOf = (id) => roomOfObject(id, data); // кухня — зона гостиной
const bounds = new THREE.Box3().setFromObject(scene);
const center = bounds.getCenter(new THREE.Vector3());
const span = Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z);
// «Макет»: с юга и сверху, север листа — вверху экрана, как на плане.
const home = { target: new THREE.Vector3(center.x, 1, center.z), position: new THREE.Vector3(center.x, span * 0.68, center.z + span * 0.46) };
nav = new Nav(camera, canvas, [...meshes.values()], home);
// Плашка над сценой: ровно один инструмент — «Краска» (клик выбирает поверхность), «Перестановка» или «Линейка».
// Карточка справа (#inspector) показывает свойства включённого. После загрузки — «Краска»: инструмент не запоминается.
function setTool(name) {
  tool = name;
  for (const button of document.querySelectorAll("[data-tool]")) button.setAttribute("aria-pressed", String(button.dataset.tool === name));
  for (const card of document.querySelectorAll("#inspector [data-card]")) card.hidden = card.dataset.card !== name;
  if (name !== "paint") cutter.stop(); // режим «Разделить» — часть «Краски»
  if (name !== "paint") shifter.toggle(false); // «Двигать рисунок» — тоже
  mover.setActive(name === "move");
  ruler.setActive(name === "rule"); // после «Перестановки»: та, выключаясь, возвращает клики редактору
  syncUi();
  syncBar();
}
/** Выбрана поверхность (из меню правой кнопки, из списка) — включается «Краска», карточка прокручивается к поверхности (она сверху). */
function onSelect(id) {
  if (id && tool !== "paint") setTool("paint");
  if (id) $("#editor").scrollIntoView({ block: "nearest" });
  catalog?.follow(id);
}
const library = buildLibrary(data, egger, palettes, agt, kerama, own.list, glass); // один массив на всех: правка своих материалов перестраивает его на месте
const named = (look) => {
  const entry = describe(library, look);
  return entry && { text: caption(entry), link: entry.link };
};
let catalog; // лента «Материалы» под сценой
editor = new Editor({ data, meshes, nav, camera, canvas, painter, onChange: () => (repaint(), saves?.changed(), catalog?.mark()), onSelect, describe: named, toast,
                      source, measure, onSplit: resplit });
catalog = new Catalog({ root: $("#drawer"), entries: library, data, editor, toast, own });
own.onChange = (id) => {
  library.splice(0, library.length, ...buildLibrary(data, egger, palettes, agt, kerama, own.list, glass));
  if (id) painter.forget(id);
  catalog.refresh();
  repaint();
  editor.sync(); // подпись образца в карточке поверхности
};
mover = new Mover({ data, meshes, scene, camera, canvas, nav, editor, open: () => setTool("move"), onChange: () => saves?.changed() });
editor.mover = mover; // пункт «Переместить» в меню правой кнопки
cutter = new Cutter({ data, meshes, scene, camera, canvas, nav, editor, measure, open: () => setTool("paint"), toast });
editor.cutter = cutter; // кнопка «Разделить» в карточке стены
shifter = new Shifter({ meshes, camera, canvas, nav, editor });
editor.shifter = shifter; // кнопка «Двигать» в строке «Рисунок» карточки
ruler = new Ruler({ data, meshes, camera, canvas, nav, editor, toast });

// Отменить / Вернуть на плашке — для включённого инструмента: у редактора, перестановки и линейки истории свои,
// режим «Разделить» отменяет командами редактора. Доступность кнопок — в цикле кадра: истории меняют многие.
const bar = { undo: $("[data-act=undo]"), redo: $("[data-act=redo]"), library: $("[data-act=library]"), drawer: $("#drawer") };
function syncBar() {
  const target = editor.tool ?? editor, off = { undo: !(target.history ?? editor.history).length, redo: !(target.future ?? editor.future).length };
  for (const name of ["undo", "redo"]) if (bar[name].disabled !== off[name]) bar[name].disabled = off[name];
  const open = String(!bar.drawer.hidden); // ленту закрывают и ✕ в ней, и кнопка «Материалы» в карточке поверхности
  if (bar.library.getAttribute("aria-pressed") !== open) bar.library.setAttribute("aria-pressed", open);
}
$("#tools").addEventListener("click", (event) => {
  const el = event.target.closest("[data-tool], [data-act]");
  if (!el) return;
  if (el.dataset.tool === "paint") cutter.stop(); // нажатая «Краска» в режиме «Разделить» — выйти из него к карточке поверхности
  if (el.dataset.tool) setTool(el.dataset.tool);
  else if (el.dataset.act === "library") catalog.toggle();
  else {
    const target = editor.tool ?? editor;
    el.dataset.act === "undo" ? target.undo() : target.redo();
  }
  syncBar();
});
// Строка поиска «Краски»: найденное, «Изменено» и «Группы» — под кнопкой раскрытия; набрал слова — раскрылось.
// «Скачать набор» и «Сбросить» — футер карточки, всегда внизу.
const more = $("[data-card=paint] .more");
const setMore = (open) => {
  more.setAttribute("aria-expanded", String(open));
  $("#paintMore").hidden = !open;
};
more.addEventListener("click", () => setMore(more.getAttribute("aria-expanded") !== "true"));
$("#find").addEventListener("input", (event) => event.target.value.trim() && setMore(true));

/** Центр пола комнаты на высоте глаз. */
function roomCenter(room) {
  const box = new THREE.Box3();
  for (const [id, mesh] of meshes) if (data.objects[id].kind === "floor" && roomOf(id) === room) box.expandByObject(mesh);
  return box.isEmpty() ? null : box.getCenter(new THREE.Vector3()).setY(EYE);
}

const shots = data.cameras.filter((cam) => cam.lens); // ортокамера плана — это «Макет»
const shot = (id) => shots.find((cam) => cam.id === id);
const roomOfCam = (cam) => data.zones[cam.room] ?? cam.room;
const photos = new Photos(canvas.parentElement, Object.fromEntries(data.rooms.map((room) => [room.id, room.gallery])));
photos.rev = data.rev;
photos.onShow = (set, room) => { // set — пресет галереи или вариант своего фото ("current", "designer", пресет)
  const offered = set === "current" || set === "designer" || presetsOf(data.rooms.find((r) => r.id === room)).some((p) => p.id === set);
  if (offered && (choice[room] ?? "current") !== set) choose(room, set);
};
let standing = null; // точка съёмки, в которой стоим: пока не сдвинулись, можно включить её фото
function goShot(cam, seconds) {
  nav.walkTo(vec(cam.at), vec(cam.dir), cam.lens, seconds);
  standing = cam;
  photos.at({ id: cam.id, room: roomOfCam(cam) });
}
function goRoom(room, seconds) {
  const point = roomCenter(room);
  if (point) nav.walkTo(point, new THREE.Vector3(0, 0, -1), 18, seconds);
}
/** Сдвинулись или повернулись — фото больше не совпадает со сценой: убрать. */
function leaveShot() {
  if (!standing || nav.flight) return;
  const moved = camera.position.distanceTo(vec(standing.at)) > 0.03;
  const turned = camera.getWorldDirection(new THREE.Vector3()).angleTo(vec(standing.dir)) > 0.01;
  if (moved || turned || nav.mode !== "walk") {
    standing = null;
    photos.at(null);
  }
}

// --- панель ---

const stamp = data.build.date + (data.build.commit ? ` · ${data.build.commit}` : "");
$("#build").textContent = `Модель от ${stamp}`;
$("#camList").innerHTML = data.rooms.map((room) => {
  const list = shots.filter((cam) => roomOfCam(cam) === room.id);
  const items = list.map((cam) => `<button class="go" data-cam="${esc(cam.id)}">${esc(cam.label.replace(/^.*? — (камера )?/, ""))}</button>`);
  return `<details class="cams"><summary>${esc(room.label)}<span class="n">${list.length}</span></summary>
    <button class="go" data-room="${esc(room.id)}">в центр комнаты</button>${items.join("")}</details>`;
}).join("");

/** Миниатюра пресета в комнате — тот же ракурс, что в галерее. */
function thumb(preset, room) {
  const cams = gallery.cams[room.gallery] ?? [], have = gallery.has[preset.id][room.gallery];
  const no = gallery.sets.find((s) => s.id === preset.id)?.thumb ?? gallery.rooms.find((r) => r.id === room.gallery)?.thumb;
  const cam = cams.find((c) => c.no === no && have.includes(c.id)) ?? cams.find((c) => have.includes(c.id));
  return cam ? file(`img/${preset.id}/${room.gallery}/${cam.id}.jpg`) : "";
}
const lookName = (room, key) => (key === "current" ? "как в Blender" : key === "designer" ? "дизайнер" : presetsOf(room).find((p) => p.id === key)?.label ?? key);
$("#lookList").innerHTML = data.rooms.map((room) => {
  const option = (key, label, note, image) => `<label class="card"><input type="radio" class="check" name="look-${esc(room.id)}" data-look="${esc(key)}" data-in="${esc(room.id)}">
    ${image ? `<img src="${esc(image)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}<span><b>${esc(label)}</b></span><span class="note">${esc(note)}</span></label>`;
  return `<details class="cams looks" data-looks="${esc(room.id)}"><summary>${esc(room.label)}<span class="n"></span></summary>
    ${option("current", "Как в Blender", "Отделка сцены на момент экспорта")}${option("designer", "Дизайнер", "Отделка дизайн-проекта")}
    ${presetsOf(room).map((p) => option(p.id, p.label, p.note ?? "", thumb(p, room))).join("")}</details>`;
}).join("");
function syncLooks() {
  for (const room of data.rooms) {
    const key = choice[room.id] ?? "current", box = $(`[data-looks="${room.id}"]`);
    box.querySelector(".n").textContent = lookName(room, key);
    for (const input of box.querySelectorAll("[data-look]")) input.checked = input.dataset.look === key;
  }
}
/** Выбор отделки записан в адресе: #living=brown-island&hall=designer — ссылкой можно поделиться. */
function writeHash() {
  const hash = new URLSearchParams(Object.entries(choice)).toString();
  history.replaceState(null, "", hash ? `#${hash}` : location.pathname + location.search);
}
function choose(room, key) {
  if (key === "current") delete choice[room];
  else choice[room] = key;
  repaint();
  syncLooks();
  writeHash();
  saves?.changed();
}
/** Выбор комнат из записи { комната: выбор }: неизвестные комнаты и пропавшие пресеты отбрасываются. */
function setChoice(wanted = {}) {
  for (const room of Object.keys(choice)) delete choice[room];
  for (const room of data.rooms) {
    const key = wanted[room.id];
    if (key === "designer" || presetsOf(room).some((p) => p.id === key)) choice[room.id] = key;
  }
}
/** Состояние целиком — пресеты комнат, правки отделки, разрезы стен и расстановка — из чекпоинта или ссылки.
 *  Вернуть число объектов, которых уже нет в модели. */
function setState(state) {
  const lost = mover.set(state.moves);
  setChoice(state.choice);
  const edits = { materials: state.edits?.materials ?? {}, assign: state.edits?.assign ?? {} };
  const cuts = clean(state.splits, source.objects, measure); // негодные разрезы отброшены, пропавшие стены посчитаны
  editor.history = [];
  editor.future = [];
  editor.set(edits, cuts.splits); // пересобирает сцену под разрезы и перекрашивает
  syncLooks();
  writeHash();
  return lost + cuts.lost + Object.keys(edits.assign).filter((id) => !(id in data.objects)).length;
}
/** Расстановка и разрезы стен попадают в состояние, только когда они есть: чекпоинты без них остаются равны себе. */
const getState = () => ({ choice: { ...choice }, edits: editor.edits, ...(Object.keys(editor.splits).length ? { splits: editor.splits } : {}),
                          ...(Object.keys(mover.moves).length ? { moves: mover.moves } : {}) });
/** Пакет изменений для агента (sync.js): вся отделка сайта, разрезы стен и расстановка — и с какого экспорта они сделаны. */
const changes = () => bundle({ table: painter.table, data, source, splits: editor.splits, own: own.list,
                               walls: Object.fromEntries(Object.keys(editor.splits).map((id) => [id, { length: measure(id).length, parts: data.parts[id] }])),
                               moves: mover.moves, movesFrom: Object.fromEntries(Object.keys(mover.moves).map((id) => [id, mover.base[id]])) });
/** Пакет с id synced перенесён в Blender целиком (id вернулся с экспортом), и с копирования отделку не меняли — правки
 *  отделки снять: сцена и так их показывает. Прежнее состояние уходит в автосохранение. */
function settle(synced = data.synced) {
  if (!settled(Sync.mark, synced, getState())) return;
  if (saves.dirty) saves.save("До переноса в Blender", true);
  setState(cleared(getState()));
  saves.changed();
  Sync.forget();
  toast("Изменения перенесены в Blender: правки отделки сняты");
}
const getCamera = () => (nav.mode === "walk" ? { position: camera.position.toArray(), quaternion: camera.quaternion.toArray(), lens: nav.lens } : null);
const setCamera = (pose, seconds) => nav.walkPose(vec(pose.position), new THREE.Quaternion(...pose.quaternion), pose.lens, seconds);
/** Миниатюра текущего вида, 160×90. */
function snapshot() {
  composer.render(); // буфер холста жив только сразу после кадра
  const small = Object.assign(document.createElement("canvas"), { width: 160, height: 90 });
  const scale = Math.max(160 / canvas.width, 90 / canvas.height), w = 160 / scale, h = 90 / scale;
  small.getContext("2d").drawImage(canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h, 0, 0, 160, 90);
  return small.toDataURL("image/jpeg", 0.7);
}

// Телефон: выбор поверхностей и инструменты выключены; на смене размера лист закрывается, на широком окне всё как было.
function syncPhone() {
  editor.off = phone.matches;
  syncUi();
  if (phone.matches) {
    setTool("paint");
    setSection(null);
  }
}
phone.addEventListener("change", syncPhone);
canvas.addEventListener("pointerdown", () => phone.matches && section && setSection(null)); // касание сцены закрывает лист
window.addEventListener("keydown", (event) => event.code === "Escape" && phone.matches && section && setSection(null));

document.addEventListener("click", (event) => {
  const el = event.target.closest("[data-room], [data-cam], [data-go]");
  if (!el) return;
  if (el.dataset.room) goRoom(el.dataset.room);
  else if (el.dataset.cam) goShot(shot(el.dataset.cam));
  else if (el.dataset.go === "looks") {
    setChoice();
    repaint();
    syncLooks();
    writeHash();
    saves.changed();
  }
  if ((el.dataset.room || el.dataset.cam) && phone.matches) setSection(null); // на телефоне панель закрывает сцену: перешли — свернуть
});
document.addEventListener("change", (event) => {
  if (event.target.name === "mode") {
    if (event.target.value === "orbit") nav.setMode("orbit");
    else goShot(shot(data.start) ?? shots[0]); // «Ходьба» с макета — от стартовой камеры объекта (start в object.toml)
  } else if (event.target.id === "eye") {
    nav.eye = event.target.checked;
  } else if (event.target.id === "daylight") {
    setDaylight(event.target.checked);
  } else if (event.target.id === "projection") {
    if (event.target.checked && !Object.values(choice).some((key) => key !== "designer") && !shooter.mine.list.some((photo) => photo.variants.length)) {
      toast("Проекция работает у точки съёмки с фото: пресет галереи или своё фото («Съёмка» → «Мои фото»)");
    }
  } else if (event.target.id === "patterns") {
    painter.patterns = event.target.checked;
    repaint();
  } else if (event.target.id === "rulersShow") {
    ruler.setShown(event.target.checked);
  } else if (event.target.dataset.look) {
    choose(event.target.dataset.in, event.target.dataset.look);
  }
});

const HINTS = {
  orbit: "Вращать — мышью, колесо — ближе. Двойной клик по комнате — войти внутрь.",
  walk: "Клик по сцене — осмотреться мышью. W A S D — идти.",
  locked: "W A S D — идти · Q / E — вниз / вверх · Shift — быстрее · колесо — скорость · пробел — к прицелу · Esc — отпустить мышь",
  paint: "Краска: клик — поверхность · Shift+клик — добавить · правая кнопка — группы · Ctrl+Z — отменить",
  move: "Перестановка: клик — выбрать предмет · G — сдвиг · R — поворот · Shift — без шага · Esc — снять выделение",
  rule: "Линейка: клик — точка (в ходьбе — прицелом) · Shift — без привязки к углам и рёбрам · Esc — отмена · Delete — удалить выбранную",
};
// Телефон (editor.off): инструментов нет, касание ничего не выбирает — подсказка только о камере, и без мыши с клавишами.
const PHONE_HINTS = {
  orbit: "Одним пальцем — вращать, двумя — приблизить и сдвинуть. Комнаты — в «Перейти».",
  walk: "Ходьба — с точек съёмки, они в «Перейти». «Макет» — облёт.",
};
// Раздел «Клавиши»: те же подсказки, что внизу сцены, все сразу.
const HINT_NAMES = { orbit: "Макет", walk: "Ходьба", locked: "Ходьба, мышь захвачена", paint: "Краска", move: "Перестановка", rule: "Линейка" };
$("#keyList").innerHTML = Object.entries(HINTS).map(([key, text]) => `<dt>${esc(HINT_NAMES[key])}</dt><dd>${esc(text.replace(/^[^:·]+: /, ""))}</dd>`).join("");
function syncUi() {
  const walk = nav.mode === "walk";
  document.querySelector(`input[name=mode][value=${nav.mode}]`).checked = true;
  $("#cross").hidden = !(walk && nav.locked);
  // Перестановка и линейка — своя подсказка в любом режиме камеры; у «Краски» в ходьбе важнее клавиши ходьбы.
  $("#hint").textContent = editor.off ? PHONE_HINTS[walk ? "walk" : "orbit"]
    : HINTS[tool !== "paint" ? tool : walk ? (nav.locked ? "locked" : "walk") : "paint"];
  for (const [id, mesh] of meshes) if (data.objects[id].kind === "fixture") mesh.visible = walk; // на макете светильники мешают, как на виде сверху в Blender
}
let toastTimer;
function toast(text) {
  $("#toast").textContent = text;
  $("#toast").style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").style.opacity = 0), 1200);
}
nav.addEventListener("mode", syncUi);
nav.addEventListener("lock", syncUi);
nav.addEventListener("speed", () => toast(`Скорость ${nav.speed.toFixed(1).replace(".", ",")} м/с`));

// --- адрес, размер, кадр ---

/** Адрес: отделка по комнатам (#living=<пресет>&hall=designer), #cam=<id> — встать в точку съёмки, #room=<id> — в комнату.
 *  #set=<пресет>&cam=<id> — ссылка из галереи: точка съёмки, а её комнате — этот пресет.
 *  #s=<строка> — ссылка «поделиться»: отделка с правками и точка обзора (saves.pack). */
async function route() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.has("s")) {
    const state = await unpack(hash.get("s")).catch(() => null);
    if (state) {
      const missing = setState(state), measured = ruler.add(state.rulers); // линейки из ссылки добавляются к своим
      if (state.camera) setCamera(state.camera, 0);
      if (missing) toast(`Объектов из ссылки больше нет в модели: ${missing}`);
      else if (measured) toast(`Линеек из ссылки: ${measured}`);
    } else toast("Ссылка повреждена: отделка не применена");
    return;
  }
  const cam = shot(hash.get("cam"));
  if (hash.has("set") || data.rooms.some((room) => hash.has(room.id))) { // в адресе есть отделка — она и действует
    const wanted = Object.fromEntries(data.rooms.map((room) => [room.id, hash.get(room.id) ?? choice[room.id]]));
    if (cam && hash.has("set")) wanted[roomOfCam(cam)] = hash.get("set");
    setChoice(hash.has("set") ? wanted : Object.fromEntries(hash));
    repaint();
    syncLooks();
    saves?.changed();
  }
  if (cam) goShot(cam, 0);
  else if (hash.get("room")) goRoom(hash.get("room"), 0);
  if (cam || hash.has("room") || hash.has("set")) writeHash(); // точка — разовая команда: в адресе остаётся только отделка
}
window.addEventListener("hashchange", route);

// Кадр идёт через цепочку: сцена → AO (затенение в углах и под мебелью) → вывод в sRGB.
// Сглаживание — в буфере цепочки: antialias у рендерера до неё не доходит.
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const ao = new GTAOPass(scene, camera);
ao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1, thickness: 1, scale: 1.2, samples: 16, screenSpaceRadius: false }); // радиус в метрах
composer.addPass(ao);
composer.addPass(new OutputPass());

// «Проекция фото» (эксперимент): кадр пресета комнаты ложится на геометрию из своей точки съёмки.
projection = new Projection({
  renderer, scene, camera, meshes: [...meshes.values()], shots,
  // сдвинутое на фото стоит на старом месте; у своего фото со снимком — только то, что изменили после съёмки
  skip: (url) => ownSkip(url) ?? (mover.shifted.size ? new Set([...overpainted, ...mover.shifted]) : overpainted),
  photoOf(cam) {
    const room = data.rooms.find((r) => r.id === roomOfCam(cam)), set = choice[room.id];
    const own = shooter.mine.for(cam.id, set ?? "current"); // своё фото важнее кадра галереи и не сверяется штампом
    if (own) return shooter.mine.url(own);
    if (misfit(aged(gallery.stamps?.[set]?.[room.gallery]?.[cam.id], data.rev, set))) return null; // кадр снят при другой камере, стенах или расстановке
    return gallery.has[set]?.[room.gallery]?.includes(cam.id) ? file(`img/${set}/${room.gallery}/${cam.id}.jpg`) : null;
  },
});
$("#projectionRow").hidden = gallery.sets.length === 0;
let skipped = null; // кеш ownSkip: фото, отделка, расстановка → меши
/** Своё фото, снятое на сайте, помнит отделку и расстановку на момент съёмки: проекция пропускает только то, что с тех пор
 *  перекрасили или переставили. Фото без снимка (с устройства) — null: как кадр галереи. */
function ownSkip(url) {
  const photo = url && shooter.mine.byUrl(url);
  if (!photo?.look) return null;
  const moves = JSON.stringify(mover.moves);
  if (skipped?.photo !== photo || skipped.table !== painter.table || skipped.moves !== moves) {
    const set = new Set();
    for (const id of repainted(photo.look, painter.table)) if (meshes.has(id)) set.add(meshes.get(id));
    for (const root of moved(photo.moves, mover.moves)) for (const id of mover.units[root] ?? [root]) if (meshes.has(id)) set.add(meshes.get(id));
    skipped = { photo, table: painter.table, moves, set };
  }
  return skipped.set;
}

/** «Дневной свет»: запечённое в Cycles освещение (солнце из окон, небо, лампы) вместо ровного студийного.
 *  Яркости там настоящие — солнечное пятно в десятки раз ярче тени, — поэтому кадр идёт через тональную кривую.
 *  Кривая Neutral сжимает только пересветы и не трогает цвет: колор-модель остаётся сравнимой по цветам. */
function setDaylight(on) {
  painter.lit = on;
  for (const light of lamps) light.visible = !on;
  scene.environmentIntensity = on ? 0 : 0.25;
  ao.enabled = !on; // тени в углах уже запечены
  renderer.toneMapping = on ? THREE.NeutralToneMapping : THREE.NoToneMapping;
  renderer.toneMappingExposure = on ? DAYLIGHT_EXPOSURE : 1;
  scene.background.set(on ? "#dfe9f2" : cssColor("--background")); // за окнами днём — небо, а не тёмный фон страницы
  $("#daylight").checked = on;
  repaint();
}
const DAYLIGHT_EXPOSURE = 0.75;
window.addEventListener("themechange", () => { if (!painter.lit) scene.background.set(cssColor("--background")); }); // небо днём тема не трогает
$("#daylightRow").hidden = !data.light;
if (data.light) $("#daylightRow").title = `Свет запечён ${data.light.date}: солнце из окон, небо и лампы, как в фото-кадрах`
  + (dimmed(data.light, data.rev) ? ". Запечён на другой версии сцены: стены, расстановка, лампы или стёкла с тех пор менялись" : "");

let shooting = false; // идёт съёмка (shootScene ниже)
/** Холст — по размеру сцены; пока идёт съёмка, он Full HD и размер сцены его не трогает. */
function fit() {
  if (shooting) return;
  const { clientWidth: width, clientHeight: height } = canvas.parentElement;
  renderer.setSize(width, height, false);
  composer.setSize(width, height);
  camera.aspect = width / height;
  nav.resize();
}
new ResizeObserver(fit).observe(canvas.parentElement);

// --- съёмка (shoot.js) ---
const FRAME = [1920, 1080]; // кадр съёмки — Full HD 16:9, как фото-кадр Blender (render.PHOTO): объектив камеры даёт тот же ракурс
const SKY = "#dfe9f2"; // за окнами в кадре — светлое небо, как днём, а не фон темы сайта
/** Сцена для кадров съёмки: цикл кадра стоит, холст — кадр Full HD × scale, обводок, гизмо, линии разреза и проекции нет,
 *  свет и рисунок — как выбрано, за окнами небо, картинки рисунков и атласы света догружены. Кадр считается с запасом
 *  (scale 2 — 3840×2160) и ужимается до Full HD при чтении: рёбра, тонкие треки на потолке и края затенения в углах (AO
 *  считается без сглаживания) выходят гладкими. На телефоне и слабой видеокарте — без запаса. frame(cam) ставит камеру
 *  в точку съёмки (null — вид как есть) и рисует кадр: холст читать сразу. done() возвращает сцену, вид и цикл кадра. */
async function shootScene({ daylight, patterns, scale }) {
  renderer.setAnimationLoop(null);
  shooting = true;
  const gl = renderer.getContext(), limit = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE));
  scale ??= phone.matches || limit < FRAME[0] * 2 ? 1 : 2;
  const was = { daylight: painter.lit, patterns: painter.patterns, pose: nav.pose(), ratio: renderer.getPixelRatio(), background: scene.background.clone() };
  const hidden = [mover.gizmo.getHelper()];
  scene.traverse((object) => object.isLine && hidden.push(object)); // контуры выделения и наведения, линия разреза
  const shown = hidden.filter((object) => object.visible);
  for (const object of shown) object.visible = false;
  projection.enabled = false;
  projection.update();
  if (daylight !== painter.lit) setDaylight(daylight);
  if (patterns !== painter.patterns) {
    painter.patterns = patterns;
    repaint();
  }
  scene.background.set(SKY);
  renderer.setPixelRatio(1);
  composer.setPixelRatio(1);
  renderer.setSize(FRAME[0] * scale, FRAME[1] * scale, false);
  composer.setSize(FRAME[0] * scale, FRAME[1] * scale);
  camera.aspect = FRAME[0] / FRAME[1];
  nav.resize();
  await painter.ready();
  return {
    scale,
    frame(cam) {
      if (cam) nav.walkTo(vec(cam.at), vec(cam.dir), cam.lens, 0);
      composer.render();
      return canvas;
    },
    done() {
      for (const object of shown) object.visible = true;
      if (painter.patterns !== was.patterns) {
        painter.patterns = was.patterns;
        repaint();
      }
      if (painter.lit !== was.daylight) setDaylight(was.daylight);
      scene.background.copy(was.background);
      renderer.setPixelRatio(was.ratio);
      composer.setPixelRatio(was.ratio);
      nav.restore(was.pose);
      shooting = false;
      fit();
      renderer.setAnimationLoop(loop);
    },
  };
}
const below = new THREE.Raycaster();
/** Комната, где стоит камера, — по полу под ней; на «Макете» и над квартирой — null (вид снаружи). */
function here() {
  if (nav.mode !== "walk") return null;
  below.set(camera.position, new THREE.Vector3(0, -1, 0));
  const floors = [...meshes].filter(([id]) => data.objects[id].kind === "floor").map(([, mesh]) => mesh);
  const hit = below.intersectObjects(floors, false)[0];
  return hit ? roomOf(hit.object.userData.gen_id) : null;
}
/** «Фото» на полосе: галерея на том же месте. В точке съёмки — её кадр выбранного пресета, в комнате — набор комнаты,
 *  без пресета — все наборы комнаты; на «Макете» и в комнате без кадров — где галерею оставили (адрес помнит она сама). */
function galleryHref() {
  const P = photos.photos, cam = photos.cam;
  const room = data.rooms.find((r) => r.id === (cam?.room ?? here()));
  const folder = room?.gallery, code = P.rooms.find((r) => r.id === folder)?.code;
  const sets = P.sets.map((s) => s.id).filter((id) => P.has[id]?.[folder]?.length);
  if (!code || !sets.length) {
    let last = null;
    try { last = localStorage.getItem(key("gallery-hash")); } catch { /* закрытое хранилище: галерея с начала */ }
    return `../index.html${query}${last ?? ""}`;
  }
  const set = choice[room.id];
  if (!sets.includes(set)) return `../index.html${query}#mode=feed&rooms=${folder}&sets=${sets.join(",")}`;
  const no = cam && P.has[set][folder].includes(cam.id) ? P.cams[folder]?.find((c) => c.id === cam.id)?.no : null;
  return `../index.html${query}#${code}-${P.letters[folder][set]}${no ? `-${no}` : ""}`;
}
for (const type of ["pointerdown", "click"]) $("#toPhotos").addEventListener(type, (event) => (event.currentTarget.href = galleryHref()));
/** Варианты отделки комнаты, к которым привязывают свои фото: как в «Отделке» — как в Blender, дизайнер, пресеты. */
const variantsOf = (room) => [{ key: "current", label: "как в Blender" }, { key: "designer", label: "дизайнер" },
                              ...presetsOf(data.rooms.find((r) => r.id === room)).map((p) => ({ key: p.id, label: p.label }))];
const shooter = new Shooter({ data, shots, roomOfCam, scene: shootScene, here, table: () => painter.table, moves: () => mover.moves, library, toast,
                              variants: variantsOf, variant: (room) => choice[room] ?? "current", standing: () => standing,
                              opened: () => phone.matches && setSection(null),
                              onPhotos: () => {
                                $("#projectionRow").hidden = gallery.sets.length === 0 && !shooter.mine.list.length;
                                photos.show(photos.set); // список «Фото с этой точки» и показанное фото — по новым своим фото
                              } });
// «Фото с этой точки»: свои фото камеры — первыми; вариант — выбранный в комнате, если фото в нём есть, иначе первый свой.
photos.own = (cam) => shooter.mine.list.filter((photo) => photo.cam === cam.id && photo.variants.length).map((photo) => {
  const room = data.rooms.find((r) => r.id === cam.room), now = choice[cam.room] ?? "current";
  return { id: photo.id, url: shooter.mine.url(photo), variant: photo.variants.includes(now) ? now : photo.variants[0],
           label: photo.variants.map((key) => lookName(room, key)).join(", ") };
});

if (data.light && new URLSearchParams(location.search).get("light") === "1") setDaylight(true); // ?light=1 — сразу дневной свет
saves = new Saves({ getState, setState, getCamera, setCamera, thumb: snapshot, toast, rev: () => data.rev?.rooms,
                    getGroups: () => editor.groups, addGroups: (list) => editor.addGroups(list),
                    getRulers: () => ruler.rulers, addRulers: (list) => ruler.add(list),
                    getOwn: () => own.list, addOwn: (list) => own.add(list) }, published);
saves.restore(); // отделка с прошлого визита; адрес, если в нём что-то есть, действует поверх
syncLooks();
await route();
new Sync({ pack: changes, getState, toast });
settle();
setTool("paint");
syncPhone(); // телефон: редактор выключен с первого кадра
$("#status").hidden = true;
window.app = { data, nav, camera, scene, meshes, painter, photos, choice, roomOf, galleryHref, editor, mover, saves, projection, catalog, library, own, measure, cutter, shifter, ruler, settle, shooter }; // для консоли и scripts/check-site.mjs

const timer = new THREE.Timer();
timer.connect(document);
function loop() {
  timer.update();
  nav.update(Math.min(timer.getDelta(), 0.1));
  leaveShot();
  projection.enabled = $("#projection").checked && !painter.lit; // с запечённым светом кадр идёт через тональную кривую: фото она бы исказила
  projection.update();
  ruler.update();
  syncBar();
  composer.render();
  document.documentElement.dataset.ready = "1"; // первый кадр нарисован
}
renderer.setAnimationLoop(loop);
