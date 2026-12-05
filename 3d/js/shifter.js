// Режим «Двигать рисунок»: кнопка в строке «Рисунок» карточки «Краски». Пока включён, протяжка по выделенной
// поверхности с рисунком ведёт рисунок за курсором — правится свойство материала shift (placement.js). Протяжка мимо
// выделенного — вращение камеры, нажатие без хода — обычный клик редактора: режим кликов не отнимает.
// Правка — «живая» (editor.live): видна сразу, в историю идёт одной командой, когда кнопку мыши отпустят.
import * as THREE from "three";
import { uvDelta } from "./placement.js";

const $ = (selector) => document.querySelector(selector);

export class Shifter {
  constructor({ meshes, camera, canvas, nav, editor }) {
    Object.assign(this, { meshes, camera, canvas, nav, editor });
    this.on = false;
    this.pull = null; // протяжка: { id, mesh, plane, from — точка нажатия на грани, normal, base — сдвиг до неё, shift — новый }
    this.raycaster = new THREE.Raycaster();

    canvas.addEventListener("pointerdown", (event) => this.press(event), true); // в фазе перехвата: раньше вращения камеры и клика редактора
    canvas.addEventListener("pointermove", (event) => this.on && !this.pull && this.hover(event));
    window.addEventListener("pointermove", (event) => this.pull && this.move(event)); // в протяжке мышь идёт и над панелями
    nav.addEventListener("lock", () => !nav.locked && this.drop(false)); // мышь вышла из захвата посреди протяжки
    window.addEventListener("keydown", (event) => {
      if (!this.on || event.code !== "Escape" || event.target.closest?.("input, textarea, select")) return;
      this.pull ? this.drop(false) : this.toggle(false); // в протяжке Esc отменяет её, иначе выключает режим
    });
  }

  toggle(on = !this.on) {
    this.drop(false);
    this.on = on;
    this.canvas.style.cursor = "";
    this.editor.sync();
  }

  /** Луч из-под указателя (в «Ходьбе» с захваченной мышью — из прицела в центре экрана). */
  aim(event) {
    const rect = this.canvas.getBoundingClientRect();
    const point = this.nav.locked ? new THREE.Vector2() : new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(point, this.camera);
    return this.raycaster.ray;
  }

  /** Что под указателем можно двигать: первая видимая поверхность — выделенная и с рисунком на ней → её id; иначе null.
   *  Рисунок должен быть показан: при выключенном «Вид → Рисунок» двигать вслепую нечего. */
  grip(event) {
    if (this.editor.off || this.editor.tool || !(this.nav.mode === "orbit" || this.nav.locked)) return null;
    const id = this.editor.hit(this.nav.locked ? null : event);
    return id && this.editor.picked.includes(id) && this.meshes.get(id).material.map ? id : null;
  }

  hover(event) {
    this.canvas.style.cursor = this.grip(event) ? "grab" : "";
  }

  /** Нажатие на выделенной поверхности начинает протяжку; слушатель останавливает событие — ни вращение камеры,
   *  ни клик редактора его не видят. Точка нажатия и плоскость грани — в осях меша: развёртка писалась в них. */
  press(event) {
    if (!this.on || this.pull || event.button !== 0) return;
    const id = this.grip(event);
    if (!id) return;
    this.aim(event);
    const mesh = this.meshes.get(id), hit = this.raycaster.intersectObject(mesh, false)[0];
    if (!hit?.face) return;
    event.stopImmediatePropagation();
    const from = mesh.worldToLocal(hit.point.clone()), normal = hit.face.normal.clone();
    this.pull = { id, mesh, from, normal, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, from), base: this.editor.painter.table[this.editor.selected].shift ?? [0, 0],
                  shift: null, frame: null, event, x: event.clientX, y: event.clientY, far: 0, live: false };
    this.canvas.style.cursor = "grabbing";
    window.addEventListener("pointerup", () => this.drop(true), { once: true });
  }

  /** Протяжка: точка под курсором на плоскости грани → на сколько она ушла в развёртке → сдвиг рисунка, целые мм. */
  move(event) {
    const pull = this.pull;
    if (!event.buttons) return this.drop(true); // кнопку отпустили за окном
    const far = this.nav.locked ? (pull.far += Math.hypot(event.movementX, event.movementY)) : Math.hypot(event.clientX - pull.x, event.clientY - pull.y);
    if (far >= 4) pull.live = true; // до 4 пикселей хода — ещё клик
    if (!pull.live) return;
    const ray = this.aim(event).clone().applyMatrix4(pull.mesh.matrixWorld.clone().invert()), point = ray.intersectPlane(pull.plane, new THREE.Vector3());
    if (!point) return;
    const [du, dv] = uvDelta(pull.normal.toArray(), point.sub(pull.from).toArray());
    pull.shift = [Math.round(pull.base[0] + du * 1000), Math.round(pull.base[1] + dv * 1000)];
    pull.frame ??= requestAnimationFrame(() => {
      if (this.pull !== pull) return;
      pull.frame = null;
      this.editor.live({ shift: pull.shift }, false); // сцена перекрашивается не чаще раза в кадр
    });
  }

  /** Конец протяжки: commit — отпустили (одна команда редактора), иначе отмена. Без хода — обычный клик редактора. */
  drop(commit) {
    const pull = this.pull;
    if (!pull) return;
    this.pull = null;
    cancelAnimationFrame(pull.frame);
    this.canvas.style.cursor = "";
    if (!pull.live) return commit ? this.editor.click(pull.id, pull.event) : undefined;
    if (commit && pull.shift && String(pull.shift) !== String(pull.base)) this.editor.live({ shift: pull.shift }, true);
    else this.editor.cancelLive();
  }
}
