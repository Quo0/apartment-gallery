// Перестановка: режим, в котором предметы двигают и вращают гизмо. Включён, пока на плашке нажата «Перестановка»:
// клик выбирает предмет целиком — корень связки «корпус → детали», как в Blender; покраска в это время выключена.
// Положения — слой moves поверх модели (moves.js): лежит в состоянии рядом с пресетами комнат и правками отделки,
// поэтому попадает в чекпоинты, ссылку и файл экспорта. Замки приходят из модели (plan.locks → apartment.json).
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { caption, clean, lockNote, movable, offset, pose, rootOf, same, toModel, toThree } from "./moves.js";
import { sizeOf } from "./ruler.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const STEP = { move: 0.01, turn: THREE.MathUtils.degToRad(5) }; // шаг гизмо: 10 мм и 5°; с Shift — без шага
const FIELDS = ["#mvX", "#mvY", "#mvZ"];

export class Mover {
  /** editor — редактор: отдаёт сюда клики по сцене и рисует контуры; open() — включить «Перестановку» на плашке;
   *  onChange — положения поменяла команда пользователя (не загрузка состояния). */
  constructor({ data, meshes, scene, camera, canvas, nav, editor, open, onChange }) {
    Object.assign(this, { data, meshes, nav, editor, open, onChange });
    this.index();
    this.moves = {};
    this.history = []; // слои положений до каждой команды — для «Отменить»
    this.future = [];
    this.shifted = new Set(); // меши сдвинутых предметов: фото на них не проецируется
    this.active = false;
    this.picked = null; // выбранный предмет — id корня связки
    this.unlocked = new Set(); // встроенное, с которого сняли замок; запись в moves значит то же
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
  }

  /** Все поверхности предмета, которому принадлежит id: корпус первым, за ним детали. */
  unit(id) {
    const root = rootOf(id, this.parents);
    return [root, ...(this.units[root] ?? []).filter((other) => other !== root)];
  }

  /** Режим включён, пока на плашке нажата «Перестановка» (main.js, setTool). */
  setActive(on) {
    if (on === this.active) return;
    this.active = this.gizmo.enabled = on;
    this.editor.tool = on ? this : null;
    this.snap(true);
    if (on) this.editor.select(null);
    this.pick(null);
  }

  /** Предмет сейчас двигается: свободен, либо встроен и замок с него сняли. */
  free(id) {
    return movable(this.data.objects[id].lock, this.unlocked.has(id) || id in this.moves);
  }

  /** Клик по сцене в режиме (его отдаёт редактор): выбрать предмет, которому принадлежит поверхность. */
  click(id) {
    if (!this.grabbed) this.pick(id ? rootOf(id, this.parents) : null);
  }

  pick(id) {
    this.picked = id in this.base ? id : null;
    this.attach();
    this.sync();
  }

  /** Гизмо — на выбранном предмете, если он двигается; контур запертого — красный. */
  attach() {
    const id = this.active ? this.picked : null, free = Boolean(id) && this.free(id);
    if (free) this.gizmo.attach(this.meshes.get(id));
    else this.gizmo.detach();
    this.editor.mark(id ? this.units[id] : [], !free);
  }

  /** Строка «Переместить» в меню правой кнопки. */
  menu(id) {
    const object = this.data.objects[rootOf(id, this.parents)];
    return { enabled: movable(object.lock, true), text: object.lock === "fixed" ? "🔒 Переместить: встроено, замок снимается" : lockNote(object) ? `🔒 ${lockNote(object)}` : "⇄ Переместить предмет" };
  }

