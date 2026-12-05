// Редактор: выделить поверхности кликом (в ходьбе — прицелом; Shift — добавить к выделению), ПКМ — меню групп;
// перекрасить выделенное, материал в комнате или материал целиком. Правки — слой { materials, assign } поверх отделки
// комнат (edits.js); «Скачать набор» отдаёт файл для model/variants/. Готовые и свои группы — groups.js.
import * as THREE from "three";
import { exportVariant, find, overrides, recolor, revert, targets } from "./edits.js";
import { addGroup, autoGroups, groupsOf, itemName, itemOf, loadGroups, mergeGroups, removeGroup, renameGroup, saveGroups, toggleGroup } from "./groups.js";
import { DEFAULT, NONE, roomOf } from "./looks.js";
import { Menu } from "./menu.js";
import { EYE, lensToFov } from "./nav.js";
import { sizeOf } from "./ruler.js";
import { clean, inherit, join, layout, sectionOf, wallOf } from "./splits.js";
import { vantage } from "./vantage.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const HEX = /^#[0-9a-f]{6}$/;
const EMPTY = { materials: {}, assign: {} };
const FINE = matchMedia("(pointer: fine)").matches; // есть мышь
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
// Кнопка «Показать» в строке списка: key — что показать (pick:<id>, changed:<номер>, group:<id>).
const showButton = (key) => `<button data-show="${key}" title="Показать: встать так, чтобы было видно" aria-label="Показать">`
  + '<svg class="i" aria-hidden="true"><use href="../icons.svg#i-map-pin"/></svg></button>';
const ink = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity });
// Контуры: выделенное, что охват заденет сверх выделенного, подсветка строки меню или группы.
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const INK = { on: ink(cssColor("--ink-selected")), near: ink(cssColor("--ink-selected"), 0.35), hover: ink(cssColor("--ink-hover")), lock: ink(cssColor("--ink-lock")) };

export class Editor {
  /** painter.table — текущая раскраска; onChange — перекрасить сцену с новыми правками; onSelect — сменилась главная
   *  выделенная поверхность; describe(вид поверхности) → { text, link } — чем покрашено словами (декор Egger, код RAL) или null.
   *  Деление стен на секции (splits.js): source — данные модели до деления, measure(id) → путь стены или null,
   *  onSplit(splits) — пересобрать сцену под новые разрезы (до перекраски). */
  constructor({ data, meshes, nav, camera, canvas, painter, onChange, onSelect, describe, toast, source, measure, onSplit }) {
    Object.assign(this, { data, meshes, nav, camera, canvas, painter, onChange, onSelect, describe, toast, source, measure, onSplit });
    this.edits = EMPTY;
    this.splits = {}; // разрезы стен: { id стены: { cuts, heights } } — часть состояния, как правки
    this.history = []; // правки и разрезы до каждой команды ({ edits, splits }) — для «Отменить»
    this.future = [];
    this.picked = []; // выделенные поверхности; последняя — главная: с неё карточка берёт цвет и подпись
    this.pickLabel = null; // откуда выделение («Фасады: кухня») — заголовок карточки
    this.hover = []; // подсветка строки меню или группы
    this.tool = null; // включённый режим — «Перестановка», «Линейка» или «Разделить»: клики по сцене и отмена идут ему
    this.marked = { ids: [], locked: false }; // контур предмета, выбранного в «Перестановке»; запертого — красный
    // Группа помнит и секции разрезанных стен: при загрузке страницы разрезы ещё не применены, отмена их снимает.
    this.known = (id) => id in source.objects || Boolean(sectionOf(id, source.objects));
    this.groups = loadGroups(this.known);
    this.rows = []; // строки «Выделить» открытого меню
    this.changed = []; // строки «Изменено»
    this.found = []; // найденное поиском
    this.pipette = false;
    this.off = false; // true — клик ничего не выбирает, меню групп не открывается (телефон)
    this.drag = null; // правки на момент начала движения ползунка или выбора цвета
    this.raycaster = new THREE.Raycaster();
    this.edges = new Map(); // id → контур поверхности, строится при первом показе
    this.lines = new Map(); // id → линия контура в сцене
    this.menu = new Menu($("#ctx"));
    this.menu.onClose = () => this.preview([]);

    let down = null, press = null;
    canvas.addEventListener("pointerdown", (event) => {
      // Нажатие при открытом меню только закрывает его; ПКМ открывает меню на новом месте.
      down = { x: event.clientX, y: event.clientY, swallow: this.menu.open && event.button === 0 };
      clearTimeout(press);
      if (event.pointerType === "touch") press = setTimeout(() => ((down = null), this.context(event)), 500); // долгое нажатие — меню
    });
    canvas.addEventListener("pointermove", (event) => down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8 && clearTimeout(press));
    canvas.addEventListener("pointerup", (event) => {
      clearTimeout(press);
      // Макет: клик без протяжки (с протяжкой — вращение и сдвиг). Ходьба: клик при захваченной мыши — по прицелу; без захвата клик её захватывает.
      const still = down && !down.swallow && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 4;
      down = null;
      if (!still || nav.flight) return;
      if (event.button === 2) return this.context(event);
      if (event.button !== 0) return;
      if (nav.mode === "orbit") this.click(this.hit(event), event);
      else if (nav.locked) this.click(this.hit(null), event);
    });
    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    const hovering = (selector, ids) => (event) => {
      const el = event.target.closest(selector);
      this.preview(el ? ids(el) : []);
    };
    $("#ctx").addEventListener("pointerover", hovering("[data-sel], [data-sel-add]", (el) => this.rows[el.dataset.sel ?? el.dataset.selAdd].ids));
    $("#ctx").addEventListener("pointerleave", () => this.preview([]));
    $("#edGroupList").addEventListener("pointerover", hovering("[data-gpick]", (el) => this.group(el.dataset.gpick).ids));
    $("#edGroupList").addEventListener("pointerleave", () => this.preview([]));
    document.addEventListener("input", (event) => this.input(event, false));
    document.addEventListener("change", (event) => this.input(event, true));
    document.addEventListener("click", (event) => this.button(event));
    window.addEventListener("keydown", (event) => {
      if (event.target.closest?.("input, textarea, select") || !(event.ctrlKey || event.metaKey) || event.code !== "KeyZ") return;
      event.preventDefault();
      const target = this.tool ?? this; // в «Перестановке» отменяются перестановки, не покраска
      event.shiftKey ? target.redo() : target.undo();
    });
    this.sync();
  }

