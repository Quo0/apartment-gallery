// Режим «Линейка»: размеры по сцене (логика и формат — rulers.js). Включён, пока на плашке нажата «Линейка»: клики
// по сцене идут сюда (editor.tool), покраска выключена. «Две точки» — клик, клик; «Рулетка» — один клик: от точки на
// поверхности по нормали до первой преграды. Линейки рисуются поверх сцены слоем SVG (#rulers): концы проецируются
// каждый кадр, толщина линии и подпись — в пикселях экрана. Мышь в слое ловят только ручки выбранной линейки, и только
// в режиме: линия и подпись клики пропускают — иначе от конца готовой линейки не начать новую (подпись короткой
// линейки накрывает её целиком). Выбирают линейку строкой списка в карточке.
import * as THREE from "three";
import { caption, clipNear, length, loadRulers, merge, minRect, pointToModel, pointToThree, saveRulers, sizeCaption, snapPoint } from "./rulers.js";

const $ = (selector) => document.querySelector(selector);
const REACH = { corner: 10, edge: 8 }; // пикселей экрана до угла и до ребра: приблизил камеру — привязка тоньше
const GRIP = matchMedia("(pointer: fine)").matches ? 7 : 12; // радиус ручки выбранной линейки: под палец — крупнее
const BOX = new Set(["bearing", "shell"]); // замки коробки (plan.locks): стены, пол, потолок, проёмы — преграды рулетки «сквозь мебель»
const MARK = { face: "M-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0", corner: "M-5-5h10v10h-10z", edge: "M0-7l7 7l-7 7l-7-7z" }; // точка, квадрат, ромб
const WHY = "По нормали преграды нет: луч уходит в проём.";

const sizes = new WeakMap(); // корпус → { состав и геометрия: строка габаритов }: карточки спрашивают их на каждое движение
/** Габариты поверхностей ids одной строкой: «600 × 580 × 2 400 мм». Считаются в осях первой из них (корпуса предмета):
 *  сдвиг и поворот предмета размер не меняют, а в плане берётся прямоугольник наименьшей площади (rulers.minRect). */
export function sizeOf(meshes, ids) {
  const frame = meshes.get(ids[0]);
  if (!frame) return "";
  const known = sizes.get(frame) ?? sizes.set(frame, new Map()).get(frame), key = ids.map((id) => meshes.get(id)?.geometry.uuid).join();
  if (!known.has(key)) known.set(key, measure(meshes, ids, frame));
  return known.get(key);
}

function measure(meshes, ids, frame) {
  const inverse = frame.matrixWorld.clone().invert(), matrix = new THREE.Matrix4(), v = new THREE.Vector3(), points = [];
  let low = Infinity, high = -Infinity;
  for (const id of ids) {
    const mesh = meshes.get(id), position = mesh?.geometry.attributes.position;
    if (!position) continue;
    matrix.multiplyMatrices(inverse, mesh.matrixWorld);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix);
      points.push([v.x, v.z]);
      (low = Math.min(low, v.y), high = Math.max(high, v.y));
    }
  }
  const { w, d } = minRect(points);
  return points.length ? sizeCaption(w * 1000, d * 1000, (high - low) * 1000) : "";
}

export class Ruler {
  /** editor — редактор: отдаёт сюда клики по сцене и рёбра поверхностей для привязки. */
  constructor({ data, meshes, camera, canvas, nav, editor, toast }) {
    Object.assign(this, { data, meshes, camera, canvas, nav, editor, toast });
    this.rulers = loadRulers();
    this.history = []; // списки линеек до каждой команды — для «Отменить»
    this.future = [];
    this.active = false;
    this.shown = true; // слой «Линейки» в панели «Вид»
    this.kind = "points"; // "points" — две точки, "tape" — рулетка
    this.picked = null; // номер выбранной линейки: у неё ручки на концах
    this.hot = null; // номер линейки под строкой списка
    this.draft = null; // первая точка новой линейки, мм
    this.tape = null; // линейка, которую сейчас дала бы рулетка
    this.aim = null; // место под курсором или прицелом: { at, kind, world, normal }
    this.drag = null; // ручку тянут: { index, end, at }
    this.pointer = null; // где курсор над сценой: { x, y }
    this.free = false; // Shift: без привязки
    this.seen = ""; // по чему посчитано место под курсором: не пересчитывать, пока мышь и камера стоят
    this.raycaster = new THREE.Raycaster();
    this.svg = $("#rulers");

    canvas.addEventListener("pointermove", (event) => this.point(event));
    canvas.addEventListener("pointerleave", () => (this.pointer = null));
    this.svg.addEventListener("pointerdown", (event) => this.grab(event));
    this.svg.addEventListener("pointermove", (event) => this.drag && this.point(event));
    this.svg.addEventListener("pointerup", (event) => this.drop(event));
    this.svg.addEventListener("pointercancel", () => this.drop(null));
    $("#ruList").addEventListener("pointerover", (event) => this.glow(event.target.closest("[data-rpick]")?.dataset.rpick));
    $("#ruList").addEventListener("pointerleave", () => this.glow());
    document.addEventListener("click", (event) => this.button(event));
    document.addEventListener("change", (event) => this.input(event));
    window.addEventListener("keydown", (event) => this.key(event, true));
    window.addEventListener("keyup", (event) => this.key(event, false));
    this.render();
  }

