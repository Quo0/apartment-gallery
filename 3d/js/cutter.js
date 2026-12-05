// Режим «Разделить»: стену режут на секции вертикальными и горизонтальными разрезами (логика и формат — splits.js).
// Включается кнопкой в карточке стены или её секции; пока включён, клики по сцене идут сюда (editor.tool), покраска
// выключена, вместо карточки поверхности — панель #cutter в карточке «Краски». Сами разрезы хранит редактор (editor.splits): правка —
// команда editor.splitWall, поэтому отмена, чекпоинты и ссылка работают как с покраской.
// Готовый разрез тянут мышью, как сплиттер: соседние части меняют ширину, отделка у каждой остаётся своя; дотянул до
// соседнего разреза или края стены — часть между ними исчезает (splits.drag).
import * as THREE from "three";
import { roomOf } from "./looks.js";
import { addCut, candidates, clean, covered, drag, locate, polyline, removeCut, sectionIds, setHeight, snap, wallOf } from "./splits.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const mm = (value) => String(Math.round(value * 10) / 10).replace(".", ",");
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const INK = { ok: cssColor("--ink-measure"), blocked: cssColor("--ink-lock") }; // читаем один раз, а не на каждое движение мыши
const STEP = 10; // мм: шаг разреза без прилипания (Alt)
const REACH = 8; // пикселей экрана: ближе к готовому разрезу курсор его берёт — разрез можно тянуть
const AROUND = new Set(["wall", "floor", "ceiling", "skirting", "fixture"]); // к этому разрез не прилипает: не мебель
const WHY = { close: "Слишком близко к краю стены или к соседнему разрезу.", hole: "Через проём разрез не ставится.", number: "Нужно число в миллиметрах." };