  /** Главная выделенная поверхность — последняя выбранная; null — ничего не выделено. */
  get selected() {
    return this.picked.at(-1) ?? null;
  }

  get scope() {
    return document.querySelector("input[name=scope]:checked").value;
  }

  group(id) {
    return this.groups.find((group) => group.id === id);
  }

  /** Поверхности группы, которые сейчас есть в сцене: секции стены есть, только пока действует её разрез. */
  present(group) {
    return group.ids.filter((id) => id in this.data.objects);
  }

  /** Id поверхности под указателем (event) или под прицелом в центре экрана (null). */
  hit(event) {
    const rect = this.canvas.getBoundingClientRect();
    const point = event ? new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1) : new THREE.Vector2();
    this.raycaster.setFromCamera(point, this.camera);
    const targets = [...this.meshes.values()].filter((mesh) => mesh.visible);
    return this.raycaster.intersectObjects(targets, false)[0]?.object.userData.gen_id ?? null;
  }

  click(id, event) {
    if (this.off) return; // телефон: поверхности не выбираются
    if (this.tool) return this.tool.click(id, event);
    if (this.pipette && this.picked.length && id) {
      const { material, scope, ...look } = this.painter.table[id]; // пипетка: вид указанной поверхности — выделенным
      this.pipette = false;
      this.apply({ ...look, pattern: look.pattern ?? NONE, pin: look.pin ?? null, shift: look.shift ?? null }); // и рисунок с его местом, и его отсутствие
    } else if (event?.shiftKey || event?.ctrlKey || event?.metaKey) {
      if (id) this.toggle(id);
    } else {
      this.select(id);
    }
  }

  /** Выделить: ids — id, список или null; add — добавить к выделенному; label — как выделение назвать в карточке. */
  select(ids, { add = false, label = null } = {}) {
    const list = (ids == null ? [] : [].concat(ids)).filter((id) => id in this.data.objects); // в группе может лежать стена, которую разрезали
    const before = this.picked.length;
    this.picked = add ? [...this.picked.filter((id) => !list.includes(id)), ...list] : list;
    this.pickLabel = add && before ? null : label;
    this.pipette = false;
    this.sync();
    this.onSelect?.(this.selected);
  }

  toggle(id) {
    this.picked.includes(id) ? this.select(this.picked.filter((other) => other !== id)) : this.select(id, { add: true });
  }

  /** ПКМ или долгое нажатие: меню групп поверхности под указателем (в ходьбе с захваченной мышью — под прицелом). */
  context(event) {
    if (this.off) return;
    const locked = this.nav.locked;
    const id = this.hit(locked ? null : event);
    if (!id) return this.menu.close();
    if (locked) document.exitPointerLock();
    const rect = this.canvas.getBoundingClientRect();
    this.menuId = id;
    this.menu.show(locked ? rect.width / 2 : event.clientX - rect.left, locked ? rect.height / 2 : event.clientY - rect.top, this.menuHtml(id));
  }

  /** Кого меню кладёт в группу: всё выделение, если поверхность в нём, иначе её одну. */
  members(id) {
    return this.picked.includes(id) ? this.picked : [id];
  }

  menuHtml(id) {
    this.rows = [...autoGroups(id, this.data, this.painter.table), ...groupsOf(this.groups, id).map((group) => ({ label: `◆ ${group.label}`, ids: this.present(group) }))];
    const row = (r, i) => `<div class="ctx-row"><button class="go" data-sel="${i}" title="${esc(r.title ?? "Выделить; Shift — добавить к выделению")}"><span>${esc(r.label)}</span><small>${r.ids.length}</small></button>`
      + `<button class="ctx-add" data-sel-add="${i}" title="Добавить к выделению">＋</button></div>`;
    const inside = this.picked.includes(id), members = this.members(id), move = this.mover?.menu(id);
    const chips = this.groups.map((group) => `<button data-gtoggle="${group.id}" aria-pressed="${members.every((other) => group.ids.includes(other))}">◆ ${esc(group.label)}</button>`).join("");
    return `<div class="ctx-head">${esc(this.data.objects[id].label)}</div>`
      + (this.rows.length ? `<div class="ctx-sub">Выделить</div>${this.rows.map(row).join("")}` : "")
      + (move ? `<hr><button class="go" data-ctx="move" ${move.enabled ? 'title="Режим «Перестановка» на этом предмете"' : "disabled"}>${esc(move.text)}</button>` : "")
      + `<hr><button class="go" data-ctx="toggle">${inside ? "− Убрать из выделения" : "＋ Добавить к выделению"}</button>`
      + `<div class="ctx-sub">В группу · ${members.length > 1 ? `выделенное: ${members.length}` : "эта поверхность"}</div>`
      + `<div class="ctx-groups">${chips}<button data-ctx="group">＋ Новая группа</button></div>`;
  }

  preview(ids) {
    this.hover = ids;
    this.outline();
  }

  /** Контур предмета из «Перестановки»: ids — все поверхности предмета; locked — он под замком. */
  mark(ids, locked = false) {
    this.marked = { ids, locked };
    this.outline();
  }

  /** Контуры в сцене: выделенное — ярко, что охват «В комнате» / «Везде» заденет сверх него — тускло, подсветка — голубым. */
  outline() {
    const want = new Map();
    if (this.picked.length && this.scope !== "object") {
      for (const { ids } of targets(this.painter.table, this.data, this.picked, this.scope)) for (const id of ids) want.set(id, INK.near);
    }
    for (const id of this.picked) want.set(id, INK.on);
    for (const id of this.marked.ids) want.set(id, this.marked.locked ? INK.lock : INK.on);
    for (const id of this.hover) want.set(id, INK.hover);
    for (const [id, line] of this.lines) if (!want.has(id)) (line.removeFromParent(), this.lines.delete(id));
    for (const [id, material] of want) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      if (!this.lines.has(id)) {
        const line = new THREE.LineSegments(this.edgesOf(id));
        line.renderOrder = 999;
        mesh.add(line);
        this.lines.set(id, line);
      }
      this.lines.get(id).material = material;
    }
  }

  /** Рёбра поверхности (сгиб круче 30°, без диагоналей треугольников): контур выделения и привязка линейки. */
  edgesOf(id) {
    const mesh = this.meshes.get(id);
    if (this.edges.get(id)?.userData.of !== mesh.geometry) { // у секции стены геометрия меняется с каждой правкой разрезов
      this.edges.get(id)?.dispose();
      this.edges.set(id, Object.assign(new THREE.EdgesGeometry(mesh.geometry, 30), { userData: { of: mesh.geometry } }));
    }
    return this.edges.get(id);
  }

  /** Набор мешей сменился (стену разрезали или склеили): убрать контуры и выделение поверхностей, которых больше нет. */
  forget() {
    for (const [id, line] of this.lines) if (line.parent !== this.meshes.get(id)) (line.removeFromParent(), this.lines.delete(id));
    const here = (id) => this.meshes.has(id);
    Object.assign(this, { picked: this.picked.filter(here), hover: this.hover.filter(here), marked: { ...this.marked, ids: this.marked.ids.filter(here) } });
  }

  /** Новая команда: запомнить прежние правки и разрезы для отмены, перекрасить. */
  commit(edits, before = this.edits, splits = this.splits) {
    this.history.push({ edits: before, splits: this.splits });
    this.future = [];
    this.set(edits, splits);
  }

  /** Правки и разрезы стен целиком; сменились разрезы — сначала сцена пересобирается под них, потом красится. */
  set(edits, splits = this.splits) {
    if (JSON.stringify(splits) !== JSON.stringify(this.splits)) {
      this.splits = splits;
      this.onSplit(splits);
    }
    this.edits = edits;
    this.drag = null;
    this.onChange();
    this.sync();
  }

  undo() {
    if (!this.history.length) return;
    this.future.push({ edits: this.edits, splits: this.splits });
    const step = this.history.pop();
    this.set(step.edits, step.splits);
  }

  redo() {
    if (!this.future.length) return;
    this.history.push({ edits: this.edits, splits: this.splits });
    const step = this.future.pop();
    this.set(step.edits, step.splits);
  }

  /** Новая команда: разрезы стены id целиком — { cuts, heights }; null — убрать. Негодное отбрасывается (splits.clean),
   *  секции наследуют отделку прежних (splits.inherit); keep — id прежних секций, чья отделка остаётся при объединении.
   *  Вернуть false, если разрез после очистки остался прежним. */
  splitWall(id, split, keep = []) {
    const before = this.splits[id], after = split ? clean({ [id]: split }, this.source.objects, this.measure).splits[id] : undefined;
    if (JSON.stringify(after) === JSON.stringify(before)) return false;
    const { [id]: _was, ...rest } = this.splits;
    const assign = inherit(this.edits.assign, id, before, after, this.measure(id), this.source.objects, keep);
    // Копия материала, которую носили только исчезнувшие секции, уходит вместе с ними; правки материалов на месте остаются.
    const was = new Set(Object.values(this.edits.assign)), used = new Set(Object.values(assign));
    const materials = Object.fromEntries(Object.entries(this.edits.materials).filter(([name]) => used.has(name) || !was.has(name)));
    this.commit({ materials, assign }, this.edits, after ? { ...rest, [id]: after } : rest);
    return true;
  }

  /** Что сделает «Объединить»: выделено несколько секций одной стены → { wall, split } — стена и её разрезы после
   *  объединения (splits.join; undefined — объединять нечего); иначе null. */
  joint() {
    const walls = new Set(this.picked.map((id) => wallOf(id, this.data.parts))), [wall] = walls;
    if (this.picked.length < 2 || walls.size !== 1 || !wall) return null;
    const keys = Object.fromEntries(Object.entries(this.data.parts[wall]).map(([key, id]) => [id, key]));
    return { wall, split: join(this.splits[wall], this.picked.map((id) => keys[id])) };
  }

  /** «Объединить»: разрезы между выделенными секциями стены уходят одной командой. Каждая слитая секция берёт отделку
   *  той из своих выделенных, что выбрана последней; та, куда вошла главная, остаётся выделенной. */
  joinPicked() {
    const { wall, split } = this.joint() ?? {}, main = this.selected;
    if (split === undefined) return;
    const size = this.measure(wall), cells = (cuts) => layout(cuts, size.length, size.top);
    const was = cells(this.splits[wall]).find((cell) => this.data.parts[wall][cell.key] === main), s = (was.s0 + was.s1) / 2, z = (was.z0 + was.z1) / 2;
    if (!this.splitWall(wall, split, [...this.picked].reverse())) return; // победители — с последней выбранной
    const now = cells(this.splits[wall]).find((cell) => s >= cell.s0 && s <= cell.s1 && z >= cell.z0 && z <= cell.z1); // куда попала середина главной
    this.select(this.data.parts[wall]?.[now.key] ?? wall);
  }

  /** Покрасить выделенное в выбранном охвате: { color?, roughness?, pattern? } или все свойства образца. */
  apply(changes) {
    if (this.picked.length) this.commit(recolor(this.edits, this.painter.table, this.data, this.picked, this.scope, changes));
  }

  setGroups(groups) {
    this.groups = groups;
    saveGroups(groups);
    this.sync();
  }

  /** Группы из файла сохранений (импорт): вернуть, сколько добавилось. */
  addGroups(list) {
    const { groups, added } = mergeGroups(this.groups, list, this.known);
    if (added) this.setGroups(groups);
    return added;
  }

  /** Новая группа из ids; подпись — откуда выделение, у одной поверхности — её подпись. */
  newGroup(ids) {
    const object = this.data.objects[ids[0]];
    const label = (ids === this.picked && this.pickLabel) || (ids.length === 1 ? object.label.split(" — ").at(-1) : `Группа ${this.groups.length + 1}`);
    this.setGroups(addGroup(this.groups, label, ids));
    $("#edGroups").open = true;
    this.toast?.(`Группа «${label}»: ${ids.length} — переименовать можно в списке «Группы» под строкой поиска`);
  }

  /** ✎ у группы: подпись становится полем; Enter или уход из поля — сохранить, Esc — оставить как было. */
  rename(id) {
    const group = this.group(id), row = $(`[data-grename="${id}"]`).closest(".g-row");
    row.innerHTML = `<input class="g-name" value="${esc(group.label)}" maxlength="60" aria-label="Название группы">`;
    const input = row.querySelector("input");
    input.focus();
    input.select();
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") input.value = group.label;
      if (event.key === "Enter" || event.key === "Escape") input.blur();
    });
    input.addEventListener("blur", () => {
      const value = input.value.trim() || group.label;
      input.remove(); // иначе список групп решит, что переименование ещё идёт
      this.setGroups(renameGroup(this.groups, id, value));
    }, { once: true });
  }

  /** Цвет, шероховатость, привязка и сдвиг рисунка: пока тянут ползунок или меняют поле — показываем сразу,
   *  в историю — по окончании. */
  input(event, done) {
    const el = event.target;
    if (el.id === "find") return this.search(el.value);
    if (el.name === "scope") return this.sync();
    if (!this.picked.length) return;
    if (el.name === "pin") return done ? this.apply({ pin: el.value || null }) : undefined; // "" — «как есть»
    if (el.id === "edShiftX" || el.id === "edShiftY") {
      return this.live({ shift: ["#edShiftX", "#edShiftY"].map((field) => Math.round(Number($(field).value)) || 0) }, done, el.id);
    }
    if (!["edColor", "edHex", "edRough"].includes(el.id)) return;
    const value = el.id === "edRough" ? { roughness: Number(el.value) } : { color: el.value.trim().toLowerCase() };
    if (value.color && !HEX.test(value.color)) return;
    this.live(value, done, el.id);
  }

  /** Правка, которую видно сразу, а в историю она идёт по окончании (ползунок, поле, протяжка рисунка по сцене):
   *  changes — как у apply; done — конец правки; except — поле, которое сейчас правят (его значение не трогаем). */
  live(changes, done, except) {
    this.drag ??= { edits: this.edits, table: this.painter.table };
    const { edits: before, table } = this.drag;
    const edits = recolor(before, table, this.data, this.picked, this.scope, changes);
    if (done) this.commit(edits, before);
    else {
      this.edits = edits;
      this.onChange();
      this.sync(except);
    }
  }

  /** Бросить начатую живую правку: отделка как до неё. */
  cancelLive() {
    if (this.drag) this.set(this.drag.edits);
  }

  /** В ходьбе повернуться к найденной поверхности: её контур виден и сквозь стены. */
  face(id) {
    if (this.nav.mode !== "walk") return;
    const center = new THREE.Box3().setFromObject(this.meshes.get(id)).getCenter(new THREE.Vector3());
    this.nav.flyTo({ position: this.camera.position.clone(), target: center }, 0.4);
  }

  /** «Показать»: выделить и встать в ходьбе так, чтобы было видно (vantage.js) — от точки съёмки, откуда поверхности
   *  не заслонены, ближе к ним. Заслоняет только лицевая сторона: изнанку луч не ловит, как она и не рисуется. */
  show(ids, label = null) {
    const list = ids.filter((id) => this.meshes.has(id));
    if (!list.length) return;
    this.select(list, { label });
    const boxes = list.map((id) => new THREE.Box3().setFromObject(this.meshes.get(id)));
    const all = boxes.reduce((box, b) => box.union(b), new THREE.Box3());
    const center = all.getCenter(new THREE.Vector3());
    const step = Math.ceil(list.length / 12); // точки предмета: центры до 12 поверхностей, у одной — ещё углы коробки
    const samples = boxes.filter((_, i) => i % step === 0).map((box) => box.getCenter(new THREE.Vector3()).toArray());
    if (list.length === 1) for (let i = 0; i < 8; i++) {
      const corner = new THREE.Vector3(i & 1 ? all.max.x : all.min.x, i & 2 ? all.max.y : all.min.y, i & 4 ? all.max.z : all.min.z);
      samples.push(corner.lerp(center, 0.25).toArray());
    }
    const mine = new Set(list), others = [...this.meshes].filter(([id, mesh]) => mesh.visible && !mine.has(id)).map(([, mesh]) => mesh);
    const ray = new THREE.Raycaster(), from = new THREE.Vector3(), to = new THREE.Vector3();
    const blocked = (a, b) => {
      to.fromArray(b).sub(from.fromArray(a));
      ray.far = to.length() - 0.05;
      if (ray.far <= 0) return false;
      ray.set(from, to.normalize());
      return ray.intersectObjects(others, false).length > 0;
    };
    const cams = this.data.cameras.filter((cam) => cam.lens).map((cam) => ({ at: cam.at, room: this.data.zones[cam.room] ?? cam.room }));
    const view = vantage({ cams, room: roomOf(list.at(-1), this.data), center: center.toArray(), radius: all.getBoundingSphere(new THREE.Sphere()).radius,
                           samples, fov: lensToFov(18, this.camera.aspect), blocked, height: EYE });
    if (!view) return;
    const position = new THREE.Vector3(...view.position);
    this.nav.walkTo(position, center.clone().sub(position), 18);
  }

  button(event) {
    const el = event.target.closest("[data-ed], [data-show], [data-pick], [data-unpick], [data-changed], [data-swatch], [data-sel], [data-sel-add], [data-ctx], [data-gtoggle], [data-gpick], [data-grename], [data-gremove]");
    if (!el) return;
    const d = el.dataset, add = event.shiftKey || event.ctrlKey || event.metaKey;
    if (d.show) {
      const [kind, key] = d.show.split(/:(.*)/);
      if (kind === "pick") this.show([key]);
      else if (kind === "changed") this.show(this.changed[key].ids);
      else if (kind === "group") this.show(this.present(this.group(key)), this.group(key).label);
    } else if (d.pick) {
      add ? this.toggle(d.pick) : this.select(d.pick);
      this.face(d.pick);
    } else if (d.unpick) this.select(this.picked.filter((id) => id !== d.unpick));
    else if (d.changed) { // строка «Изменено»: все поверхности этой правки
      const { ids } = this.changed[d.changed];
      this.select(ids, { add });
      this.face(ids[0]);
    } else if (d.sel || d.selAdd) {
      const row = this.rows[d.sel ?? d.selAdd];
      this.select(row.ids, { add: add || Boolean(d.selAdd), label: row.label.replace(/^◆ /, "") });
      this.menu.close();
    } else if (d.ctx === "move") {
      this.menu.close();
      this.mover.start(this.menuId);
    } else if (d.ctx === "toggle") {
      this.toggle(this.menuId);
      this.menu.close();
    } else if (d.ctx === "group") {
      this.newGroup(this.members(this.menuId));
      this.menu.close();
    } else if (d.gtoggle) {
      this.setGroups(toggleGroup(this.groups, d.gtoggle, this.members(this.menuId)));
      this.menu.update(this.menuHtml(this.menuId));
    } else if (d.gpick) this.select(this.group(d.gpick).ids, { add, label: this.group(d.gpick).label });
    else if (d.grename) this.rename(d.grename);
    else if (d.gremove) this.setGroups(removeGroup(this.groups, d.gremove));
    else if (d.swatch) this.apply({ color: d.swatch });
    else if (d.ed === "bare") this.apply({ pattern: NONE });
    else if (d.ed === "unshift") this.apply({ shift: null });
    else if (d.ed === "shift") this.shifter.toggle();
    else if (d.ed === "close") this.select(null);
    else if (d.ed === "group") this.newGroup(this.picked);
    else if (d.ed === "findall") this.select(this.found, { add, label: `«${$("#find").value.trim()}»` });
    else if (d.ed === "pipette") {
      this.pipette = !this.pipette;
      this.sync();
    } else if (d.ed === "revert") {
      if (this.picked.length) this.commit(revert(this.edits, this.painter.table, this.picked));
    } else if (d.ed === "reset") this.commit(EMPTY, this.edits, {}); // и разрезы стен: без покраски они ничего не меняют
    else if (d.ed === "save") this.download();
    else if (d.ed === "split") (this.shifter?.toggle(false), this.cutter.start(this.selected));
    else if (d.ed === "join") this.joinPicked();
  }

  search(text) {
    this.found = find(this.data.objects, text);
    $("#findList").innerHTML = (this.found.length > 1 ? `<button class="go" data-ed="findall" title="Shift — добавить к выделению"><b>Выделить все: ${this.found.length}</b></button>` : "")
      + this.found.slice(0, 30).map((id) => `<div class="g-row"><button class="go" data-pick="${esc(id)}" title="Shift — добавить к выделению">${esc(this.data.objects[id].label)}</button>${showButton(`pick:${esc(id)}`)}</div>`).join("")
      || (text.trim() ? '<div class="sum" style="padding:6px 8px">ничего не нашлось</div>' : "");
  }

  /** Вся раскраска сайта — файлом набора: его кладут в model/variants/ и применяют в Blender. */
  download() {
    const name = window.prompt("Имя набора — латиницей, через дефис (так будет называться файл в model/variants/):", `site-${new Date().toISOString().slice(0, 10)}`);
    if (name === null) return;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return window.alert("Имя набора — строчная латиница, цифры и дефисы.");
    const variant = exportVariant(this.painter.table, this.data, name);
    const link = Object.assign(document.createElement("a"), { download: `${name}.json`, href: URL.createObjectURL(new Blob([JSON.stringify(variant, null, 1) + "\n"], { type: "application/json" })) });
    link.click();
    URL.revokeObjectURL(link.href);
  }

  /** Привести карточку, списки и контуры в соответствие с выделением и правками; except — поле, которое сейчас правят руками. */
  sync(except) {
    const table = this.painter.table, objects = this.data.objects, label = (id) => objects[id].label;
    const count = Object.keys(this.edits.materials).length + Object.keys(this.edits.assign).length;
    // Список правок: строка на правку (правленый материал), клик выделяет все её поверхности.
    this.changed = overrides(this.edits, table).sort((a, b) => label(a.ids[0]).localeCompare(label(b.ids[0]), "ru"));
    $("#edCount").textContent = this.changed.length || "";
    $("#edChanged").hidden = !this.changed.length;
    $("#edChangedCount").textContent = this.changed.length;
    $("#edChangedList").innerHTML = this.changed.map(({ material, ids }, i) => `<div class="g-row"><button class="go" data-changed="${i}" title="${esc(material)}">`
      + `<span class="dot" style="background:${table[ids[0]].color}"></span><span>${esc(label(ids[0]))}${ids.length > 1 ? ` <small>и ещё ${ids.length - 1}</small>` : ""}</span></button>`
      + `${showButton(`changed:${i}`)}</div>`).join("");
    $("[data-ed=reset]").disabled = !count && !Object.keys(this.splits).length;
    this.syncGroups();
    this.outline();
    $("#editor").hidden = !this.picked.length;
    if (!this.picked.length) return;

    const main = this.selected, entry = table[main], picked = this.picked, many = picked.length > 1;
    const group = this.groups.find((g) => this.present(g).length === picked.length && picked.every((id) => g.ids.includes(id)));
    $("#edLabel").textContent = !many ? label(main) : group ? `◆ ${group.label} · ${picked.length}` : this.pickLabel ? `${this.pickLabel} · ${picked.length}` : `Выделено: ${picked.length}`;
    // Состав выделения: по предметам; раскрывается в список, где поверхность можно убрать.
    $("#edParts").hidden = !many;
    if (many) {
      const items = {};
      for (const id of picked) {
        const name = itemName(itemOf(id, objects), objects);
        items[name] = (items[name] ?? 0) + 1;
      }
      const names = Object.keys(items).sort((a, b) => items[b] - items[a]);
      $("#edPartsSum").textContent = names.slice(0, 4).map((name) => `${name} ${items[name]}`).join(" · ") + (names.length > 4 ? ` · ещё ${names.length - 4}` : "");
      $("#edPartList").innerHTML = picked.map((id) => `<div class="g-row"><button class="go" data-pick="${esc(id)}" title="Выделить только её">`
        + `<span class="dot" style="background:${table[id].color}"></span><span>${esc(label(id))}</span></button><button data-unpick="${esc(id)}" title="Убрать из выделения">✕</button></div>`).join("");
    }
    const materials = new Set(picked.map((id) => table[id].material)), colors = new Set(picked.map((id) => table[id].color));
    const named = colors.size === 1 ? this.describe?.(entry) : null;
    $("#edSub").innerHTML = esc(materials.size === 1 ? entry.material : `${materials.size} ${plural(materials.size, "материал", "материала", "материалов")}`)
      + (colors.size > 1 ? " · цвета разные, в полях — последней выбранной" : "")
      + (!named ? "" : named.link ? ` · <a href="${esc(named.link)}" target="_blank" rel="noopener" title="Откуда цвет или декор">${esc(named.text)} ↗</a>` : ` · ${esc(named.text)}`)
      + (!many && entry.pattern ? ` · рисунок ${esc(entry.pattern)}` : "");
    // Габариты главной поверхности и, если она часть предмета (корпус с деталями), предмета целиком.
    const own = sizeOf(this.meshes, [main]), unit = this.mover?.unit(main) ?? [main], whole = unit.length > 1 ? sizeOf(this.meshes, unit) : "";
    $("#edSize").textContent = own ? `Габариты: ${own}${whole && whole !== own ? ` · предмет целиком ${whole}` : ""}` : "";
    // Охват с числами: сколько поверхностей покрасится.
    $("#edScopeOne").textContent = many ? "Выделено" : "Поверхность";
    for (const el of document.querySelectorAll("[data-count]")) {
      el.textContent = targets(table, this.data, picked, el.dataset.count).reduce((sum, { ids }) => sum + ids.length, 0);
    }
    if (except !== "edColor") $("#edColor").value = entry.color;
    if (except !== "edHex") $("#edHex").value = entry.color;
    if (except !== "edRough") $("#edRough").value = entry.roughness ?? DEFAULT.roughness;
    // Где лежит рисунок: привязка к краю или центру поверхности и сдвиг в мм — у главной выделенной, если рисунок у неё есть.
    $("#edPlace").hidden = !entry.pattern;
    for (const radio of document.querySelectorAll("input[name=pin]")) radio.checked = radio.value === (entry.pin ?? "");
    if (except !== "edShiftX") $("#edShiftX").value = entry.shift?.[0] ?? 0;
    if (except !== "edShiftY") $("#edShiftY").value = entry.shift?.[1] ?? 0;
    $("[data-ed=unshift]").disabled = !entry.shift;
    $("[data-ed=shift]").setAttribute("aria-pressed", String(Boolean(this.shifter?.on)));
    $("[data-ed=shift]").classList.toggle("on", Boolean(this.shifter?.on));
    $("[data-ed=bare]").disabled = !picked.some((id) => table[id].pattern);
    // «Разделить» — у одной стены или её секции, если стена делится; только с мышью: линию разреза ведут курсором.
    $("[data-ed=split]").hidden = many || !FINE || !this.measure(wallOf(main, this.data.parts) ?? main);
    // «Объединить» — у нескольких секций одной стены; неактивна, если между выделенными нечего убирать.
    const joint = this.joint();
    Object.assign($("[data-ed=join]"), { hidden: !joint, disabled: !joint || joint.split === undefined });
    $("[data-ed=pipette]").classList.toggle("on", this.pipette);
    $("[data-ed=revert]").disabled = !picked.some((id) => id in this.edits.assign || table[id].material in this.edits.materials);
    $("#edHint").textContent = this.pipette ? "Укажи поверхность, с которой взять материал."
      : this.shifter?.on && entry.pattern ? "Тяни по выделенной поверхности — рисунок пойдёт за курсором. Мимо неё — вращение камеры. Esc — выключить." : "";
    const tally = {};
    for (const { color } of Object.values(table)) tally[color] = (tally[color] ?? 0) + 1;
    const palette = Object.keys(tally).sort((a, b) => tally[b] - tally[a]).slice(0, 24);
    $("#edPalette").innerHTML = palette.map((color) => `<button data-swatch="${color}" title="${color}" style="background:${color}"></button>`).join("");
  }

  /** Блок «Группы»: строка на группу — выделить, переименовать, удалить. */
  syncGroups() {
    if ($("#edGroupList .g-name")) return; // идёт переименование — не сбивать поле
    $("#edGroupsCount").textContent = this.groups.length;
    $("#edGroupList").innerHTML = this.groups.map((group) => `<div class="g-row"><button class="go" data-gpick="${group.id}" title="Выделить; Shift — добавить к выделению">`
      + `<span>◆ ${esc(group.label)}</span><small>${this.present(group).length}</small></button>`
      + `${showButton(`group:${group.id}`)}<button data-grename="${group.id}" title="Переименовать">✎</button><button data-gremove="${group.id}" title="Удалить группу; покраска остаётся">✕</button></div>`).join("")
      || '<div class="sum" style="padding:4px 8px">Выдели поверхности (Shift+клик или правой кнопкой по поверхности) и сохрани их группой.</div>';
    $("[data-ed=group]").disabled = !this.picked.length;
  }
}
