// Редактор: выделить поверхности кликом (в ходьбе — прицелом; Shift — добавить к выделению), ПКМ — выделить и открыть
// меню действий; у выделенного — ряд действий в карточке: переместить предмет (mover.js), скрыть, замок, удалить;
// перекрасить выделенное, материал в комнате или материал целиком. Правки — слой { materials, assign } поверх отделки
// комнат (edits.js); «Скачать набор» отдаёт файл для model/variants/. Готовые и свои группы — groups.js.
import * as THREE from "three";
import { exportVariant, find, overrides, recolor, revert, targets } from "./edits.js";
import { addGroup, autoGroups, groupsOf, itemName, itemOf, loadGroups, mergeGroups, removeGroup, renameGroup, saveGroups, toggleGroup } from "./groups.js";
import { caption } from "./hide.js";
import { DEFAULT, NONE, roomOf } from "./looks.js";
import { Menu } from "./menu.js";
import { EYE, lensToFov } from "./nav.js";
import { extract, fragmentsOf, free, locate, ownerOf, pieceId } from "./pieces.js";
import { quarter } from "./placement.js";
import { sizeOf } from "./ruler.js";
import { boxCaption } from "./rulers.js";
import { cellAt, clean, hollow, homeOf, inherit, join, reseat, sectionIds, sectionOf, shape, wallOf } from "./splits.js";
import { caption as tileCaption } from "./tiles.js";
import { vantage } from "./vantage.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const HEX = /^#[0-9a-f]{6}$/;
const EMPTY = { materials: {}, assign: {} };
const FINE = matchMedia("(pointer: fine)").matches; // есть мышь
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="../icons.svg#i-${name}"/></svg>`; // иконка спрайта (npm run vendor)
// Кнопка «Показать» в строке списка: key — что показать (pick:<id>, changed:<номер>, group:<id>).
const showButton = (key) => `<button data-show="${key}" title="Показать: встать так, чтобы было видно" aria-label="Показать">${icon("map-pin")}</button>`;
// Строка меню правой кнопки: иконка, подпись, в конце — стрелка подменю (tail).
const menuRow = (attrs, name, text, tail = "") => `<button class="go" ${attrs}>${icon(name)}<span>${esc(text)}</span>${tail}</button>`;
const flyRow = (key, name, text) => menuRow(`data-fly="${key}" aria-haspopup="true" aria-expanded="false"`, name, text, icon("chevron-right"));
const ink = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity });
// Контуры: выделенное, что охват заденет сверх выделенного, подсветка строки меню или группы.
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const INK = { on: ink(cssColor("--ink-selected")), near: ink(cssColor("--ink-selected"), 0.35), hover: ink(cssColor("--ink-hover")) };

export class Editor {
  /** painter.table — текущая раскраска; onChange — перекрасить сцену с новыми правками; onSelect — сменилась главная
   *  выделенная поверхность; describe(вид поверхности) → { text, link, price } — чем покрашено словами (декор Egger, код RAL), цена из каталога, или null.
   *  Деление стен на секции (splits.js): source — данные модели до деления, measure(id) → путь стены или null,
   *  centres(id) → центры фрагментов объекта модели или null (не составной), onSplit(splits) — пересобрать сцену под
   *  новые разрезы и фрагменты (до перекраски); tiling(id, split) — разрез секций стены по плитке (tilecut.cutTiles). */
  constructor({ data, meshes, nav, camera, canvas, painter, onChange, onSelect, describe, toast, source, measure, centres, tiling, onSplit }) {
    Object.assign(this, { data, meshes, nav, camera, canvas, painter, onChange, onSelect, describe, toast, source, measure, centres, tiling, onSplit });
    this.edits = EMPTY;
    this.splits = {}; // разрезы стен { id стены: { cuts, heights } } и фрагменты { id объекта: { pieces } } — часть состояния, как правки
    this.history = []; // состояние до каждой команды (state: правки, разрезы, расстановка) — для «Отменить»; история одна на всё
    this.future = [];
    this.picked = []; // выделенные поверхности; последняя — главная: с неё карточка берёт цвет и подпись
    this.pickLabel = null; // откуда выделение («Фасады: кухня») — заголовок карточки
    this.hover = []; // подсветка строки меню или группы
    this.over = null; // поверхность под курсором или прицелом (track): её выберет клик
    this.pointer = null; // где курсор над холстом: { clientX, clientY, buttons }
    this.seen = ""; // по чему наведение считалось последний раз
    this.tool = null; // включённый режим — «Линейка» или «Разделить»: клики по сцене и отмена идут ему
    this.marked = []; // контур сверх выделения: предмет целиком, пока на нём гизмо, или секции стены в «Разделить»
    // Группа помнит и секции разрезанных стен (и плитки секций — sectionOf их знает), и отделённые фрагменты: при загрузке
    // страницы разрезы ещё не применены, отмена их снимает.
    this.known = (id) => id in source.objects || Boolean(sectionOf(id, source.objects)) || /-piece-\d+$/.test(id) && id.replace(/-piece-\d+$/, "") in source.objects;
    this.groups = loadGroups(this.known);
    this.rows = []; // строки «Выделить» открытого меню
    this.changed = []; // строки «Изменено»
    this.found = []; // найденное поиском
    this.pipette = false;
    this.off = false; // true — клик ничего не выбирает, меню групп не открывается (телефон)
    this.drag = null; // правки на момент начала движения ползунка или выбора цвета
    this.trial = null; // примерка образца из ленты: { changes, edits, table } — видно в сцене, в правки и историю не идёт (tryOn)
    this.raycaster = new THREE.Raycaster();
    this.edges = new Map(); // id → контур поверхности, строится при первом показе
    this.lines = new Map(); // id → линия контура в сцене
    // Фрагменты составной поверхности (меш из несвязанных кусков, pieces.js). Фрагмент под кликом — свойство выделения.
    this.aim = null; // последнее попадание луча (hit): { id, face — номер треугольника }
    this.piece = null; // фрагмент под лучом у единственной выделенной поверхности: { id, k — номер в fragments(id).list }
    this.frags = new WeakMap(); // геометрия → её фрагменты (fragments)
    this.pieceLine = null; // контур фрагмента this.piece; userData — { of: геометрия, k, size: габариты фрагмента }
    this.menu = new Menu($("#ctx"));
    this.menu.onClose = () => this.preview([]);

    let down = null, press = null;
    canvas.addEventListener("pointerdown", (event) => {
      // Нажатие при открытом меню только закрывает его; ПКМ открывает меню на новом месте.
      // far — путь мыши за нажатие: при захваченной мыши курсор стоит на месте, смещения нет, а поворот головы есть.
      down = { x: event.clientX, y: event.clientY, far: 0, swallow: this.menu.open && event.button === 0 };
      clearTimeout(press);
      if (event.pointerType === "touch") press = setTimeout(() => ((down = null), this.context(event)), 500); // долгое нажатие — меню
    });
    canvas.addEventListener("pointermove", (event) => {
      this.pointer = { clientX: event.clientX, clientY: event.clientY, buttons: event.buttons }; // наведение, track
      if (!down) return;
      down.far += Math.hypot(event.movementX || 0, event.movementY || 0);
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) clearTimeout(press);
    });
    canvas.addEventListener("pointerleave", () => (this.pointer = null));
    canvas.addEventListener("pointerup", (event) => {
      clearTimeout(press);
      // Клик — нажатие без хода мыши: с ходом это вращение макета, осмотр протяжкой или поворот головы в ходьбе.
      // Ходьба: мышь свободна — под курсором, как в макете; захвачена — по прицелу.
      const still = down && !down.swallow && down.far < 4 && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 4;
      down = null;
      if (!still || nav.flight) return;
      if (event.button === 2) return this.context(event);
      if (event.button !== 0) return;
      this.click(this.hit(nav.locked ? null : event), event);
    });
    // Esc снимает выделение (в ходьбе клик мимо его не снимает). У открытого меню, гизмо, режима, «Двигать рисунок» и
    // окон поверх сцены (modal — main.js) Esc свой — тогда не трогаем. Занят ли Esc, смотрим в фазе перехвата: до того,
    // как они сменят состояние; снимаем — на всплытии: окно, проглотившее Esc, до него не допустит.
    let taken = true;
    window.addEventListener("keydown", (event) => {
      // Esc при примерке образца снимает только её: выделение остаётся.
      const own = event.target.closest?.("input:not([type=radio], [type=checkbox]), textarea, select, [data-esc-own]"); // у поля и выпадашки Esc свой
      if (event.code === "Escape" && this.trial && !own) {
        this.dropTrial();
        return void (taken = true);
      }
      taken = event.code !== "Escape" || this.off || Boolean(this.tool || this.menu.open || this.mover?.picked || this.shifter?.on || this.modal?.())
        || Boolean(own);
    }, true);
    window.addEventListener("keydown", () => {
      if (!taken && this.picked.length) this.select(null);
      taken = true;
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
      if (event.target.closest?.("input, textarea, select, dialog[open]") || !(event.ctrlKey || event.metaKey) || event.code !== "KeyZ" || this.tiles?.open) return;
      event.preventDefault();
      const target = this.tool ?? this; // у линейки история своя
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

  /** Id поверхности под указателем (event) или под прицелом в центре экрана (null); само попадание — в this.aim. */
  hit(event) {
    const first = this.ray(event);
    this.aim = first ? { id: first.object.userData.gen_id ?? null, face: first.faceIndex } : null;
    return this.aim?.id ?? null;
  }

  /** Первое попадание луча из-под указателя (event) или из прицела (null) в видимую поверхность; this.aim не трогает. */
  ray(event) {
    const rect = this.canvas.getBoundingClientRect();
    const point = event ? new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1) : new THREE.Vector2();
    this.raycaster.setFromCamera(point, this.camera);
    const targets = [...this.meshes.values()].filter((mesh) => mesh.visible);
    return this.raycaster.intersectObjects(targets, false)[0] ?? null;
  }

  /** Наведение, каждый кадр: поверхность, которую выберет клик, — под курсором, при захваченной мыши — под прицелом.
   *  Пересчёт — когда сдвинулись курсор или камера. В режиме («Линейка», «Разделить») наведение своё; при открытом меню,
   *  в перелёте и с зажатой кнопкой (вращение, осмотр, гизмо) его нет. */
  track() {
    const locked = this.nav.locked, pointer = locked ? null : this.pointer;
    const live = !this.off && !this.tool && !this.menu.open && !this.nav.flight && (locked || (pointer && !pointer.buttons));
    const seen = live ? [pointer?.clientX, pointer?.clientY, locked, ...this.camera.matrixWorld.elements].join() : "";
    if (seen === this.seen) return;
    this.seen = seen;
    const id = live ? this.ray(pointer)?.object.userData.gen_id ?? null : null;
    if (id === this.over) return;
    this.over = id;
    this.outline();
  }

  /** Фрагмент под последним лучом у поверхности id: { id, k }, если она составная (фрагментов больше одного); иначе null. */
  spot(id) {
    if (!id || this.aim?.id !== id) return null;
    const { list } = this.fragments(id), k = list.findIndex((triangles) => triangles.includes(this.aim.face));
    return list.length > 1 && k >= 0 ? { id, k } : null;
  }

  /** Фрагменты поверхности: { list — номера треугольников по связным кускам, centres — их центры, мм в осях модели }
   *  (pieces.fragmentsOf). По нынешней геометрии меша; помнятся, пока она та же, как рёбра у edgesOf. */
  fragments(id) {
    const geometry = this.meshes.get(id).geometry;
    if (!this.frags.has(geometry)) this.frags.set(geometry, fragmentsOf(geometry, this.data.objects[id]?.origin));
    return this.frags.get(geometry);
  }

  click(id, event) {
    if (this.off) return; // телефон: поверхности не выбираются
    if (this.mover?.grabbed) return; // нажатие пришлось на ручку гизмо, а не на сцену за ней
    if (this.tool) return this.tool.click(id, event);
    if (this.pipette && this.picked.length && id) {
      const { material, scope, ...look } = this.table[id]; // пипетка: вид указанной поверхности — выделенным
      this.pipette = false;
      this.apply({ ...look, pattern: look.pattern ?? NONE, pin: look.pin ?? null, shift: look.shift ?? null, turn: look.turn ?? null, layout: look.layout ?? null }); // и рисунок с его местом и поворотом, и его отсутствие
    } else if (event?.shiftKey || event?.ctrlKey || event?.metaKey) {
      if (id) this.toggle(id);
    } else if (id || this.nav.mode !== "walk") {
      this.select(id, { piece: this.spot(id) }); // в ходьбе клик мимо (небо за окном) выделение не снимает: снимает Esc
    }
  }

  /** Выделить: ids — id, список или null; add — добавить к выделенному; label — как выделение назвать в карточке;
   *  piece — фрагмент под кликом ({ id, k }, spot): помнится, только когда выделена одна поверхность — его. */
  select(ids, { add = false, label = null, piece = null } = {}) {
    // В группе может лежать стена, которую разрезали, или поверхность удалённого предмета: выделять нечего.
    const list = (ids == null ? [] : [].concat(ids)).filter((id) => id in this.data.objects && !this.mover?.gone.has(id));
    const before = this.picked.length, was = this.picked.join();
    this.picked = add ? [...this.picked.filter((id) => !list.includes(id)), ...list] : list;
    this.piece = this.picked.length === 1 && piece?.id === this.picked[0] ? piece : null;
    this.pickLabel = add && before ? null : label;
    this.pipette = false;
    if (this.picked.join() !== was) this.dropTrial(); // примерка — про прежнее выделение
    this.mover?.follow(); // гизмо держится, пока выделение — внутри его предмета
    this.sync();
    this.onSelect?.(this.selected);
  }

  toggle(id) {
    this.picked.includes(id) ? this.select(this.picked.filter((other) => other !== id)) : this.select(id, { add: true });
  }

  /** Скрыть поверхности одной записью списка «Скрыто» (hide.js): подпись — label, иначе по поверхностям. Выделение
   *  снимается, с ним и гизмо: над пустотой не висит. */
  hide(ids, label = null) {
    if (!ids.length) return;
    this.hider.hide(caption(ids, this.data.objects, label), ids);
    this.select(null);
  }

  /** «Переместить»: гизмо на предмете выделения (G — сдвиг, R — поворот; повтор убирает). Отказ — тостом. */
  move(mode = "translate") {
    const why = this.mover.start(this.picked, mode);
    if (why) this.toast(why);
  }

  /** «Удалить»: предметы поверхностей ids уходят из этого варианта квартиры (mover.remove) — без вопроса: есть отмена
   *  и список «Удалено». Отказ (заперто, коробка) — тостом. */
  remove(ids = this.picked) {
    const { remove = [] } = this.mover.can(ids), why = this.mover.remove(ids);
    if (why || remove.length) this.toast(why || `Удалено: ${remove.length === 1 ? this.data.objects[remove[0]].label : `предметов — ${remove.length}`} · Ctrl+Z — вернуть`);
  }

  /** «Замок»: запереть или отпереть предметы поверхностей ids. Отказ (коробка) — тостом. */
  lock(ids = this.picked) {
    const why = this.mover.toggleLock(ids);
    if (why) this.toast(why);
  }

  /** H и «Скрыть» в карточке: всё выделение; подпись — откуда оно («Фасады: кухня»), иначе по поверхностям. */
  hidePicked() {
    this.hide(this.picked, this.pickLabel);
  }

  /** ПКМ или долгое нажатие: меню поверхности под указателем (в ходьбе с захваченной мышью — под прицелом). Невыделенная
   *  сначала выделяется — меню и карточка про одно и то же; в режиме («Линейка», «Разделить») выделение не трогаем:
   *  оно выключило бы режим, а «Скрыть» из меню нужно и там. */
  context(event) {
    if (this.off) return;
    const locked = this.nav.locked;
    const id = this.hit(locked ? null : event);
    if (!id) return this.menu.close();
    if (locked) document.exitPointerLock();
    // С Shift / Ctrl — добавить к выделению, как клик; строки «Выделить» такого меню тоже добавляют (button).
    this.menuAdd = !this.tool && Boolean(event.shiftKey || event.ctrlKey || event.metaKey);
    if (!this.tool && !this.picked.includes(id)) this.select(id, { add: this.menuAdd, piece: this.spot(id) });
    const rect = this.canvas.getBoundingClientRect();
    this.menuId = id;
    this.menu.show(locked ? rect.width / 2 : event.clientX - rect.left, locked ? rect.height / 2 : event.clientY - rect.top, this.menuHtml(id));
  }

  /** Над чем действует меню: всё выделение, если поверхность в нём, иначе она одна (меню открыто в режиме). */
  members(id) {
    return this.picked.includes(id) ? this.picked : [id];
  }

  /** Меню поверхности: действия строками с иконками, «Выделить» и «В группу» — подменю (панели внутри меню, menu.js). */
  menuHtml(id) {
    this.rows = [...autoGroups(id, this.data, this.table), ...groupsOf(this.groups, id).map((group) => ({ label: `◆ ${group.label}`, ids: this.present(group) }))];
    const row = (r, i) => `<div class="ctx-row"><button class="go" data-sel="${i}" title="${esc(r.title ?? (this.menuAdd ? "Добавить к выделению" : "Выделить; Shift — добавить к выделению"))}"><span>${esc(r.label)}</span><small>${r.ids.length}</small></button>`
      + `<button class="ctx-add" data-sel-add="${i}" title="Добавить к выделению" aria-label="Добавить к выделению">${icon("plus")}</button></div>`;
    const members = this.members(id), can = this.mover?.can(members) ?? {}, unit = this.mover?.unit(id) ?? [id], key = (name) => `<kbd>${name}</kbd>`;
    const checks = this.groups.map((group) => menuRow(`data-gtoggle="${group.id}" aria-pressed="${members.every((other) => group.ids.includes(other))}"`, "check", group.label)).join("");
    return `<div class="ctx-head">${esc(this.data.objects[id].label)}</div>`
      // «Переместить», «Замок» и «Удалить» — про предмет целиком и только у мебели: у стены таких строк нет
      + (can.lock ? menuRow(`data-ctx="move" title="${esc(can.note || "Гизмо на предмете: сдвиг, R — поворот")}"${can.move ? "" : " disabled"}`, "move", "Переместить", key("G")) : "")
      // «Скрыть» — всё выделение; «Скрыть предмет» — корпус со всеми деталями
      + menuRow('data-ctx="hide" title="Убрать из сцены; вернуть — «Вид» → «Скрыто»"', "eye-off", members.length > 1 ? `Скрыть выделенное: ${members.length}` : "Скрыть", key("H"))
      + (unit.length > 1 ? menuRow(`data-ctx="hide-unit" title="Корпус со всеми деталями: поверхностей ${unit.length}"`, "eye-off", "Скрыть предмет") : "")
      + (can.lock ? menuRow('data-ctx="lock" title="Запертый предмет не сдвинуть и не удалить"', can.locked ? "lock-open" : "lock", can.locked ? "Снять замок" : "Запереть", key("L")) : "")
      + (can.lock ? menuRow(`data-ctx="remove" title="${can.remove.length ? "Убрать предмет из этого варианта квартиры; вернуть — Ctrl+Z или список «Удалено»" : "Заперто — сними замок: L"}"${can.remove.length ? "" : " disabled"}`,
                            "trash-2", can.remove.length > 1 ? `Удалить предметы: ${can.remove.length}` : "Удалить", key("Del")) : "")
      + (!this.tool && this.tiles?.can(id) ? menuRow('data-ctx="tiles" title="Плитка и доска на выделенных стенах и полах: размер, шов, схема, угол, подрезка, нарезка на части и по плитке, смета"', "grid-3x3", "Раскладка") : "")
      + "<hr>" + (this.rows.length ? flyRow("sel", "square-dashed-mouse-pointer", "Выделить") : "") + flyRow("group", "group", "В группу")
      + `<div class="ctx-fly" data-fly-of="sel" hidden>${this.rows.map(row).join("")}</div>`
      + `<div class="ctx-fly" data-fly-of="group" hidden><div class="ctx-note">${members.length > 1 ? `Выделенное: ${members.length}` : "Эта поверхность"}</div>`
      + `${checks}${menuRow('data-ctx="group"', "plus", "Новая группа")}</div>`;
  }

  preview(ids) {
    this.hover = ids;
    this.outline();
  }

  /** Контур сверх выделения: все поверхности предмета с гизмо или секции стены в «Разделить». */
  mark(ids) {
    this.marked = ids;
    this.outline();
  }

  /** Контуры в сцене: выделенное — ярко, что охват «В комнате» / «Везде» заденет сверх него — тускло, подсветка — голубым.
   *  Есть фрагмент под кликом — ярко он, а поверхность целиком тускло. */
  outline() {
    const want = new Map();
    if (this.picked.length && this.scope !== "object") {
      for (const { ids } of targets(this.table, this.data, this.picked, this.scope)) for (const id of ids) want.set(id, INK.near);
    }
    for (const id of this.picked) want.set(id, id === this.piece?.id ? INK.near : INK.on);
    for (const id of this.marked) want.set(id, INK.on);
    if (this.over && !want.has(this.over)) want.set(this.over, INK.hover); // наведение (track): у выделенной контур уже есть
    for (const id of this.hover) want.set(id, INK.hover);
    // У скрытой контура нет: линия — ребёнок меша, а слой меша дети не наследуют, она осталась бы висеть в пустоте.
    for (const id of want.keys()) if (this.hider?.has(id) || this.mover?.gone.has(id)) want.delete(id);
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
    this.outlinePiece();
  }

  /** Контур фрагмента this.piece — своя линия, ребёнок меша поверхности; заодно его габариты (в осях поверхности, как
   *  sizeOf). Сменился фрагмент или меш — прежняя линия снимается и освобождается. */
  outlinePiece() {
    const { id, k } = this.piece ?? {}, mesh = this.hider?.has(id) || this.mover?.gone.has(id) ? null : this.meshes.get(id), line = this.pieceLine; // скрытая и удалённая — без контура
    if (mesh && line?.parent === mesh && line.userData.of === mesh.geometry && line.userData.k === k) return;
    line?.removeFromParent();
    line?.geometry.dispose();
    this.pieceLine = null;
    if (!mesh) return;
    const geometry = mesh.geometry, { position } = extract({ position: geometry.attributes.position.array, index: geometry.index?.array ?? null }, this.fragments(id).list[k]);
    const points = Array.from({ length: position.length / 3 }, (_, i) => [position[3 * i], position[3 * i + 1], position[3 * i + 2]]);
    const shape = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(position, 3));
    this.pieceLine = Object.assign(new THREE.LineSegments(new THREE.EdgesGeometry(shape, 30), INK.on), { renderOrder: 999, userData: { of: geometry, k, size: boxCaption(points) } });
    mesh.add(this.pieceLine);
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

  /** Набор мешей сменился (стену разрезали или склеили, фрагмент отделили или присоединили): убрать контуры и выделение
   *  поверхностей, которых больше нет, и контуры прежней геометрии (у объекта с фрагментами меш тот же, геометрия —
   *  остаток); фрагмент под кликом забывается — номера фрагментов у новой геометрии другие. */
  forget() {
    for (const [id, line] of this.lines) {
      const mesh = this.meshes.get(id);
      if (line.parent !== mesh || line.geometry.userData.of !== mesh.geometry) (line.removeFromParent(), this.lines.delete(id));
    }
    const here = (id) => this.meshes.has(id);
    for (const [id, edges] of this.edges) if (!here(id)) (edges.dispose(), this.edges.delete(id)); // рёбра исчезнувших поверхностей: плиток — тысячи
    Object.assign(this, { picked: this.picked.filter(here), piece: null, hover: this.hover.filter(here), marked: this.marked.filter(here),
                          over: null, seen: "" }); // наведение пересчитается на следующем кадре
  }

  /** Что помнит отмена: правки и разрезы — свои, расстановка и удалённое — у «Перестановки» (mover.js). */
  get state() {
    return { edits: this.edits, splits: this.splits, moves: this.mover?.moves ?? {}, removed: this.mover?.removed ?? [] };
  }

  /** Команда «Перестановки» (mover.commit): запомнить состояние до неё. */
  record() {
    this.history.push(this.state);
    this.future = [];
  }

  /** Покраска, которую видно в сцене: правки и поверх них примерка образца. Сохранения, наборы и пакеты берут edits. */
  get shown() {
    return this.trial?.edits ?? this.edits;
  }

  /** Раскраска без примерки: с неё считаются охват, «Изменено» и поля карточки. */
  get table() {
    return this.trial?.table ?? this.painter.table;
  }

  /** Примерка образца из ленты: выделенное в выбранном охвате показывает changes (как у apply), но правки, история и
   *  сохранения прежние. «Применить» — applyTrial, снять — dropTrial (Esc, Ctrl+Z, смена выделения, любая команда). */
  tryOn(changes) {
    if (!this.picked.length) return this.dropTrial();
    // Поворот, заданный во время примерки (turn), держится, пока она идёт: другой образец примеряется так же повёрнутым.
    if (this.trial && "turn" in this.trial.changes && !("turn" in changes)) changes = { ...changes, turn: this.trial.changes.turn };
    const table = this.table;
    this.trial = { changes, table, edits: recolor(this.edits, table, this.data, this.picked, this.scope, changes) };
    this.onChange();
    this.sync();
    this.onTrial?.(this.trial);
  }

  /** «Применить» примерку: одна команда, как клик по образцу при «Применять сразу». */
  applyTrial() {
    const trial = this.trial;
    if (!trial) return false;
    this.trial = null;
    this.commit(trial.edits);
    this.onTrial?.(null);
    return true;
  }

  /** Снять примерку: сцена — как по правкам. repaint = false — перекрасит тот, кто позвал (set, live, select). */
  dropTrial(repaint = true) {
    if (!this.trial) return;
    this.trial = null;
    if (repaint) {
      this.onChange();
      this.sync();
    }
    this.onTrial?.(null);
  }

  /** Новая команда: запомнить прежнее состояние для отмены, перекрасить. */
  commit(edits, before = this.edits, splits = this.splits) {
    this.history.push({ ...this.state, edits: before });
    this.future = [];
    this.set(edits, splits);
  }

  /** Правки и разрезы стен целиком; сменились разрезы — сначала сцена пересобирается под них, потом красится. */
  set(edits, splits = this.splits) {
    this.dropTrial(false); // перекрасит onChange ниже
    if (JSON.stringify(splits) !== JSON.stringify(this.splits)) {
      this.splits = splits;
      this.onSplit(splits);
    }
    this.edits = edits;
    this.drag = null;
    this.onChange();
    this.sync();
  }

  /** Шаг отмены или возврата: расстановка — первой, правки — следом: onChange уходит один раз, уже с обоими. */
  back(step) {
    this.mover?.show(step.moves, step.removed);
    this.set(step.edits, step.splits);
  }

  undo() {
    if (this.trial) return this.dropTrial(); // Ctrl+Z при примерке — снять её, правки не трогать
    if (!this.history.length) return;
    this.future.push(this.state);
    this.back(this.history.pop());
  }

  redo() {
    if (!this.future.length) return;
    this.history.push(this.state);
    this.back(this.future.pop());
  }

  /** Новая команда: разрезы стены id целиком — { cuts, heights, spans, tiles }; null — убрать. Негодное отбрасывается
   *  (splits.clean), секции и плитки наследуют отделку прежних (splits.inherit); keep — id прежних секций, чья отделка
   *  остаётся при объединении. Записи разреза по плитке (tiles) пересаживаются в свои секции под новые линии
   *  (splits.reseat: что в split.tiles — не важно); exact — записи в split окончательные, как есть (окно «Раскладка»).
   *  Вернуть false, если разрез после очистки остался прежним или от стены отделены фрагменты: стена — либо разрезы, либо
   *  фрагменты (составные стены есть: hall-wall-w-1 — пять кусков), иначе запись фрагментов стёрлась бы.
   *  Так же режется пол (id — пол, место — от западного и южного края его габарита). У пола ещё отказ: после правки
   *  какая-то часть осталась бы без пола (splits.hollow) — пустая часть появляется и от удаления линии, поэтому страж
   *  стоит здесь, а не только там, где линию ставят; очистка (clean) такой разрез сняла бы целиком, молча. */
  splitWall(id, split, keep = [], exact = false) {
    if (this.splits[id]?.pieces) return false;
    const before = this.splits[id], size = this.measure(id); // ключи прежних секций — по разрезу, а не по сцене: в протяжке сцена показывает черновик
    const keys = Object.fromEntries(Object.entries(before ? sectionIds(id, before, this.source.objects) : {}).map(([key, section]) => [section, key]));
    const wanted = split && !exact && before?.tiles ? reseat(before, split, size, keep.map((part) => keys[homeOf(part) ?? part]).filter((key) => key !== undefined)) : split;
    if (wanted && hollow(size, size?.geometry, wanted).length) return (this.toast?.("Так часть пола осталась бы без пола — линии не тронуты"), false);
    const after = wanted ? clean({ [id]: wanted }, this.source.objects, this.measure, undefined, this.tiling).splits[id] : undefined;
    if (JSON.stringify(after) === JSON.stringify(before)) return false;
    const { [id]: _was, ...rest } = this.splits;
    const assign = inherit(this.edits.assign, id, before, after, size, this.source.objects, keep, this.tiling);
    this.commit({ materials: this.worn(assign), assign }, this.edits, after ? { ...rest, [id]: after } : rest);
    // Секция, которая по плитке больше не режется (выросла за предел, осталась одна плитка), — снова одна поверхность.
    if ((wanted?.tiles?.length ?? 0) > (after?.tiles?.length ?? 0)) this.toast?.("Часть больше не режется по плитке — плитки собраны в одну поверхность");
    return true;
  }

  /** Что «Сбросить» оставляет из разрезов: записи отделённых фрагментов. Разрезы стен без покраски ничего не меняют и
   *  уходят; фрагмент отделяют и чтобы скрыть или измерить — он остаётся, в отделке объекта. */
  kept() {
    return Object.fromEntries(Object.entries(this.splits).filter(([, split]) => split.pieces));
  }

  /** Правки материалов при новых назначениях assign: копия материала, которую носили только ушедшие поверхности (секции,
   *  присоединённый фрагмент), уходит вместе с ними; правки материалов на месте остаются. */
  worn(assign) {
    const was = new Set(Object.values(this.edits.assign)), used = new Set(Object.values(assign));
    return Object.fromEntries(Object.entries(this.edits.materials).filter(([name]) => used.has(name) || !was.has(name)));
  }

  /** «Отделить»: фрагмент под кликом (this.piece) становится поверхностью <объект>-piece-N одной командой. N — наименьший
   *  свободный, запись — его центр (splits[объект].pieces); не прошла splits.clean — отказ. Правка объекта копируется
   *  фрагменту: в момент отделения он выглядит как объект. Выделение переходит на фрагмент. */
  detach() {
    const { id, k } = this.piece ?? {};
    if (!id) return;
    const record = this.splits[id]?.pieces ?? {}, n = free(id, record, this.source.objects);
    const pieces = { ...record, [n]: this.fragments(id).centres[k] };
    const after = clean({ [id]: { pieces } }, this.source.objects, this.measure, this.centres).splits[id];
    if (!after?.pieces?.[n]) return this.toast?.("Этот фрагмент отделить нельзя");
    const piece = pieceId(id, n), assign = id in this.edits.assign ? { ...this.edits.assign, [piece]: this.edits.assign[id] } : this.edits.assign;
    this.commit({ ...this.edits, assign }, this.edits, { ...this.splits, [id]: after });
    this.select(piece);
  }

  /** «Присоединить»: выделенный фрагмент возвращается в объект одной командой — запись уходит (последняя — с ключом
   *  объекта), его правка и копия материала без носителей тоже. Скрытый фрагмент показывается (строка «Скрыто» остаётся):
   *  иначе следующее «Отделить» с тем же номером спрятало бы новый кусок сразу. Выделение переходит на объект. */
  attach() {
    const piece = this.selected, owner = ownerOf(piece, this.data.pieces);
    if (!owner) return;
    const { [owner.n]: _gone, ...pieces } = this.splits[owner.object].pieces, { [owner.object]: _was, ...rest } = this.splits;
    const { [piece]: _drop, ...assign } = this.edits.assign;
    this.commit({ materials: this.worn(assign), assign }, this.edits, Object.keys(pieces).length ? { ...this.splits, [owner.object]: { pieces } } : rest);
    if (this.hider?.has(piece)) this.hider.reveal(piece);
    this.select(owner.object);
  }

  /** Что сделает «Объединить»: выделено несколько секций одной стены → { wall, split } — стена и её разрезы после
   *  объединения (splits.join; undefined — объединять нечего); иначе null. */
  joint() {
    const walls = new Set(this.picked.map((id) => wallOf(id, this.data.parts))), [wall] = walls;
    if (this.picked.length < 2 || walls.size !== 1 || !wall || this.picked.some((id) => homeOf(id))) return null; // плитки не объединяют
    const keys = Object.fromEntries(Object.entries(this.data.parts[wall]).map(([key, id]) => [id, key]));
    return { wall, split: join(this.splits[wall], this.picked.map((id) => keys[id])) };
  }

  /** «Объединить»: разрезы между выделенными секциями стены уходят одной командой. Каждая слитая секция берёт отделку
   *  той из своих выделенных, что выбрана последней; та, куда вошла главная, остаётся выделенной. */
  joinPicked() {
    const { wall, split } = this.joint() ?? {}, main = this.selected;
    if (split === undefined) return;
    const size = this.measure(wall), form = shape(this.splits[wall], size); // у пола с наклонными линиями ячейки — четырёхугольники
    const middle = form.mid(form.cells.find((cell) => this.data.parts[wall][cell.key] === main));
    if (!this.splitWall(wall, split, [...this.picked].reverse())) return; // победители — с последней выбранной
    const now = cellAt(this.splits[wall], middle, size); // куда попала середина главной
    const merged = this.data.parts[wall]?.[now?.key] ?? wall;
    this.select(this.data.tiles[merged] ?? merged); // слитая секция разрезана по плитке — выделены её плитки
  }

  /** Покрасить выделенное в выбранном охвате: { color?, roughness?, pattern? } или все свойства образца. */
  apply(changes) {
    if (this.picked.length) this.commit(recolor(this.edits, this.table, this.data, this.picked, this.scope, changes));
  }

  /** Повернуть рисунок выделенного в выбранном охвате: turn — градусы (0, 90 — против часовой, 180, −90 — по часовой)
   *  или { by } — довернуть на столько от нынешнего у каждого материала (клавиши [ и ]). Рисунок у плитки, отрезанной
   *  «Раскладкой», поворачивается в её ячейке. При примерке образца поворот идёт в неё: «Применить» берёт образец уже
   *  повёрнутым. Вернуть false, если поворачивать нечего (рисунка нет). */
  turn(turn) {
    if (!this.picked.length) return false;
    if (this.trial) {
      const was = this.trial.changes.turn, by = turn && typeof turn === "object";
      this.tryOn({ ...this.trial.changes, turn: !by ? turn : was && typeof was === "object" ? { by: was.by + turn.by } : was != null ? quarter(was + turn.by) : turn });
      return true;
    }
    const edits = recolor(this.edits, this.table, this.data, this.picked, this.scope, { turn });
    if (JSON.stringify(edits) === JSON.stringify(this.edits)) return false;
    this.commit(edits);
    return true;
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
    if (el.name === "scope") return this.trial ? this.tryOn(this.trial.changes) : this.sync(); // примерка — в новом охвате
    if (!this.picked.length) return;
    if (el.name === "pin") return done ? this.apply({ pin: el.value || null }) : undefined; // "" — «как есть»
    if (el.name === "turn") return done ? this.turn(Number(el.value)) : undefined;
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
    this.drag ??= { edits: this.edits, table: this.table }; // база протяжки — правки без примерки
    this.dropTrial(false); // перекрасит onChange ниже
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
      this.select(row.ids, { add: add || Boolean(d.selAdd) || this.menuAdd, label: row.label.replace(/^◆ /, "") });
      this.menu.close();
    } else if (d.ctx === "move") {
      this.menu.close();
      if (!this.picked.includes(this.menuId)) this.select(this.menuId); // меню открыто в режиме: гизмо держится за выделение
      this.move();
    } else if (d.ctx === "lock" || d.ctx === "remove") {
      const members = this.members(this.menuId);
      this.menu.close();
      d.ctx === "lock" ? this.lock(members) : this.remove(members);
    } else if (d.ctx === "hide") {
      const members = this.members(this.menuId);
      this.menu.close();
      this.hide(members, members === this.picked ? this.pickLabel : null);
    } else if (d.ctx === "tiles") {
      this.menu.close();
      const all = this.picked.includes(this.menuId) && this.tiles.can(this.picked); // меню открыто на выделении из стен и полов — окно на всех
      if (!all) this.select(this.menuId);
      this.tiles.show(all ? this.picked : this.menuId);
    } else if (d.ctx === "hide-unit") {
      this.menu.close();
      this.hide(this.mover.unit(this.menuId));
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
    else if (d.ed === "shift") (this.mover?.pick(null), this.shifter.toggle()); // рисунок и гизмо ловят одно и то же нажатие
    else if (d.ed === "move") this.mover.picked ? this.mover.pick(null) : this.move();
    else if (d.ed === "lock") this.lock();
    else if (d.ed === "remove") this.remove();
    else if (d.ed === "close") this.select(null);
    else if (d.ed === "hide") this.hidePicked();
    else if (d.ed === "unhide") this.hider.reveal(this.selected);
    else if (d.ed === "group") this.newGroup(this.picked);
    else if (d.ed === "findall") this.select(this.found, { add, label: `«${$("#find").value.trim()}»` });
    else if (d.ed === "pipette") {
      this.pipette = !this.pipette;
      this.sync();
    } else if (d.ed === "revert") {
      if (this.picked.length) this.commit(revert(this.edits, this.table, this.picked));
    } else if (d.ed === "reset") this.commit(EMPTY, this.edits, this.kept()); // правки и разрезы стен; отделённые фрагменты остаются
    else if (d.ed === "save") this.download();
    else if (d.ed === "tiles") (this.shifter?.toggle(false), this.mover?.pick(null), this.tiles.show(this.picked)); // окно «Раскладка» (tiler.js): все выделенные стены и полы
    else if (d.ed === "split") (this.shifter?.toggle(false), this.cutter.start(this.selected)); // снимает выделение, с ним и гизмо
    else if (d.ed === "join") this.joinPicked();
    else if (d.ed === "detach") this.detach();
    else if (d.ed === "attach") this.attach();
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
    const variant = exportVariant(this.table, this.data, name);
    const link = Object.assign(document.createElement("a"), { download: `${name}.json`, href: URL.createObjectURL(new Blob([JSON.stringify(variant, null, 1) + "\n"], { type: "application/json" })) });
    link.click();
    URL.revokeObjectURL(link.href);
  }

  /** Привести карточку, списки и контуры в соответствие с выделением и правками; except — поле, которое сейчас правят руками. */
  sync(except) {
    const table = this.table, objects = this.data.objects, label = (id) => objects[id].label;
    const count = Object.keys(this.edits.materials).length + Object.keys(this.edits.assign).length;
    // Список правок: строка на правку (правленый материал), клик выделяет все её поверхности.
    this.changed = overrides(this.edits, table).sort((a, b) => label(a.ids[0]).localeCompare(label(b.ids[0]), "ru"));
    $("#edCount").textContent = this.changed.length + Object.keys(this.mover?.moves ?? {}).length + (this.mover?.removed.length ?? 0) || "";
    $("#edChanged").hidden = !this.changed.length;
    $("#edChangedCount").textContent = this.changed.length;
    $("#edChangedList").innerHTML = this.changed.map(({ material, ids }, i) => `<div class="g-row"><button class="go" data-changed="${i}" title="${esc(material)}">`
      + `<span class="dot" style="background:${table[ids[0]].color}"></span><span>${esc(label(ids[0]))}${ids.length > 1 ? ` <small>и ещё ${ids.length - 1}</small>` : ""}</span></button>`
      + `${showButton(`changed:${i}`)}</div>`).join("");
    $("[data-ed=reset]").disabled = !count && Object.keys(this.splits).length === Object.keys(this.kept()).length;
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
      const LIST = 200; // строк в списке: плиток в выделении бывают тысячи
      $("#edPartList").innerHTML = picked.slice(-LIST).map((id) => `<div class="g-row"><button class="go" data-pick="${esc(id)}" title="Выделить только её">`
        + `<span class="dot" style="background:${table[id].color}"></span><span>${esc(label(id))}</span></button><button data-unpick="${esc(id)}" title="Убрать из выделения">✕</button></div>`).join("")
        + (picked.length > LIST ? `<div class="g-row quiet">…и ещё ${picked.length - LIST}</div>` : "");
    }
    const materials = new Set(picked.map((id) => table[id].material)), colors = new Set(picked.map((id) => table[id].color));
    const named = colors.size === 1 ? this.describe?.(entry) : null;
    $("#edSub").innerHTML = esc(materials.size === 1 ? entry.material : `${materials.size} ${plural(materials.size, "материал", "материала", "материалов")}`)
      + (colors.size > 1 ? " · цвета разные, в полях — последней выбранной" : "")
      + (!named ? "" : named.link ? ` · <a href="${esc(named.link)}" target="_blank" rel="noopener" title="Откуда цвет или декор">${esc(named.text)} ↗</a>` : ` · ${esc(named.text)}`)
      + (named?.price ? ` · ${esc(named.price)}` : "")
      + (!many && entry.layout ? ` · раскладка: ${esc(tileCaption(entry.layout))}` : !many && entry.pattern ? ` · рисунок ${esc(entry.pattern)}` : "");
    // Габариты главной поверхности и, если она часть предмета (корпус с деталями), предмета целиком.
    const own = sizeOf(this.meshes, [main]), unit = this.mover?.unit(main) ?? [main], whole = unit.length > 1 ? sizeOf(this.meshes, unit) : "";
    $("#edSize").textContent = own ? `Габариты: ${own}${whole && whole !== own ? ` · предмет целиком ${whole}` : ""}` : "";
    // Составная поверхность (меш из несвязанных кусков): сколько в ней фрагментов, у фрагмента под кликом — его габариты.
    const frags = !many && this.meshes.has(main) ? this.fragments(main) : null, pieces = frags?.list.length ?? 0;
    $("#edPiece").hidden = pieces < 2;
    $("#edPieceText").textContent = this.pieceLine ? `Фрагмент: ${this.pieceLine.userData.size} · всего ${pieces}` : `Фрагментов: ${pieces}`;
    // «Отделить» — у фрагмента под кликом: не последнего в остатке, с единственным центром в радиусе опознания; стена —
    // либо секции, либо фрагменты. «Присоединить» — у отделённого фрагмента.
    const k = this.piece?.k;
    $("[data-ed=detach]").hidden = !(this.piece && !(main in this.data.parts) && !wallOf(main, this.data.parts) && pieces > 1 && locate(frags.centres, frags.centres[k]) === k);
    $("[data-ed=attach]").hidden = many || !ownerOf(main, this.data.pieces);
    // Скрытая (выбрана поиском или строкой списка): «Скрыта» и «Показать», «Скрыть» в ряду действий неактивна.
    const hidden = Boolean(this.hider?.has(main));
    $("#edHidden").hidden = !hidden;
    $("[data-ed=hide]").disabled = hidden;
    // Ряд действий: «Переместить» и «Замок» — про предметы выделения (mover.can); неприменимое — серым, с причиной.
    const can = this.mover?.can(picked) ?? {}, moving = Boolean(this.mover?.picked);
    Object.assign($("[data-ed=move]"), { disabled: !can.move, title: can.note || (moving ? "Убрать гизмо — G или Esc" : "Переместить предмет: гизмо на нём — G, поворот — R") });
    $("[data-ed=move]").classList.toggle("on", moving);
    $("[data-ed=move]").setAttribute("aria-pressed", String(moving));
    Object.assign($("[data-ed=lock]"), { disabled: !can.lock,
      title: !can.lock ? can.note || "Замок есть только у мебели" : can.locked ? "Заперто: не сдвинуть и не удалить. Снять замок — L" : "Запереть, чтобы не сдвинуть и не удалить случайно, — L" });
    $("[data-ed=lock]").setAttribute("aria-pressed", String(Boolean(can.locked)));
    $("[data-ed=lock] use").setAttribute("href", can.lock && !can.locked ? "../icons.svg#i-lock-open" : "../icons.svg#i-lock");
    Object.assign($("[data-ed=remove]"), { disabled: !can.remove?.length,
      title: can.remove?.length ? "Удалить предмет из этого варианта квартиры — Del. Вернуть — Ctrl+Z или список «Удалено»" : can.note || (can.lock ? "Заперто — сними замок: L" : "Удаляется только мебель") });
    // Охват с числами: сколько поверхностей покрасится.
    $("#edScopeOne").textContent = many ? "Выделено" : "Поверхность";
    for (const el of document.querySelectorAll("[data-count]")) {
      el.textContent = targets(table, this.data, picked, el.dataset.count).reduce((sum, { ids }) => sum + ids.length, 0);
    }
    if (except !== "edColor") $("#edColor").value = entry.color;
    if (except !== "edHex") $("#edHex").value = entry.color;
    if (except !== "edRough") $("#edRough").value = entry.roughness ?? DEFAULT.roughness;
    // Где и как лежит рисунок — у главной выделенной, если рисунок у неё есть: поворот четвертями оборота, привязка к
    // краю или центру поверхности и сдвиг в мм. У раскладки плитки места рисунка нет (начало — в ней самой): остаётся
    // поворот рисунка в ячейке, если он там есть (layout.face). Поворот — по тому, что видно в сцене: с примеркой.
    const seen = this.painter.table?.[main] ?? entry, places = Boolean(entry.pattern) && !entry.layout, spins = seen.layout ? Boolean(seen.layout.face) : Boolean(seen.pattern);
    $("#edPlace").hidden = !(places || spins);
    $("#edPlaceTitle").textContent = places ? "Рисунок: поворот, привязка и сдвиг, мм" : "Рисунок в плитке: поворот";
    $("#edTurn").hidden = !spins;
    $("#edPin").hidden = $("#edShift").hidden = !places;
    for (const radio of document.querySelectorAll("input[name=turn]")) radio.checked = Number(radio.value) === quarter(seen.turn);
    for (const radio of document.querySelectorAll("input[name=pin]")) radio.checked = radio.value === (entry.pin ?? "");
    if (except !== "edShiftX") $("#edShiftX").value = entry.shift?.[0] ?? 0;
    if (except !== "edShiftY") $("#edShiftY").value = entry.shift?.[1] ?? 0;
    $("[data-ed=unshift]").disabled = !entry.shift;
    $("[data-ed=shift]").setAttribute("aria-pressed", String(Boolean(this.shifter?.on)));
    $("[data-ed=shift]").classList.toggle("on", Boolean(this.shifter?.on));
    $("[data-ed=bare]").disabled = !picked.some((id) => table[id].pattern);
    // «Разделить» — у одной стены или её секции, если стена делится и фрагментов от неё не отделяли; только с мышью:
    // линию разреза ведут курсором.
    $("[data-ed=split]").hidden = many || !FINE || main in this.data.pieces || !this.measure(wallOf(main, this.data.parts) ?? main);
    // «Раскладка» — плитка на стенах (секциях) и полах: выделение целиком из них; окно tiler.js.
    $("[data-ed=tiles]").hidden = !FINE || !this.tiles?.can(picked);
    // «Объединить» — у нескольких секций одной стены; неактивна, если между выделенными нечего убирать.
    const joint = this.joint();
    Object.assign($("[data-ed=join]"), { hidden: !joint, disabled: !joint || joint.split === undefined });
    $("[data-ed=pipette]").classList.toggle("on", this.pipette);
    $("[data-ed=revert]").disabled = !picked.some((id) => id in this.edits.assign || table[id].material in this.edits.materials);
    $("#edHint").textContent = this.pipette ? "Укажи поверхность, с которой взять материал."
      : moving ? "Тяни стрелку — вдоль оси, квадрат — по полу, кольцо — поворот. Shift — без шага 10 мм и 5°. Esc — убрать гизмо."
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
