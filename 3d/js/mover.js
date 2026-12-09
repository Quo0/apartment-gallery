// Перестановка: предметы двигают и вращают гизмо. Режима нет: гизмо включает действие «Переместить» (G — сдвиг,
// R — поворот) на предмете выделенной поверхности — корне связки «корпус → детали», как в Blender, — и держится, пока
// выделение внутри этого предмета. Положения — слой moves поверх модели (moves.js): лежит в состоянии рядом с пресетами
// комнат и правками отделки, поэтому попадает в чекпоинты, ссылку и файл экспорта; отмена — общая, у редактора.
// Замки приходят из модели (plan.locks → apartment.json); свой замок пользователя поверх них живёт в браузере (locks).
// «Удалить» — предмет уходит из этого варианта квартиры: список removed лежит в состоянии рядом с moves и откатывается
// той же отменой; меши удалённого — на слое скрытого (hide.js): ни кадр, ни луч их не видят.
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { caption, clean, cleanRemoved, locked, lockNote, movable, offset, pose, rootOf, same, toModel, toThree } from "./moves.js";
import { key } from "./object.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const STEP = { move: 0.01, turn: THREE.MathUtils.degToRad(5) }; // шаг гизмо: 10 мм и 5°; с Shift — без шага
const FIELDS = ["#mvX", "#mvY", "#mvZ"];
const KEY = key("apartment-3d-locks"); // у каждого объекта свои замки (web/3d/js/object.js)

function loadLocks() {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(KEY) ?? "{}")).filter(([, on]) => typeof on === "boolean"));
  } catch {
    return {};
  }
}

export class Mover {
  /** editor — редактор: его выделение решает, чей предмет двигать; он же рисует контуры и держит историю отмены;
   *  onChange — положения поменяла команда пользователя (не загрузка состояния и не отмена). */
  constructor({ data, meshes, scene, camera, canvas, nav, editor, onChange }) {
    Object.assign(this, { data, meshes, nav, editor, onChange });
    this.removed = []; // удалённые предметы — id корней связок, по алфавиту
    this.index();
    this.moves = {};
    this.shifted = new Set(); // меши сдвинутых предметов: фото на них не проецируется
    this.picked = null; // предмет с гизмо — id корня связки
    this.locks = loadLocks(); // свои замки { id корня: true — заперт, false — отперт }; нет записи — как в модели
    this.mode = "translate";
    this.all = false; // «Все оси»: ещё высота и наклоны

    // Клик по ручке гизмо — не клик по сцене за ней: редактор его не получит. Слушатель стоит до гизмо.
    this.grabbed = false;
    canvas.addEventListener("pointerdown", () => (this.grabbed = false));
    this.gizmo = new TransformControls(camera, canvas);
    this.gizmo.enabled = false;
    this.gizmo.setSpace("world");
    this.snap(true);
    this.tune();
    scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener("mouseDown", () => (this.grabbed = true));
    this.gizmo.addEventListener("mouseUp", () => setTimeout(() => (this.grabbed = false)));
    this.gizmo.addEventListener("dragging-changed", (event) => {
      nav.orbit.enabled = !event.value && nav.mode === "orbit"; // пока тянут ручку, камера стоит
      if (!event.value) this.drop();
    });
    this.gizmo.addEventListener("objectChange", () => this.card());

    window.addEventListener("keydown", (event) => this.key(event, true));
    window.addEventListener("keyup", (event) => this.key(event, false));
    document.addEventListener("click", (event) => this.button(event));
    document.addEventListener("change", (event) => this.input(event));
    this.sync();
  }

  /** Связки «корпус → детали» и места из модели — по мешам сцены. Звать заново, если набор мешей сменился
   *  (деление стен на секции): место уже известного предмета остаётся прежним, даже если он сейчас сдвинут. */
  index() {
    const known = this.home ?? new Map();
    this.parents = {}; // id детали → id корпуса
    this.units = {}; // id корня связки → все её id
    this.home = new Map(); // id корня → положение узла из модели, точное
    this.base = {}; // то же записью в осях модели
    for (const [id, mesh] of this.meshes) if (this.meshes.has(mesh.parent?.userData.gen_id)) this.parents[id] = mesh.parent.userData.gen_id;
    for (const [id, mesh] of this.meshes) {
      const root = rootOf(id, this.parents);
      (this.units[root] ??= []).push(id);
      if (root !== id) continue;
      const home = known.get(id) ?? { position: mesh.position.clone(), quaternion: mesh.quaternion.clone() };
      this.home.set(id, home);
      this.base[id] = toModel(home.position.toArray(), home.quaternion.toArray());
    }
    this.veil();
  }