export class Cutter {
  /** editor — редактор: хранит разрезы, отдаёт сюда клики по сцене, рисует контуры секций; measure(id) → путь стены
   *  (splits.measureWall) с её геометрией или null; open() — включить «Краску» на плашке. */
  constructor({ data, meshes, scene, camera, canvas, nav, editor, measure, open, toast }) {
    Object.assign(this, { data, meshes, camera, canvas, nav, editor, measure, open, toast });
    this.wall = null; // id стены, которую режут; null — режим выключен
    this.aim = null; // место под курсором: { s } или { z, strip }; ok — разрез там поставить можно
    this.grab = null; // готовый разрез под курсором, его можно тянуть: { cut: номер в cuts } или { strip: полоса } — её отметка
    this.pull = null; // протяжка: { grab, start — разрезы стены до неё, last — последний годный ответ splits.drag, want / shown — что показать и что показано сцене }
    this.facet = 0; // грань стены под курсором: по её плоскости считается место, когда в протяжке мышь ушла мимо стены
    this.ceiling = Infinity; // потолок комнаты от чистового пола, мм: стена идёт выше него, до плиты
    this.boxes = []; // габариты предметов комнаты в осях стены: к их краям прилипает разрез
    this.levels = []; // их низ и верх от чистового пола, мм
    this.origin = new THREE.Vector3(); // начало меша стены в сцене
    this.raycaster = new THREE.Raycaster();
    this.line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: INK.ok, depthTest: false, transparent: true }));
    this.line.renderOrder = 1000;
    this.line.frustumCulled = false;
    this.line.visible = false;
    scene.add(this.line);

    canvas.addEventListener("pointermove", (event) => this.wall && !this.pull && this.hover(event));
    canvas.addEventListener("pointerleave", () => this.wall && !this.pull && this.hover(null));
    canvas.addEventListener("pointerdown", (event) => this.press(event), true); // в фазе перехвата: раньше вращения камеры и клика редактора
    window.addEventListener("pointermove", (event) => this.pull && this.hover(event)); // в протяжке мышь идёт и над панелями поверх сцены
    nav.addEventListener("lock", () => !nav.locked && this.drop(false)); // мышь вышла из захвата посреди протяжки (Esc в «Ходьбе»)
    document.addEventListener("click", (event) => this.button(event));
    document.addEventListener("change", (event) => this.input(event));
    window.addEventListener("keydown", (event) => {
      if (!this.wall || event.code !== "Escape" || event.target.closest?.("input, textarea, select")) return;
      this.pull ? this.drop(false) : this.stop(); // в протяжке Esc отменяет её, режим остаётся
    });
    this.render();
  }

  get active() {
    return Boolean(this.wall);
  }

  get split() {
    return this.editor.splits[this.wall];
  }

  /** Поверхности стены сейчас: секции или она сама. */
  get ids() {
    return Object.values(this.data.parts[this.wall] ?? { "": this.wall });
  }

  /** Включить режим на стене id или на стене, чьей секцией является id. */
  start(id) {
    const wall = wallOf(id, this.data.parts) ?? id, room = roomOf(id, this.data);
    if (!this.measure(wall)) return;
    // Сначала снять выделение и включить «Краску»: смена инструмента выключает режим.
    this.editor.select(null);
    this.open();
    this.wall = wall;
    this.editor.tool = this;
    $("[data-card=paint]").classList.add("cutting");
    $("input[name=cutDir][value=v]").checked = true;
    this.origin.setFromMatrixPosition(this.meshes.get(this.ids[0]).matrixWorld);
    this.nav.hold = true; // два быстрых клика в режиме — не «войти в комнату»
    this.boxes = [];
    this.levels = [0];
    this.ceiling = Infinity;
    for (const [other, mesh] of this.meshes) {
      const kind = this.data.objects[other].kind;
      if ((AROUND.has(kind) && kind !== "ceiling") || roomOf(other, this.data) !== room) continue;
      const box = new THREE.Box3().setFromObject(mesh);
      if (box.isEmpty()) continue;
      if (kind === "ceiling") {
        this.ceiling = Math.min(this.ceiling, box.min.y * 1000);
        continue;
      }
      this.boxes.push([box.min.x - this.origin.x, box.min.z - this.origin.z, box.max.x - this.origin.x, box.max.z - this.origin.z]);
      this.levels.push(box.min.y * 1000, box.max.y * 1000);
    }
    this.say("");
    this.refresh();
  }

  stop() {
    if (!this.wall) return;
    this.drop(false);
    this.take(null);
    this.wall = this.aim = null;
    this.nav.hold = false;
    this.line.visible = false;
    if (this.editor.tool === this) this.editor.tool = null;
    this.editor.mark([]);
    $("[data-card=paint]").classList.remove("cutting");
    this.render();
  }

  /** Разрезы или набор мешей сменились (команда, отмена, чекпоинт): список и контуры секций — заново. */
  refresh() {
    if (!this.wall) return;
    this.editor.mark(this.ids);
    if (!this.pull) { // в протяжке сцену пересобирает сам режим: линия и взятый разрез остаются
      this.aim = null;
      this.line.visible = false;
      this.take(null);
    }
    this.render();
  }

  /** В какую сторону режем: "v" — вертикально, "h" — горизонтально. */
  get dir() {
    return $("input[name=cutDir]:checked").value;
  }

  /** Мышь над стеной (event; null — ушла с холста): место разреза с прилипанием, линия в сцене, подсказка.
   *  Рядом с готовым разрезом — он взят (grab): нажатие его потянет. В протяжке разрез идёт за курсором. */
  hover(event) {
    if (this.pull && event && !event.buttons) this.drop(true); // кнопку отпустили за окном — протяжка кончилась там
    const wall = this.measure(this.wall), rect = this.canvas.getBoundingClientRect();
    const point = !event || this.nav.locked ? new THREE.Vector2() : new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(point, this.camera);
    const hit = event && this.raycaster.intersectObjects(this.ids.map((id) => this.meshes.get(id)), false)[0];
    if (this.pull) {
      if (!event) return;
      // Протяжка начинается с 4 пикселей хода: нажатие с дрожью руки — ещё клик, разрез с места не сходит.
      const pull = this.pull, far = this.nav.locked ? (pull.far += Math.hypot(event.movementX, event.movementY)) : Math.hypot(event.clientX - pull.x, event.clientY - pull.y);
      if (!pull.live && far >= 4) {
        // Исходные разрезы — на этот миг, а не на миг нажатия: поле списка, потерявшее фокус при нажатии, уже принято.
        Object.assign(pull, { live: true, start: this.split, want: this.split, shown: JSON.stringify(this.split) });
      }
      if (!pull.live) return;
      // Мимо стены (мышь ушла за её край) — место по плоскости грани, на которой курсор был последний раз.
      const point = hit ? hit.point.clone().sub(this.origin) : this.beyond(wall, pull.facet);
      if (!point) return;
      const at = locate(wall, point.toArray());
      if (hit) pull.facet = at.facet;
      return this.tug(wall, at, event.altKey);
    }
    if (!hit) {
      this.aim = null;
      this.line.visible = false;
      this.take(null);
      return;
    }
    const at = locate(wall, hit.point.clone().sub(this.origin).toArray()), free = event.altKey, cuts = this.split?.cuts ?? [];
    this.facet = at.facet;
    // В «Ходьбе» без захвата мыши нажатие только захватывает её — разрез там не берётся.
    this.take(this.nav.mode === "orbit" || this.nav.locked ? this.near(wall, at, hit.point) : null);
    if (this.grab) {
      this.aim = null;
      this.say(this.grab.cut !== undefined ? `Разрез ${this.grab.cut + 1}: потяни — соседние части поменяют ширину. Дотянешь до соседнего разреза или края — часть исчезнет.`
        : "Отметка: потяни вверх или вниз. Дотянешь до пола или верха — деление на низ и верх исчезнет.");
      return this.draw(this.trace(wall, this.split, this.grab));
    }
    let points;
    if (this.dir === "v") {
      const s = free ? Math.round(at.s / STEP) * STEP : snap(at.s, candidates(wall, at.facet, this.boxes));
      this.aim = { s, ok: covered(wall, wall.geometry, s) };
      points = [polyline(wall, s, s, wall.bottom)[0], polyline(wall, s, s, wall.top)[0]];
      this.say(this.aim.ok ? `${mm(s)} мм от левого края` : WHY.hole);
    } else {
      const strip = cuts.filter((cut) => cut < at.s).length + 1, z = free ? Math.round(at.z / STEP) * STEP : snap(at.z, this.levels);
      this.aim = { z, strip, ok: true };
      points = polyline(wall, cuts[strip - 2] ?? 0, cuts[strip - 1] ?? wall.length, z);
      this.say(`${cuts.length ? `часть ${strip} · ` : ""}${mm(z)} мм от пола`);
    }
    this.draw(points, this.aim.ok);
  }

  /** Куда луч курсора попадает на плоскости грани facet, когда он идёт мимо самой стены: точка за её краем
   *  (локальные метры). Луч вдоль плоскости или от неё — null. */
  beyond(wall, facet) {
    const { n, d } = wall.facets[facet], { origin, direction } = this.raycaster.ray;
    const from = origin.clone().sub(this.origin), along = n[0] * direction.x + n[1] * direction.z;
    const t = (d - (n[0] * from.x + n[1] * from.z)) / along;
    return Math.abs(along) > 1e-6 && t > 0 ? from.addScaledVector(direction, t) : null;
  }

  /** Линия в сцене по точкам стены (локальные метры); ok — обычным цветом, иначе цветом запрета. */
  draw(points, ok = true) {
    // Геометрия линии — каждый раз новая: у прежней буфер на своё число точек, а путь через углы стены бывает длиннее.
    this.line.geometry.dispose();
    this.line.geometry = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(...p).add(this.origin)));
    this.line.material.color.set(ok ? INK.ok : INK.blocked);
    this.line.visible = true;
  }

  /** Точки готового разреза grab при разрезах split: вертикальный — снизу доверху, отметка — вдоль своей полосы. */
  trace(wall, split, grab) {
    const { cuts = [], heights = {} } = split ?? {}, k = grab.strip;
    if (grab.cut !== undefined) return [polyline(wall, cuts[grab.cut], cuts[grab.cut], wall.bottom)[0], polyline(wall, cuts[grab.cut], cuts[grab.cut], wall.top)[0]];
    return polyline(wall, cuts[k - 2] ?? 0, cuts[k - 1] ?? wall.length, heights[k]);
  }

  /** Готовый разрез у курсора — не дальше REACH пикселей на экране: { cut } или { strip }; нет такого — null.
   *  at — место курсора на стене (splits.locate), point — оно же в сцене. */
  near(wall, at, point) {
    const { cuts = [], heights = {} } = this.split ?? {}, strip = cuts.filter((cut) => cut < at.s).length + 1;
    const rect = this.canvas.getBoundingClientRect(), here = point.clone().project(this.camera);
    const away = ([x, y, z]) => {
      const p = new THREE.Vector3(x, y, z).add(this.origin).project(this.camera);
      return p.z > 1 ? Infinity : Math.hypot(((p.x - here.x) * rect.width) / 2, ((p.y - here.y) * rect.height) / 2); // за камерой — не в счёт
    };
    const list = cuts.map((cut, i) => ({ grab: { cut: i }, px: away(polyline(wall, cut, cut, at.z)[0]) }));
    if (heights[strip] !== undefined) list.push({ grab: { strip }, px: away(polyline(wall, at.s, at.s, heights[strip])[0]) });
    const best = list.sort((a, b) => a.px - b.px)[0];
    return best && best.px <= REACH ? best.grab : null;
  }

  /** Взятый разрез (или null): курсор над сценой — стрелки в сторону движения, строка разреза в списке подсвечена. */
  take(grab) {
    this.grab = grab;
    this.canvas.style.cursor = !grab ? "" : grab.cut !== undefined ? "ew-resize" : "ns-resize";
    this.light();
  }

  /** Подсветить в списке строку разреза, который взят или который тянут. */
  light() {
    const grab = this.pull?.grab ?? this.grab;
    for (const row of document.querySelectorAll("#cutList .cut-row")) {
      const d = row.querySelector("input").dataset;
      row.classList.toggle("on", Boolean(grab) && (grab.cut !== undefined ? d.cutS === String(grab.cut) : d.cutH === String(grab.strip)));
    }
  }

  /** Нажатие на взятом разрезе начинает протяжку. Что взято, считается по самому нажатию: после команды, отмены или
   *  шага в «Ходьбе» мышь могла не двигаться. Слушатель стоит в фазе перехвата и останавливает событие: ни вращение
   *  камеры (OrbitControls), ни клик редактора этого нажатия не видят. Отпускание ловится на окне: захват указателя
   *  при захваченной мыши («Ходьба») запрещён. */
  press(event) {
    if (!this.wall || this.pull || event.button !== 0) return;
    this.hover(event);
    if (!this.grab) return;
    event.stopImmediatePropagation();
    this.pull = { grab: this.grab, facet: this.facet, start: null, last: null, want: null, shown: null, frame: null, x: event.clientX, y: event.clientY, far: 0, live: false };
    window.addEventListener("pointerup", () => this.drop(true), { once: true });
  }

  /** Протяжка: разрез идёт за курсором (at — его место на стене) с тем же прилипанием, что при постановке; free — без него. */
  tug(wall, at, free) {
    const { grab, start } = this.pull, upright = grab.cut !== undefined;
    const value = upright ? (free ? Math.round(at.s / STEP) * STEP : snap(at.s, candidates(wall, at.facet, this.boxes))) : free ? Math.round(at.z / STEP) * STEP : snap(at.z, this.levels);
    // Верх для отметки — потолок комнаты: стена идёт выше него, и часть над потолком осталась бы невидимой.
    const next = drag(start, grab, value, upright ? wall : { ...wall, top: Math.min(wall.top, this.ceiling) });
    if (upright && !next.gone && !covered(wall, wall.geometry, next.move.cuts[grab.cut])) { // над проёмом: разрез остаётся на последнем годном месте
      this.say(WHY.hole);
      return this.draw([polyline(wall, value, value, wall.bottom)[0], polyline(wall, value, value, wall.top)[0]], false);
    }
    this.pull.last = next;
    this.show(next.move);
    this.draw(this.trace(wall, next.move, grab), !next.gone);
    if (next.gone) this.say(upright ? `Отпусти — часть ${grab.cut + (next.gone > 0 ? 2 : 1)} исчезнет, соседняя займёт её место.` : `Отпусти — ${next.gone > 0 ? "верх" : "низ"} части исчезнет.`);
    else if (upright) {
      const cuts = next.move.cuts, s = cuts[grab.cut];
      this.say(`часть ${grab.cut + 1} — ${mm(s - (cuts[grab.cut - 1] ?? 0))} мм · часть ${grab.cut + 2} — ${mm((cuts[grab.cut + 1] ?? wall.length) - s)} мм`);
    } else this.say(`${mm(next.move.heights[grab.strip])} мм от пола`);
  }

  /** Показать сцене разрезы стены, пока разрез тянут: не чаще раза в кадр и только когда они сменились. Состояние
   *  редактора и история при этом не меняются — их правит одна команда, когда разрез отпустят (drop). */
  show(split) {
    this.pull.want = split;
    this.pull.frame ??= requestAnimationFrame(() => {
      const pull = this.pull;
      if (!pull) return;
      pull.frame = null;
      const key = JSON.stringify(pull.want);
      if (key === pull.shown) return;
      pull.shown = key;
      this.editor.onSplit({ ...this.editor.splits, [this.wall]: pull.want }); // сцену пересобирает main.js, он же зовёт refresh()
    });
  }

  /** Конец протяжки. commit — разрез отпустили: одна команда редактора (сдвиг либо исчезнувшая часть); иначе отмена —
   *  сцена как до протяжки. Отпустили, не сдвинув, — ничего не меняется. */
  drop(commit) {
    const pull = this.pull;
    if (!pull) return;
    this.pull = null;
    cancelAnimationFrame(pull.frame);
    const { start, last } = pull;
    if (commit && last) {
      const ids = sectionIds(this.wall, start, this.editor.source.objects), keep = (last.keep ?? []).map((key) => ids[key]);
      if (this.editor.splitWall(this.wall, last.gone ? last.squash : last.move, keep)) return; // сцену пересобрал редактор
    }
    if (pull.shown !== null && pull.shown !== JSON.stringify(this.split)) this.editor.onSplit(this.editor.splits);
    else this.refresh();
  }

  /** Клик по сцене в режиме (его отдаёт редактор): поставить разрез под курсором. */
  click(id, event) {
    if (event?.clientX !== undefined) this.hover(event);
    if (!this.aim) return;
    if (!this.aim.ok) return this.say(WHY.hole);
    this.put("s" in this.aim ? addCut(this.split, this.aim.s) : setHeight(this.split, this.aim.strip, this.aim.z));
  }

  /** Новый вид разрезов стены целиком; null — убрать. Принимается, только если очистка ничего из него не выбросила:
   *  иначе негодное значение молча стёрло бы разрез. */
  put(next) {
    const size = (split) => (split?.cuts?.length ?? 0) + Object.keys(split?.heights ?? {}).length;
    const kept = next && clean({ [this.wall]: next }, this.editor.source.objects, this.measure).splits[this.wall];
    if (next && size(kept) !== size(next)) {
      this.say(WHY.close);
      this.render();
      return;
    }
    this.editor.splitWall(this.wall, next); // сцену пересобирает редактор, список обновит refresh()
  }

  undo() {
    if (!this.pull) this.editor.undo();
  }

  redo() {
    if (!this.pull) this.editor.redo();
  }

  button(event) {
    const el = event.target.closest("[data-cut], [data-cut-del], [data-cut-hdel]");
    if (!el || !this.wall) return;
    const d = el.dataset;
    if (d.cut === "done") this.stop();
    else if (d.cut === "clear") this.put(null);
    else if (d.cutDel) this.put(removeCut(this.split, Number(d.cutDel)));
    else if (d.cutHdel) this.put(setHeight(this.split, d.cutHdel, null));
  }

  /** Поля списка: место разреза и отметка в миллиметрах. Не принялось — поле возвращает прежнее число. */
  input(event) {
    const el = event.target, d = el.dataset;
    if (!this.wall || !(d.cutS ?? d.cutH)) return;
    const value = el.value.trim() === "" ? NaN : Number(el.value), wall = this.measure(this.wall);
    if (!Number.isFinite(value)) {
      this.say(WHY.number);
      return this.render();
    }
    if (d.cutH) return this.put(setHeight(this.split, d.cutH, value));
    if (value > 0 && value < wall.length && !covered(wall, wall.geometry, value)) {
      this.say(WHY.hole);
      return this.render();
    }
    const cuts = this.split.cuts.map((cut, i) => (i === Number(d.cutS) ? value : cut));
    if (cuts.some((cut, i) => i && cut <= cuts[i - 1])) { // перескочил через соседний разрез: номера частей поехали бы
      this.say(WHY.close);
      return this.render();
    }
    this.put({ ...this.split, cuts });
  }

  say(text) {
    $("#cutHint").textContent = text;
  }

  /** Панель режима: подпись стены и список разрезов. */
  render() {
    $("#cutter").hidden = !this.wall;
    if (!this.wall) return;
    const { cuts = [], heights = {} } = this.pull?.want ?? this.split ?? {}; // в протяжке — то, что показано сцене
    $("#cutLabel").textContent = this.editor.source.objects[this.wall].label;
    $("[data-cut=clear]").disabled = !this.split;
    const row = (text, field, value, unit, remove, title) => `<div class="g-row cut-row"><label>${esc(text)}<input type="number" ${field} value="${value}" step="${STEP}" min="0">${unit}</label>`
      + `<button ${remove} title="${title}">✕</button></div>`;
    $("#cutList").innerHTML = cuts.map((s, i) => row(`Разрез ${i + 1}`, `data-cut-s="${i}"`, s, "мм от левого края", `data-cut-del="${i}"`, "Убрать разрез: части по обе стороны сольются")).join("")
      + Object.entries(heights).map(([strip, z]) => row(cuts.length ? `Часть ${strip}: низ до` : "Низ до", `data-cut-h="${esc(strip)}"`, z, "мм от пола", `data-cut-hdel="${esc(strip)}"`, "Убрать деление на низ и верх")).join("")
      || '<div class="sum" style="padding:4px 8px">Наведи на стену и кликни — встанет разрез. Линия прилипает к углам стены и к краям мебели комнаты; Alt — без прилипания, шаг 10 мм. Готовый разрез можно тянуть мышью.</div>';
    this.light();
  }
}