  /** Из меню правой кнопки: включить режим сразу на этом предмете. */
  start(id) {
    this.open();
    this.pick(rootOf(id, this.parents));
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

  commit(moves) {
    this.history.push(this.moves);
    this.future = [];
    this.show(moves);
    this.onChange();
  }

  show(moves) {
    this.moves = moves;
    this.apply();
    this.attach();
    this.sync();
  }

  /** Гизмо отпустили: положение меша — в запись. */
  drop() {
    const mesh = this.meshes.get(this.picked);
    if (mesh) this.place(this.picked, toModel(mesh.position.toArray(), mesh.quaternion.toArray()));
  }

  undo() {
    if (!this.history.length) return;
    this.future.push(this.moves);
    this.show(this.history.pop());
    this.onChange();
  }

  redo() {
    if (!this.future.length) return;
    this.history.push(this.moves);
    this.show(this.future.pop());
    this.onChange();
  }

  /** Положения из чекпоинта, ссылки или файла (история сбрасывается). Вернуть число записей на предметы, которых больше нет. */
  set(moves) {
    this.history = [];
    this.future = [];
    this.show(clean(moves, this.base, this.data.objects));
    return Object.keys(moves ?? {}).filter((id) => !(id in this.data.objects)).length;
  }

  key(event, down) {
    if (!this.active || event.target.closest?.("input, textarea, select")) return;
    if (event.key === "Shift") return this.snap(!down);
    if (!down || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "Escape") this.pick(null);
    else if (event.code === "KeyG" || event.code === "KeyR") this.setMode(event.code === "KeyG" ? "translate" : "rotate");
  }

  setMode(mode) {
    this.mode = mode;
    this.tune();
    this.card();
  }

  button(event) {
    const el = event.target.closest("[data-mv], [data-moved], [data-unmove]");
    if (!el) return;
    const d = el.dataset;
    if (d.moved) {
      this.pick(d.moved);
      this.editor.face(d.moved); // в ходьбе — повернуться к предмету
    } else if (d.unmove) this.place(d.unmove, null);
    else if (d.mv === "close") this.pick(null);
    else if (d.mv === "home") this.place(this.picked, null);
    else if (d.mv === "reset") this.commit({});
    else if (d.mv === "unlock") {
      this.unlocked.add(this.picked);
      this.attach();
      this.sync();
    }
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

  /** Привести счётчик, список «Перемещено» и карточку в соответствие с положениями. */
  sync() {
    const objects = this.data.objects, label = (id) => objects[id].label;
    const ids = Object.keys(this.moves).sort((a, b) => label(a).localeCompare(label(b), "ru"));
    $("#mvCount").textContent = ids.length || "";
    $("#mvMoved").hidden = !ids.length;
    $("#mvMovedCount").textContent = ids.length;
    $("#mvList").innerHTML = ids.map((id) => `<div class="g-row"><button class="go" data-moved="${esc(id)}" title="Выбрать предмет">`
      + `<span>${esc(label(id))}</span><small>${esc(caption(this.moves[id], this.base[id]))}</small></button>`
      + `<button data-unmove="${esc(id)}" title="Вернуть на место из модели">✕</button></div>`).join("");
    $("[data-mv=reset]").disabled = !ids.length;
    this.card();
  }

  /** Карточка выбранного предмета: замок или ручки и поля. Зовётся и пока тянут гизмо — числа идут за предметом. */
  card() {
    const id = this.picked;
    $("#mover").hidden = !id;
    if (!id) return;
    const object = this.data.objects[id], free = this.free(id), mesh = this.meshes.get(id);
    $("#mvLabel").textContent = object.label;
    $("#mvSize").textContent = `Габариты: ${sizeOf(this.meshes, this.unit(id))}`;
    $("#mvLock").textContent = free ? (object.lock ? "Встроено, замок снят." : "") : lockNote(object);
    $("[data-mv=unlock]").hidden = free || object.lock !== "fixed";
    $("#mvTools").hidden = !free;
    if (!free) return;
    $(`input[name=mvMode][value=${this.mode}]`).checked = true;
    $("#mvAll").checked = this.all;
    const { d, turn } = offset(toModel(mesh.position.toArray(), mesh.quaternion.toArray()), this.base[id]);
    FIELDS.forEach((field, i) => document.activeElement !== $(field) && ($(field).value = d[i]));
    if (document.activeElement !== $("#mvTurn")) Object.assign($("#mvTurn"), { value: turn ?? "", placeholder: turn === null ? "наклон" : "" });
    $("[data-mv=home]").disabled = !(id in this.moves);
  }
}