  /** Все поверхности удалённых предметов (gone): корпуса с деталями и отделёнными фрагментами. Слои ставит hider.layer(). */
  veil() {
    this.gone = new Set(this.removed.flatMap((id) => this.units[id] ?? []));
  }

  /** Все поверхности предмета, которому принадлежит id: корпус первым, за ним детали. */
  unit(id) {
    const root = rootOf(id, this.parents);
    return [root, ...(this.units[root] ?? []).filter((other) => other !== root)];
  }

  /** Предметы, которым принадлежат поверхности ids: корни связок, без повторов. */
  roots(ids) {
    return [...new Set(ids.map((id) => rootOf(id, this.parents)))].filter((id) => id in this.base);
  }

  /** Предмет сейчас двигается: не коробка и не заперт (moves.locked). */
  free(id) {
    return !locked(this.data.objects[id].lock, this.locks[id], id in this.moves);
  }

  /** Почему предмет не двигается: коробка — никогда (lockNote), запертый — пока не сняли замок. Пусто — свободен. */
  why(id) {
    const object = this.data.objects[id];
    if (!movable(object.lock, true)) return lockNote(object);
    return this.free(id) ? "" : `${object.lock ? "Встроено" : "Заперто"} — сними замок: L`;
  }

  /** Что можно сделать с предметами поверхностей ids — ряд действий карточки и строки меню: roots — предметы;
   *  move — «Переместить» (предмет один и свободен); lock — у кого-то замок переключается (не коробка), locked — кто-то
   *  из них заперт; remove — кого уберёт «Удалить» (свободные); note — почему нельзя двигать (у одного предмета). */
  can(ids) {
    const roots = this.roots(ids), loose = roots.filter((id) => movable(this.data.objects[id].lock, true));
    return { roots, move: roots.length === 1 && this.free(roots[0]), lock: loose.length > 0, locked: loose.some((id) => !this.free(id)),
             remove: roots.filter((id) => this.free(id)),
             note: roots.length === 1 ? this.why(roots[0]) : roots.length ? "Переместить можно один предмет, выделено несколько" : "" };
  }

  /** «Переместить»: гизмо на предмете поверхностей ids в режиме mode; оно уже там в этом режиме — убрать (G — переключатель).
   *  Вернуть причину отказа или "". «Разделить» и «Двигать рисунок» выключаются: они ловят те же нажатия. */
  start(ids, mode = "translate") {
    const { roots, move, note } = this.can(ids);
    if (!move) return note;
    if (this.picked === roots[0] && this.mode === mode) return this.pick(null) ?? "";
    this.editor.cutter?.stop();
    this.editor.shifter?.toggle(false);
    this.mode = mode;
    this.tune();
    this.pick(roots[0]);
    return "";
  }