  /** Режим включён, пока на плашке нажата «Линейка» (main.js, setTool). */
  setActive(on) {
    if (on === this.active) return;
    this.active = this.nav.hold = on; // nav.hold: два быстрых клика линейки — не двойной клик «войти в комнату»
    if (on) this.editor.tool = this;
    else if (this.editor.tool === this) this.editor.tool = null;
    this.draft = this.tape = this.aim = this.drag = this.picked = this.hot = null;
    this.seen = "";
    if (on) {
      this.editor.select(null);
      this.setShown(true);
    }
    this.svg.classList.toggle("on", on);
    this.render();
  }

  /** Слой «Линейки»: показать или спрятать все линейки. */
  setShown(on) {
    this.shown = on;
    $("#rulersShow").checked = on;
    this.svg.classList.toggle("off", !on);
  }

  /** Где курсор и держат ли Shift — из события мыши; место под курсором пересчитает track(). */
  point(event) {
    this.pointer = { x: event.clientX, y: event.clientY };
    this.free = event.shiftKey;
  }

  /** Привязка к углам и рёбрам: у точек линейки и у ручки; рулетке она не нужна — на ребре нормаль неоднозначна. */
  get snapping() {
    return !this.free && $("#ruSnap").checked && (this.kind === "points" || Boolean(this.drag));
  }