  /** Замок предметов поверхностей ids: заперт хоть один — отпереть все, иначе запереть. Коробку замок не берёт:
   *  вернуть причину или "". Гизмо с запертого уходит. */
  toggleLock(ids) {
    const roots = this.roots(ids), loose = roots.filter((id) => movable(this.data.objects[id].lock, true));
    if (!loose.length) return roots.length === 1 ? this.why(roots[0]) : "";
    const on = !loose.some((id) => !this.free(id));
    for (const id of loose) this.locks[id] = on;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.locks));
    } catch { /* закрытое хранилище: замки живут до перезагрузки */ }
    this.pick(this.picked);
    return "";
  }

  /** «Удалить»: свободные предметы поверхностей ids уходят из варианта квартиры одной командой; запертые остаются.
   *  Вернуть причину отказа или "". */
  remove(ids) {
    const { roots, remove } = this.can(ids);
    if (!remove.length) return roots.length === 1 ? this.why(roots[0]) : roots.length ? "Предметы выделения заперты — сними замок: L" : "";
    this.commit(this.moves, [...new Set([...this.removed, ...remove])].sort());
    return "";
  }

  /** Вернуть удалённый предмет id; без id — все. */
  restore(id) {
    this.commit(this.moves, id ? this.removed.filter((other) => other !== id) : []);
  }

  /** Выделение сменилось: гизмо остаётся, только пока выделение — внутри его предмета. */
  follow() {
    if (this.picked && String(this.roots(this.editor.picked)) !== this.picked) this.pick(null);
  }

  /** Гизмо — на предмете id (корень связки); null, запертый или незнакомый — убрать. */
  pick(id) {
    this.picked = id in this.base && this.free(id) ? id : null;
    this.snap(true);
    this.attach();
    this.sync();
  }

  /** Гизмо и контур предмета целиком. Контур — общий с режимом «Разделить» (editor.mark): чужой не стираем. */
  attach() {
    const id = this.picked;
    this.gizmo.enabled = Boolean(id);
    if (id) this.gizmo.attach(this.meshes.get(id));
    else this.gizmo.detach();
    if (id || this.marking) this.editor.mark(id ? this.units[id] : []);
    this.marking = Boolean(id);
  }

  /** Какие ручки у гизмо: по умолчанию сдвиг по полу и поворот вокруг вертикали (в three.js это ось Y). */
  tune() {
    const move = this.mode === "translate";
    this.gizmo.setMode(this.mode);
    this.gizmo.showX = this.gizmo.showZ = move || this.all;
    this.gizmo.showY = !move || this.all;
  }

  snap(on) {
    this.gizmo.setTranslationSnap(on ? STEP.move : null);
    this.gizmo.setRotationSnap(on ? STEP.turn : null);
  }

  /** Положения из сцены и из слоя: сдвинутому — запись, остальным — место из модели. */
  apply() {
    this.shifted.clear();
    for (const [id, home] of this.home) {
      const mesh = this.meshes.get(id), move = this.moves[id];
      const { position, quaternion } = move ? toThree(move) : { position: home.position.toArray(), quaternion: home.quaternion.toArray() };
      mesh.position.fromArray(position);
      mesh.quaternion.fromArray(quaternion);
      if (move) for (const part of this.units[id]) this.shifted.add(this.meshes.get(part));
    }
  }

  /** Новая команда: поставить предмет по записи (null — на место из модели). Запись, совпавшая с моделью, убирается. */
  place(id, move) {
    const next = { ...this.moves };
    if (move && !same(move, this.base[id])) next[id] = move;
    else delete next[id];
    if (JSON.stringify(next[id]) === JSON.stringify(this.moves[id])) return this.show(this.moves); // ручку отпустили там же: меш — по записи
    this.commit(next);
  }

  /** Команда: прежнее состояние — в общую историю отмены (editor.record), положения и удалённое — новые. */
  commit(moves, removed = this.removed) {
    this.editor.record();
    this.show(moves, removed);
    this.onChange();
  }

  /** Положения и удалённое целиком (команда, отмена, загрузка). Гизмо уходит с предмета, который от этого заперся или
   *  удалён; удалённое уходит и из выделения — выделять нечего. */
  show(moves, removed = this.removed) {
    this.moves = moves;
    this.removed = removed;
    this.veil();
    this.apply();
    this.editor.hider?.layer();
    if (this.picked && (!this.free(this.picked) || this.gone.has(this.picked))) this.picked = null;
    const left = this.editor.picked.filter((id) => !this.gone.has(id));
    if (left.length !== this.editor.picked.length) this.editor.select(left);
    this.attach();
    this.sync();
  }

  /** Гизмо отпустили: положение меша — в запись. */
  drop() {
    const mesh = this.meshes.get(this.picked);
    if (mesh) this.place(this.picked, toModel(mesh.position.toArray(), mesh.quaternion.toArray()));
  }

  /** Положения и удалённое из чекпоинта, ссылки или файла (историю сбрасывает main.js, setState). Вернуть число записей
   *  расстановки на предметы, которых больше нет. */
  set(moves, removed) {
    this.show(clean(moves, this.base, this.data.objects), cleanRemoved(removed, this.base, this.data.objects));
    return Object.keys(moves ?? {}).filter((id) => !(id in this.data.objects)).length;
  }

  /** Пока гизмо на предмете: Shift — без шага, Esc — убрать гизмо (выделение остаётся). G, R, L — main.js. */
  key(event, down) {
    if (!this.picked || event.target.closest?.("input:not([type=radio], [type=checkbox]), textarea, select")) return;
    if (event.key === "Shift") return this.snap(!down);
    if (down && event.code === "Escape") this.pick(null);
  }

  setMode(mode) {
    this.mode = mode;
    this.tune();
    this.card();
  }

  button(event) {
    const el = event.target.closest("[data-mv], [data-moved], [data-unmove], [data-unremove]");
    if (!el) return;
    const d = el.dataset;
    if (d.unremove) this.restore(d.unremove);
    else if (d.mv === "restore") this.restore();
    else if (d.moved) {
      this.editor.select(d.moved);
      this.editor.face(d.moved); // в ходьбе — повернуться к предмету
    } else if (d.unmove) this.place(d.unmove, null);
    else if (d.mv === "home") this.place(this.picked, null);
    else if (d.mv === "reset") this.commit({});
  }

  /** Поля карточки: сдвиг от места в модели и угол вокруг вертикали. Пустой угол — оставить поворот как есть (наклон). */
  input(event) {
    const el = event.target, id = this.picked;
    if (el.name === "mvMode") return this.setMode(el.value);
    if (el.id === "mvAll") {
      this.all = el.checked;
      return this.tune();
    }
    if (!id || !this.free(id) || ![...FIELDS, "#mvTurn"].includes(`#${el.id}`)) return;
    const base = this.base[id], turn = $("#mvTurn").value.trim();
    const at = pose(base, FIELDS.map((field) => Number($(field).value) || 0)).at;
    this.place(id, turn === "" ? { at, quat: (this.moves[id] ?? base).quat } : { at, quat: pose(base, [0, 0, 0], Number(turn) || 0).quat });
  }

  /** Привести списки «Перемещено» и «Удалено», поля гизмо и карточку редактора (ряд действий, значок) в соответствие
   *  с состоянием. Удалённый в «Перемещено» не показан: его в сцене нет, запись ждёт возврата. */
  sync() {
    const objects = this.data.objects, label = (id) => objects[id].label, byLabel = (a, b) => label(a).localeCompare(label(b), "ru");
    const ids = Object.keys(this.moves).filter((id) => !this.gone.has(id)).sort(byLabel);
    $("#mvGone").hidden = !this.removed.length;
    $("#mvGoneCount").textContent = this.removed.length;
    $("#mvGoneList").innerHTML = [...this.removed].sort(byLabel).map((id) => `<div class="g-row"><button class="go" data-unremove="${esc(id)}" title="Вернуть предмет в квартиру">`
      + `<span>${esc(label(id))}</span><small>вернуть</small></button></div>`).join("");
    $("#mvMoved").hidden = !ids.length;
    $("#mvMovedCount").textContent = ids.length;
    $("#mvList").innerHTML = ids.map((id) => `<div class="g-row"><button class="go" data-moved="${esc(id)}" title="Выбрать предмет">`
      + `<span>${esc(label(id))}</span><small>${esc(caption(this.moves[id], this.base[id]))}</small></button>`
      + `<button data-unmove="${esc(id)}" title="Вернуть на место из модели">✕</button></div>`).join("");
    this.card();
    this.editor.sync();
  }

  /** Блок гизмо в карточке поверхности: режим и поля сдвига. Зовётся и пока тянут гизмо — числа идут за предметом. */
  card() {
    const id = this.picked, mesh = this.meshes.get(id);
    $("#mvTools").hidden = !id;
    if (!id) return;
    $(`input[name=mvMode][value=${this.mode}]`).checked = true;
    $("#mvAll").checked = this.all;
    const { d, turn } = offset(toModel(mesh.position.toArray(), mesh.quaternion.toArray()), this.base[id]);
    FIELDS.forEach((field, i) => document.activeElement !== $(field) && ($(field).value = d[i]));
    if (document.activeElement !== $("#mvTurn")) Object.assign($("#mvTurn"), { value: turn ?? "", placeholder: turn === null ? "наклон" : "" });
    $("[data-mv=home]").disabled = !(id in this.moves);
  }
}