  /** Место на поверхности под точкой окна (null — под прицелом в центре): с привязкой к углам и рёбрам грани. */
  aimAt(pointer, snapping) {
    const rect = this.canvas.getBoundingClientRect();
    const point = pointer ? new THREE.Vector2(((pointer.x - rect.left) / rect.width) * 2 - 1, -((pointer.y - rect.top) / rect.height) * 2 + 1) : new THREE.Vector2();
    this.raycaster.setFromCamera(point, this.camera);
    const hit = this.raycaster.intersectObjects([...this.meshes.values()].filter((mesh) => mesh.visible), false)[0];
    if (!hit) return null;
    const mesh = hit.object, normal = hit.face.normal.clone().transformDirection(mesh.matrixWorld); // нормаль грани — в осях меша
    let world = hit.point, kind = "face";
    if (snapping) {
      const pixel = (2 * hit.distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / rect.height; // метров в пикселе на этой глубине
      const snapped = snapPoint(mesh.worldToLocal(hit.point.clone()).toArray(), hit.face.normal.toArray(), this.editor.edgesOf(mesh.userData.gen_id).attributes.position.array,
                                { corner: REACH.corner * pixel, edge: REACH.edge * pixel });
      kind = snapped.kind;
      if (kind !== "face") world = mesh.localToWorld(new THREE.Vector3(...snapped.point));
    }
    return { at: pointToModel(world.toArray()), kind, world, normal };
  }

  /** Рулетка: от места под курсором по нормали грани до первой преграды. null — преграды нет. */
  shoot(aim) {
    const through = $("#ruThrough").checked; // «Сквозь мебель»: преграды — только коробка
    this.raycaster.set(aim.world.clone().addScaledVector(aim.normal, 0.001), aim.normal);
    const targets = [...this.meshes].filter(([id, mesh]) => mesh.visible && (!through || BOX.has(this.data.objects[id].lock))).map(([, mesh]) => mesh);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return hit ? { a: aim.at, b: pointToModel(hit.point.toArray()) } : null;
  }

  /** Место под курсором (в ходьбе с захваченной мышью — под прицелом) и то, что из него выходит: конец линейки,
   *  рулетка, новое место ручки. Пока мышь и камера стоят, не пересчитывается. */
  track() {
    const pointer = this.nav.locked ? null : this.pointer, snapping = this.snapping;
    const seen = [pointer?.x, pointer?.y, this.nav.locked, snapping, this.kind, $("#ruThrough").checked, ...this.camera.matrixWorld.elements].join();
    if (seen === this.seen) return;
    this.seen = seen;
    this.aim = pointer || this.nav.locked ? this.aimAt(pointer, snapping) : null;
    this.tape = this.kind === "tape" && !this.drag && this.aim ? this.shoot(this.aim) : null;
    if (this.drag && this.aim) this.drag.at = this.aim.at;
    this.say();
  }

  /** Клик по сцене в режиме (его отдаёт редактор): точка линейки или рулетка. */
  click(id, event) {
    if (this.drag) return;
    if (event?.clientX !== undefined) this.point(event); // на тач-экране наведения не было
    this.seen = "";
    this.track();
    if (event?.pointerType === "touch") this.pointer = null; // палец убрали: превью за ним не тянется
    if (!this.aim) return this.pick(null);
    if (this.kind === "tape") {
      if (this.tape) this.commit([...this.rulers, this.tape]);
      else this.toast(WHY);
    } else if (!this.draft) {
      this.draft = { a: this.aim.at };
      this.render();
    } else {
      const ruler = { a: this.draft.a, b: this.aim.at };
      this.draft = null;
      if (length(ruler) >= 1) this.commit([...this.rulers, ruler]);
      else this.render();
    }
  }

  /** Нажали на ручку выбранной линейки: дальше конец идёт за курсором по поверхностям. */
  grab(event) {
    const end = event.target.dataset?.end, index = Number(event.target.closest("[data-ruler]")?.dataset.ruler);
    if (!this.active || !end || index !== this.picked || event.button !== 0) return;
    event.preventDefault();
    event.target.setPointerCapture(event.pointerId);
    this.drag = { index, end, at: null };
    this.point(event);
    this.seen = "";
  }

  /** Ручку отпустили (event) или протяжку сорвали (null): новое место конца — командой. */
  drop(event) {
    const drag = this.drag;
    if (!drag) return;
    if (event) {
      this.point(event);
      this.seen = "";
      this.track();
    }
    this.drag = null;
    this.seen = "";
    const ruler = drag.at && event ? { ...this.rulers[drag.index], [drag.end]: drag.at } : null;
    if (ruler && length(ruler) >= 1 && JSON.stringify(ruler) !== JSON.stringify(this.rulers[drag.index])) {
      this.commit(this.rulers.map((other, i) => (i === drag.index ? ruler : other)), drag.index);
    } else this.render();
  }

  pick(index) {
    this.picked = index === this.picked || !(index in this.rulers) ? null : index;
    this.render();
  }

  glow(index) {
    this.hot = index === undefined ? null : Number(index);
    for (const group of this.svg.querySelectorAll("[data-ruler]")) group.classList.toggle("hot", Number(group.dataset.ruler) === this.hot);
  }

  /** Новая команда: список линеек целиком; picked — какая после неё выбрана. */
  commit(rulers, picked = null) {
    this.history.push(this.rulers);
    this.future = [];
    this.show(rulers, picked);
  }

  show(rulers, picked = null) {
    this.rulers = rulers;
    this.picked = picked;
    this.draft = this.drag = null;
    this.seen = "";
    saveRulers(rulers);
    this.render();
  }

  undo() {
    if (!this.history.length) return;
    this.future.push(this.rulers);
    this.show(this.history.pop());
  }

  redo() {
    if (!this.future.length) return;
    this.history.push(this.rulers);
    this.show(this.future.pop());
  }

  /** Линейки из ссылки «поделиться» или файла сохранений: добавить незнакомые. Вернуть, сколько добавилось. */
  add(list) {
    const { rulers, added } = merge(this.rulers, list);
    if (added) this.commit(rulers);
    return added;
  }

  key(event, down) {
    if (!this.active || event.target.closest?.("input, textarea, select")) return;
    if (event.key === "Shift") return void (this.free = down);
    if (!down || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "Escape") {
      if (this.draft) this.draft = null;
      else this.picked = null;
      this.render();
    } else if ((event.code === "Delete" || event.code === "Backspace") && this.picked !== null) {
      this.commit(this.rulers.filter((_, i) => i !== this.picked));
    }
  }

  button(event) {
    const el = event.target.closest("[data-ru], [data-rpick], [data-rdel]");
    if (!el) return;
    const d = el.dataset;
    if (d.rpick) this.pick(Number(d.rpick));
    else if (d.rdel) this.commit(this.rulers.filter((_, i) => i !== Number(d.rdel)));
    else if (d.ru === "clear") this.commit([]);
  }

  input(event) {
    const el = event.target;
    if (el.name === "ruKind") {
      this.kind = el.value;
      this.draft = this.tape = null;
      this.render();
    }
    if (el.name === "ruKind" || el.id === "ruSnap" || el.id === "ruThrough") this.seen = "";
  }

  /** Строка состояния в карточке: что даст клик и сколько сейчас под курсором. */
  say() {
    const size = this.draft && this.aim ? caption(length({ a: this.draft.a, b: this.aim.at })) : this.tape ? caption(length(this.tape)) : "";
    const text = this.kind === "tape" ? (size ? `${size} — клик оставит линейку` : this.aim ? WHY : "Наведи на стену, пол или мебель: рулетка идёт по нормали до первой преграды.")
      : this.draft ? `${size ? `${size} · ` : ""}клик — вторая точка, Esc — отмена` : "Клик — первая точка. Shift — без привязки.";
    if ($("#ruHint").textContent !== text) $("#ruHint").textContent = text;
  }

  /** Привести слой, счётчик и список в соответствие с линейками и выбором. Пока тянут ручку, слой не пересобирается. */
  render() {
    const row = (ruler, i) => `<g data-ruler="${i}" class="${i === this.picked ? "picked" : ""}${i === this.hot ? " hot" : ""}"><line class="halo"/><line class="ln"/>`
      + `<circle data-end="a" r="${i === this.picked ? GRIP : 3}"/><circle data-end="b" r="${i === this.picked ? GRIP : 3}"/><text>${caption(length(ruler))}</text></g>`;
    this.svg.innerHTML = `${this.rulers.map(row).join("")}<g class="draft"><line class="halo"/><line class="ln"/><circle r="3"/><circle r="3"/><text></text></g><path class="mark"/>`;
    this.groups = [...this.svg.querySelectorAll("[data-ruler]")];
    $("#ruCount").textContent = this.rulers.length || "";
    $("#ruSnapRow").hidden = this.kind !== "points";
    $("#ruThroughRow").hidden = this.kind !== "tape";
    $(`input[name=ruKind][value=${this.kind}]`).checked = true;
    $("[data-ru=clear]").disabled = !this.rulers.length;
    $("#ruList").innerHTML = this.rulers.map((ruler, i) => `<div class="g-row"><button class="go" data-rpick="${i}" aria-pressed="${i === this.picked}" title="Выбрать: концы можно тянуть, Delete — удалить">`
      + `<span>${caption(length(ruler))}</span></button><button data-rdel="${i}" title="Удалить линейку">✕</button></div>`).join("");
    this.say();
    this.layout(); // сразу по местам: до следующего кадра новые элементы лежали бы в углу
  }

  /** Раз в кадр, перед рисованием сцены: место под курсором и положение линеек на экране. */
  update() {
    if (!this.active && (!this.shown || !this.rulers.length)) return;
    this.camera.updateMatrixWorld();
    if (this.active) this.track();
    this.layout();
  }

  /** Разложить линейки по экрану: отрезок в осях камеры обрезается по ближней плоскости, концы — в пиксели холста. */
  layout() {
    const { clientWidth: width, clientHeight: height } = this.canvas, camera = this.camera, v = new THREE.Vector3();
    const view = (at) => v.fromArray(pointToThree(at)).applyMatrix4(camera.matrixWorldInverse).toArray();
    const screen = (point) => {
      v.fromArray(point).applyMatrix4(camera.projectionMatrix);
      return [((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height];
    };
    const set = (el, values) => Object.entries(values).forEach(([name, value]) => el.setAttribute(name, value));
    const place = (group, ruler, text) => {
      const a = view(ruler.a), b = view(ruler.b), cut = clipNear(a, b, camera.near);
      group.style.display = cut ? "" : "none";
      if (!cut) return;
      const [p, q] = cut.map(screen), [dotA, dotB] = group.querySelectorAll("circle"), label = group.querySelector("text");
      for (const line of group.querySelectorAll("line")) set(line, { x1: p[0], y1: p[1], x2: q[0], y2: q[1] });
      set(dotA, { cx: p[0], cy: p[1], visibility: cut[0] === a ? "visible" : "hidden" }); // конец за спиной — без кружка
      set(dotB, { cx: q[0], cy: q[1], visibility: cut[1] === b ? "visible" : "hidden" });
      set(label, { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2 });
      if (text !== undefined && label.textContent !== text) label.textContent = text;
    };
    this.rulers.forEach((ruler, i) => {
      const moved = this.drag?.index === i && this.drag.at ? { ...ruler, [this.drag.end]: this.drag.at } : null;
      place(this.groups[i], moved ?? ruler, moved ? caption(length(moved)) : undefined);
    });
    // Превью: от первой точки до курсора или луч рулетки; под курсором — маркер привязки.
    const draft = this.svg.querySelector(".draft"), mark = this.svg.querySelector(".mark");
    const preview = this.drag ? null : this.draft && this.aim ? { a: this.draft.a, b: this.aim.at } : this.tape;
    if (preview && length(preview) >= 1) place(draft, preview, caption(length(preview)));
    else draft.style.display = "none";
    const spot = this.active && this.aim ? clipNear(view(this.aim.at), view(this.aim.at), camera.near) : null;
    mark.style.display = spot ? "" : "none";
    if (spot) set(mark, { d: MARK[this.aim.kind], transform: `translate(${screen(spot[0]).join(" ")})` });
  }
}
