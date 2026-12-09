// Режим «Разделить»: стену режут на секции вертикальными и горизонтальными разрезами (логика и формат — splits.js).
// Включается кнопкой в карточке стены или её секции; пока включён, клики по сцене идут сюда (editor.tool), покраска
// выключена, вместо карточки поверхности — панель #cutter в карточке «Краски». Сами разрезы хранит редактор (editor.splits): правка —
// команда editor.splitWall, поэтому отмена, чекпоинты и ссылка работают как с покраской.
// Готовый разрез тянут мышью, как сплиттер: соседние части меняют ширину, отделка у каждой остаётся своя; дотянул до
// соседнего разреза или края стены — часть между ними исчезает (splits.drag).
// Так же режут пол (путь — splits.measureFloor, flat): линии «север — юг» и «запад — восток» по осям плана, место — от
// западного и южного края габарита пола. Проёмов у пола нет, зато комната не прямоугольник: линия годится, только если
// после неё в каждой части есть пол (splits.hollow).
// Линии пола идут и под углом, у каждой линии наклон свой (splits[пол].lean). Угол в панели — «Линии идут вдоль»: ось
// плана, стена пола или «свой угол» числом — это угол следующей линии; уже поставленные он не трогает. Готовую линию
// поворачивает Ctrl+колесо над ней (вокруг её середины). Отметка тянется всей линией — во всех соседних частях, где
// она на той же высоте; Ctrl — один отрезок (splits.drag).
import * as THREE from "three";
import { roomOf } from "./looks.js";
import { addCut, addHeight, candidates, clean, covered, crossed, degOf, drag, extent, hollow, homeOf, levelOf, locate, marksOf, meet, moveCut, moveHeight, point, polyline, removeCut, removeHeight, sectionIds, segment, shared, side, snap, spot, stripAt, through, tiltOf, turn, wallOf } from "./splits.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const mm = (value) => String(Math.round(value * 10) / 10).replace(".", ",");
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const INK = { ok: cssColor("--ink-measure"), blocked: cssColor("--ink-lock") }; // читаем один раз, а не на каждое движение мыши
const STEP = 10; // мм: шаг разреза без прилипания (Alt)
const REACH = 8; // пикселей экрана: ближе к готовому разрезу курсор его берёт — разрез можно тянуть
const AROUND = new Set(["wall", "floor", "ceiling", "skirting", "fixture"]); // к этому разрез не прилипает: не мебель
const WHY = { close: "Слишком близко к краю или к соседнему разрезу.", hole: "Через проём разрез не ставится.", number: "Нужно число в миллиметрах.", bare: "Так часть осталась бы без пола.",
              lean: "С таким наклоном линия не встаёт: сошлась бы с соседней, или часть осталась бы без пола. Наклон прежний." };
const SIDES = { w: "западной", e: "восточной", s: "южной", n: "северной" };
const OWN_HELP = "Свой угол следующей линии, градусы: плюс — против часовой стрелки на плане, от −45 до 45. Ctrl+колесо над полом меняет его на лету, с Shift — по 0,1°; над готовой линией — поворачивает её";
const OWN_SPIN = "Свой угол — для следующей линии: Ctrl+колесо над полом меняет его на лету, с Shift — по 0,1°. Над готовой линией Ctrl+колесо поворачивает её одну.";
const degrees = (deg) => `${String(Math.round(deg * 10) / 10).replace(".", ",").replace("-", "−")}°`;
// Слова режима: у стены место — от левого края и от пола, у пола — от западного и от южного края его габарита.
const WORDS = {
  wall: { s: "от левого края", z: "от пола", dirs: ["Вертикально", "Горизонтально"], tips: ["Разрез сверху донизу: стена делится на части по длине", "Разрез по высоте: часть под курсором делится на низ и верх"],
          clear: "Убрать все разрезы: стена снова целая", partial: "не на всю высоту", one: "низ до", mark: "отметка", unmark: "Убрать отметку: части над ней и под ней сольются",
          grab: "Отметка: потяни вверх или вниз — отрезки одной высоты в соседних частях едут одной линией, Ctrl — только этот. Дотянешь до пола или верха — часть исчезнет.", gone: ["под отметкой", "над отметкой"],
          empty: "Наведи на стену и кликни — встанет разрез. Линия прилипает к углам стены и к краям мебели комнаты; Alt — без прилипания, шаг 10 мм. Готовый разрез можно тянуть мышью. Отметок по высоте в одной части может быть несколько." },
  floor: { s: "от западного края", z: "от южного края", dirs: ["Север — юг", "Запад — восток"], tips: ["Линия с севера на юг: пол делится на западную и восточную части", "Линия с запада на восток: часть под курсором делится на южную и северную"],
           clear: "Убрать все линии: пол снова целый", partial: "не на всю глубину", one: "линия", mark: "линия", unmark: "Убрать линию: части по обе стороны сольются",
           grab: "Линия: потяни — отрезки на одном уровне в соседних частях едут одной линией, Ctrl — только этот. Дотянешь до края пола — часть исчезнет.", gone: ["южнее линии", "севернее линии"],
           empty: "Наведи на пол и кликни — встанет линия разреза. Она прилипает к углам пола и к краям мебели комнаты; Alt — без прилипания, шаг 10 мм. Готовую линию можно тянуть мышью. Линий в одной части может быть несколько. Линию можно вести вдоль косой стены или под своим углом — «Линии идут вдоль»; у каждой линии угол свой, готовую поворачивает Ctrl+колесо над ней." },
};

export class Cutter {
  /** editor — редактор: хранит разрезы, отдаёт сюда клики по сцене, рисует контуры секций; measure(id) → путь стены
   *  (splits.measureWall) с её геометрией или null; open() — включить «Краску» на плашке. */
  constructor({ data, meshes, scene, camera, canvas, nav, editor, measure, open, toast }) {
    Object.assign(this, { data, meshes, camera, canvas, nav, editor, measure, open, toast });
    this.wall = null; // id стены, которую режут; null — режим выключен
    this.aim = null; // место под курсором: { s } или { z, strip }; ok — разрез там поставить можно
    this.grab = null; // готовый разрез под курсором, его можно тянуть: { cut: номер в cuts } или { strip: полоса, n: номер её отметки снизу }
    this.pull = null; // протяжка: { grab, start — разрезы стены до неё, last — последний годный ответ splits.drag, want / shown — что показать и что показано сцене }
    this.facet = 0; // грань стены под курсором: по её плоскости считается место, когда в протяжке мышь ушла мимо стены
    this.ceiling = Infinity; // потолок комнаты от чистового пола, мм: стена идёт выше него, до плиты
    this.boxes = []; // габариты предметов комнаты в осях стены: к их краям прилипает разрез
    this.levels = []; // их низ и верх от чистового пола, мм
    this.angle = [0, 0]; // пол: угол следующей линии, градусы, — «север — юг» и «запад — восток»; готовые линии он не трогает
    this.own = [false, false]; // «свой угол» включён руками — по направлениям: «север — юг», «запад — восток»
    this.burst = null; // серия поворотов колесом: { before — длина истории до неё, until — когда она кончится }: в отмене от серии одна запись
    this.origin = new THREE.Vector3(); // начало меша стены в сцене
    this.raycaster = new THREE.Raycaster();
    this.line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: INK.ok, depthTest: false, transparent: true }));
    this.line.renderOrder = 1000;
    this.line.frustumCulled = false;
    this.line.visible = false;
    scene.add(this.line);
    // стены того наклона, на чью кнопку навели: лента по краю пола (линию в пиксель среди контуров частей не видно)
    this.walls = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: cssColor("--ink-measure"), depthTest: false, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    this.walls.renderOrder = 1001;
    this.walls.frustumCulled = false;
    this.walls.visible = false;
    scene.add(this.walls);
    document.addEventListener("pointerover", (event) => this.wall && this.hint(event.target.closest?.("[data-cut-lean]")));

    canvas.addEventListener("pointermove", (event) => this.wall && !this.pull && this.hover(event));
    canvas.addEventListener("pointerleave", () => this.wall && !this.pull && this.hover(null));
    canvas.addEventListener("pointerdown", (event) => this.press(event), true); // в фазе перехвата: раньше вращения камеры и клика редактора
    canvas.addEventListener("wheel", (event) => this.spin(event), { capture: true, passive: false }); // Ctrl+колесо — свой угол линий: раньше масштаба камеры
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

  /** Поверхности стены сейчас: секции (и плитки секций, разрезанных по плитке) или она сама. */
  get ids() {
    return this.data.leaves[this.wall] ?? [this.wall];
  }

  /** Слова режима — под то, что режут: стену или пол. */
  get words() {
    return WORDS[this.measure(this.wall)?.flat ? "floor" : "wall"];
  }

  /** Путь стены или пола, которые режут. */
  get path() {
    return this.measure(this.wall);
  }

  /** Включить режим на стене (или полу) id либо на той, чьей секцией является id. */
  start(id) {
    const wall = wallOf(id, this.data.parts) ?? id, room = roomOf(id, this.data), path = this.measure(wall);
    if (!path) return;
    // Сначала снять выделение и включить «Краску»: смена инструмента выключает режим.
    this.editor.select(null);
    this.open();
    this.wall = wall;
    this.angle = [0, 0];
    this.own = [false, false];
    this.editor.tool = this;
    $("[data-card=paint]").classList.add("cutting");
    $("input[name=cutDir][value=v]").checked = true;
    document.querySelectorAll("input[name=cutDir]").forEach((input, k) => { // подписи переключателя — под стену или пол
      input.parentElement.title = this.words.tips[k];
      input.nextSibling.textContent = this.words.dirs[k];
    });
    $("[data-cut=clear]").title = this.words.clear;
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
    this.line.visible = this.walls.visible = false;
    if (this.editor.tool === this) this.editor.tool = null;
    this.editor.mark([]);
    $("[data-card=paint]").classList.remove("cutting");
    this.render();
  }

  /** Разрезы или набор мешей сменились (команда, отмена, чекпоинт): список и контуры секций — заново. */
  refresh() {
    if (!this.wall) return;
    this.editor.mark(this.ids.filter((id) => !homeOf(id))); // контур — секциям; плиток бывают тысячи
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
    const wall = this.path, rect = this.canvas.getBoundingClientRect();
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
      return this.tug(wall, at, event.altKey, event.ctrlKey || event.metaKey);
    }
    if (!hit) {
      this.aim = null;
      this.line.visible = false;
      this.take(null);
      return;
    }
    const at = locate(wall, hit.point.clone().sub(this.origin).toArray()), free = event.altKey, cuts = this.split?.cuts ?? [];
    this.facet = at.facet;
    this.take(this.near(wall, at, hit.point));
    if (this.grab) {
      this.aim = null;
      this.say(this.grab.cut !== undefined ? `Разрез ${this.grab.cut + 1}: потяни — соседние части поменяют ширину. Дотянешь до соседнего разреза или края — часть исчезнет.`
        : this.words.grab);
      return this.draw(this.trace(wall, this.split, this.grab, event.ctrlKey || event.metaKey));
    }
    let points;
    if (this.dir === "v") {
      const tilt = wall.flat ? this.angle[0] : 0, s = this.stick(wall, at, 0, free, tilt); // у пола линия идёт под углом инструмента
      const next = wall.flat ? addCut(this.split, s, null, tilt) : null, clash = next && this.cross(next); // пол: линия пересекла бы соседнюю — причина словами
      this.aim = { s, tilt, ok: wall.flat ? !clash && this.whole(wall, next) : covered(wall, wall.geometry, s), why: clash || (wall.flat ? WHY.bare : WHY.hole) };
      points = wall.flat ? this.flat(wall, [meet(wall, s, tilt, 0, 0), meet(wall, s, tilt, wall.top, 0)]) : [polyline(wall, s, s, wall.bottom)[0], polyline(wall, s, s, wall.top)[0]];
      this.say(this.aim.ok ? `${mm(s)} мм ${this.words.s}${tilt ? ` · ${degrees(tilt)}` : ""}` : this.aim.why);
    } else {
      const tilt = wall.flat ? this.angle[1] : 0, strip = wall.flat ? stripAt(this.split, wall, [at.s, at.z]) : cuts.filter((cut) => cut < at.s).length + 1, z = this.stick(wall, at, 1, free, tilt);
      const left = cuts[strip - 2] ?? 0, right = cuts[strip - 1] ?? wall.length;
      const next = addHeight(this.split, strip, z, tilt), clash = wall.flat ? this.cross(next) : null;
      this.aim = { z, strip, tilt, ok: !clash && this.whole(wall, next), why: clash || WHY.bare };
      points = wall.flat ? this.flat(wall, [meet(wall, left, tiltOf(this.split, "s", left), z, tilt), meet(wall, right, tiltOf(this.split, "s", right), z, tilt)]) : polyline(wall, left, right, z);
      this.say(this.aim.ok ? `${cuts.length ? `часть ${strip} · ` : ""}${mm(z)} мм ${this.words.z}${tilt ? ` · ${degrees(tilt)}` : ""}` : this.aim.why);
    }
    this.draw(points, this.aim.ok);
  }

  /** Место линии с прилипанием: axis 0 — вдоль пути (к углам стены и краям мебели; у пола — к вершинам его контура и
   *  краям мебели), 1 — по высоте (к низу и верху мебели; у пола — то же, что по оси 0, вдоль другой оси). free — шаг 10 мм.
   *  tilt — наклон линии пола: место — число линии такого наклона, проходящей под курсором. */
  stick(wall, at, axis, free, tilt = 0) {
    const value = wall.flat ? through(axis ? "z" : "s", tilt, [at.s, at.z], wall) : axis ? at.z : at.s;
    if (free) return Math.round(value / STEP) * STEP;
    return snap(value, wall.flat ? this.sticky(wall, axis, tilt) : axis ? this.levels : candidates(wall, at.facet, this.boxes));
  }

  /** К чему прилипает линия пола с наклоном tilt: она проходит через вершину контура или касается габарита предмета
   *  комнаты — числа таких линий. */
  sticky(wall, axis, tilt) {
    const name = axis ? "z" : "s", max = axis ? wall.top : wall.length, list = wall.knots.points.map((at) => through(name, tilt, at, wall));
    for (const [x0, z0, x1, z1] of this.boxes) {
      const values = [[x0, z0], [x0, z1], [x1, z0], [x1, z1]].map(([x, z]) => through(name, tilt, spot(wall, x, z), wall));
      list.push(...[Math.min(...values), Math.max(...values)].filter((value) => value > 0 && value < max));
    }
    return list;
  }

  /** Точки пола [s, z] → точки сцены (локальные метры) на его плоскости. */
  flat(wall, spots) {
    return spots.map(([s, z]) => { const [x, y] = point(wall, s, z); return [x, wall.level, y]; });
  }

  /** Угол следующей линии направления k (0 — «север — юг», 1 — «запад — восток»): deg — градусы, 0 — по оси плана.
   *  Готовые линии он не трогает: у каждой наклон свой. */
  tilt(k, deg) {
    this.angle[k] = degOf(deg);
    this.aim = null;
    this.line.visible = false;
    this.render();
  }

  /** Стоит ли у направления k галочка «свой угол»: её поставил пользователь, либо угол не ноль и не совпал ни с одной стеной. */
  owns(k) {
    const path = this.path, now = this.angle[k];
    return Boolean(path?.flat) && (this.own[k] || (now !== 0 && !path.leans[k ? "z" : "s"].some((wall) => wall.deg === now)));
  }

  /** Галочка «свой угол» выбранного направления: включили — поле градусов с нынешним углом; выключили при своём угле —
   *  следующая линия снова пойдёт по оси плана. */
  ownAngle(on) {
    const k = this.dir === "v" ? 0 : 1, now = this.angle[k], known = now === 0 || this.path.leans[k ? "z" : "s"].some((wall) => wall.deg === now);
    this.own[k] = on;
    if (!on && !known) this.angle[k] = 0;
    this.render();
    if (on) this.say(OWN_SPIN);
  }

  /** Ctrl+колесо над полом: шаг 0,5°, с Shift — 0,1°, вверх — против часовой. Курсор у готовой линии — поворачивается
   *  она одна, вокруг своей середины: команда редактора, от серии щелчков в отмене одна запись; негодный поворот (линия
   *  сошлась бы с соседней, часть без пола) — отказ. Иначе, при галочке «свой угол», меняется угол следующей линии.
   *  Ни то ни другое — колесо остаётся камере. */
  spin(event) {
    const path = this.wall && !this.pull && event.ctrlKey ? this.path : null, k = this.dir === "v" ? 0 : 1, grab = this.grab;
    if (!path?.flat || (!grab && !this.owns(k))) return;
    event.preventDefault(); // иначе Ctrl+колесо масштабирует страницу
    event.stopImmediatePropagation(); // и камеру
    const step = event.shiftKey ? 0.1 : 0.5, up = (event.deltaY || event.deltaX) < 0, next = (deg) => Math.max(-45, Math.min(45, Math.round((deg + (up ? step : -step)) * 10) / 10));
    if (!grab) {
      this.own[k] = true; // галочка остаётся и на угле, совпавшем со стеной или нулём
      this.tilt(k, next(this.angle[k]));
      return this.hover(event); // линия под курсором — уже под новым углом
    }
    const split = this.split, upright = grab.cut !== undefined, now = upright ? tiltOf(split, "s", split.cuts[grab.cut]) : tiltOf(split, "z", marksOf(split, grab.strip)[grab.n]);
    const turned = turn(split, grab, next(now)), kept = turned && clean({ [this.wall]: turned }, this.editor.source.objects, this.measure).splits[this.wall];
    if (!turned || this.count(kept) !== this.count(turned) || !this.whole(path, turned)) return this.say((turned && this.cross(turned)) ?? WHY.lean);
    const history = this.editor.history, time = performance.now();
    if (!this.burst || time > this.burst.until || history.length !== this.burst.before + 1) this.burst = { before: history.length, until: 0 }; // новая серия: прошло время или была другая команда
    this.editor.splitWall(this.wall, turned, [], true);
    if (history.length > this.burst.before + 1) history.splice(this.burst.before + 1); // серия — одна запись отмены: состояние до первого щелчка
    this.burst.until = time + 800;
    this.hover(event); // линия снова взята — уже повёрнутая
  }

  /** Курсор на кнопке наклона (el; null — ушёл с неё): стены этого наклона подсвечены в сцене по краю пола. */
  hint(el) {
    const path = el && this.path, k = this.dir === "v" ? "s" : "z", wall = path?.flat ? path.leans[k].find((item) => String(item.deg) === el.dataset.cutLean) : null;
    this.walls.visible = Boolean(wall);
    if (!wall) return;
    const points = [], half = 0.035; // лента в 70 мм вдоль каждой стены
    for (const [x0, z0, x1, z1] of wall.edges) {
      const len = Math.hypot(x1 - x0, z1 - z0) || 1, nx = (-(z1 - z0) / len) * half, nz = ((x1 - x0) / len) * half;
      const corner = (x, z, side) => new THREE.Vector3(x + nx * side, path.level + 0.003, z + nz * side).add(this.origin);
      points.push(corner(x0, z0, 1), corner(x1, z1, 1), corner(x1, z1, -1), corner(x0, z0, 1), corner(x1, z1, -1), corner(x0, z0, -1));
    }
    this.walls.geometry.dispose();
    this.walls.geometry = new THREE.BufferGeometry().setFromPoints(points);
  }

  /** Сколько в разрезе линий: вертикальных разрезов и отметок. */
  count(split) {
    return (split?.cuts?.length ?? 0) + Object.keys(split?.heights ?? {}).reduce((sum, strip) => sum + marksOf(split, strip).length, 0);
  }

  /** Почему разрез пола split не годится, если дело в линиях одного направления, которые пересеклись бы (splits.crossed);
   *  иначе null. Линии названы числами из списка. */
  cross(split) {
    const pair = this.path?.flat ? crossed(split, this.path) : null;
    return pair && `Линии «${pair.axis === "s" ? "север — юг" : "запад — восток"}» на ${mm(pair.a)} и ${mm(pair.b)} мм пересеклись бы в пределах пола — так нельзя: сдвинь линию или возьми другой угол.`;
  }

  /** У пола после разреза split в каждой части есть пол; у стены такого условия нет. */
  whole(wall, split) {
    return !hollow(wall, wall.geometry, split).length;
  }

  /** Куда луч курсора попадает на плоскости грани facet, когда он идёт мимо самой стены: точка за её краем
   *  (локальные метры). Луч вдоль плоскости или от неё — null. */
  beyond(wall, facet) {
    const { origin, direction } = this.raycaster.ray, from = origin.clone().sub(this.origin);
    if (wall.flat) { // пол: его плоскость горизонтальна
      const t = (wall.level - from.y) / direction.y;
      return Math.abs(direction.y) > 1e-6 && t > 0 ? from.addScaledVector(direction, t) : null;
    }
    const { n, d } = wall.facets[facet], along = n[0] * direction.x + n[1] * direction.z;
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

  /** Точки готового разреза grab при разрезах split: вертикальный — снизу доверху, отметка — всей линией: через
   *  соседние полосы, где она на той же высоте (её так и потянут); solo — только свой отрезок. */
  trace(wall, split, grab, solo = false) {
    if (wall.flat) return this.flat(wall, segment(split, wall, { ...grab, solo })); // пол: линия может идти под углом
    const { cuts = [] } = split ?? {}, k = grab.strip;
    if (grab.cut !== undefined) return extent(split, grab.cut, wall.bottom, wall.top).map((z) => polyline(wall, cuts[grab.cut], cuts[grab.cut], z)[0]); // не на всю высоту — в своих пределах
    const z = marksOf(split, k)[grab.n], line = solo ? [] : levelOf(split, k, z), strips = line.length ? line : [k];
    return polyline(wall, cuts[strips[0] - 2] ?? 0, cuts[strips.at(-1) - 1] ?? wall.length, z);
  }

  /** Готовый разрез у курсора — не дальше REACH пикселей на экране: { cut } или { strip, n }; нет такого — null.
   *  at — место курсора на стене (splits.locate), point — оно же в сцене. */
  near(wall, at, point) {
    const split = this.split, { cuts = [] } = split ?? {}, here = [at.s, at.z], strip = wall.flat ? stripAt(split, wall, here) : cuts.filter((cut) => cut < at.s).length + 1;
    const rect = this.canvas.getBoundingClientRect(), eye = point.clone().project(this.camera);
    const away = ([x, y, z]) => {
      const p = new THREE.Vector3(x, y, z).add(this.origin).project(this.camera);
      return p.z > 1 ? Infinity : Math.hypot(((p.x - eye.x) * rect.width) / 2, ((p.y - eye.y) * rect.height) / 2); // за камерой — не в счёт
    };
    const reach = (i) => { // разрез берётся там, где он есть: между своими пределами (у пола они тоже могут быть под углом)
      const [low, high] = extent(split, i, -Infinity, Infinity);
      return wall.flat ? (low === -Infinity || side(split, wall, "z", low, here) >= 0) && (high === Infinity || side(split, wall, "z", high, here) <= 0) : at.z >= low && at.z <= high;
    };
    const onCut = (cut) => (wall.flat ? this.flat(wall, [meet(wall, cut, tiltOf(split, "s", cut), at.z, 0)])[0] : polyline(wall, cut, cut, at.z)[0]); // точка разреза на высоте курсора
    const onMark = (z) => (wall.flat ? this.flat(wall, [meet(wall, at.s, 0, z, tiltOf(split, "z", z))])[0] : polyline(wall, at.s, at.s, z)[0]);
    const list = cuts.map((cut, i) => ({ grab: { cut: i }, px: reach(i) ? away(onCut(cut)) : Infinity }));
    marksOf(split, strip).forEach((z, n) => list.push({ grab: { strip, n }, px: away(onMark(z)) }));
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
      row.classList.toggle("on", Boolean(grab) && (grab.cut !== undefined ? d.cutS === String(grab.cut) : d.cutH === `${grab.strip}:${grab.n}`));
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

  /** Протяжка: разрез идёт за курсором (at — его место на стене) с тем же прилипанием, что при постановке; free — без него.
   *  Отметка едет всей линией; solo (Ctrl) — только свой отрезок. Наклон линии пола при протяжке остаётся при ней. */
  tug(wall, at, free, solo = false) {
    const { grab, start } = this.pull, upright = grab.cut !== undefined;
    const tilt = !wall.flat ? 0 : upright ? tiltOf(start, "s", start.cuts[grab.cut]) : tiltOf(start, "z", marksOf(start, grab.strip)[grab.n]);
    const value = this.stick(wall, at, upright ? 0 : 1, free, tilt);
    // Верх для отметки — потолок комнаты: стена идёт выше него, и часть над потолком осталась бы невидимой.
    const next = drag(start, upright ? grab : { ...grab, solo }, value, upright || wall.flat ? wall : { ...wall, top: Math.min(wall.top, this.ceiling) });
    // Над проёмом (у пола — где часть осталась бы без пола) разрез остаётся на последнем годном месте.
    const blocked = wall.flat ? !this.whole(wall, next.gone ? next.squash : next.move) : upright && !next.gone && !this.solid(wall, next.move, next.cut);
    if (blocked) {
      this.say(wall.flat ? WHY.bare : WHY.hole);
      const k = grab.strip, cuts = start?.cuts ?? [], left = cuts[k - 2] ?? 0, right = cuts[k - 1] ?? wall.length;
      if (wall.flat) return this.draw(this.flat(wall, upright ? [meet(wall, value, tilt, 0, 0), meet(wall, value, tilt, wall.top, 0)] : [meet(wall, left, tiltOf(start, "s", left), value, tilt), meet(wall, right, tiltOf(start, "s", right), value, tilt)]), false);
      return this.draw(upright ? [polyline(wall, value, value, wall.bottom)[0], polyline(wall, value, value, wall.top)[0]] : polyline(wall, left, right, value), false);
    }
    this.pull.last = next;
    this.show(next.move);
    this.draw(this.trace(wall, next.move, upright ? { cut: next.cut } : grab, solo), !next.gone);
    if (next.gone) this.say(upright ? `Отпусти — часть ${next.cut + (next.gone > 0 ? 2 : 1)} исчезнет, соседняя займёт её место.` : `Отпусти — часть ${this.words.gone[next.gone > 0 ? 1 : 0]} исчезнет.`);
    else if (upright) {
      const cuts = next.move.cuts, c = next.cut, s = cuts[c];
      this.say(`часть ${c + 1} — ${mm(s - (cuts[c - 1] ?? 0))} мм · часть ${c + 2} — ${mm((cuts[c + 1] ?? wall.length) - s)} мм`);
    } else this.say(`${mm(marksOf(next.move, grab.strip)[grab.n])} мм ${this.words.z}${!solo && levelOf(start, grab.strip, marksOf(start, grab.strip)[grab.n]).length > 1 ? " · едет вся линия; Ctrl — только этот отрезок" : ""}`);
  }

  /** Сплошная ли стена под разрезом cut (номер в cuts) разрезов split — на его высоте: через проём разрез не идёт.
   *  У пола проёмов нет: его разрез проверяют целиком (whole). */
  solid(wall, split, cut) {
    return wall.flat || covered(wall, wall.geometry, split.cuts[cut], ...(split.spans?.[cut + 1] ? extent(split, cut, 0, wall.top) : []));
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
    if (!this.aim.ok) return this.say(this.aim.why ?? WHY.hole);
    this.put("s" in this.aim ? addCut(this.split, this.aim.s, null, this.aim.tilt) : addHeight(this.split, this.aim.strip, this.aim.z, this.aim.tilt));
  }

  /** Новый вид разрезов стены целиком; null — убрать. Принимается, только если очистка ничего из него не выбросила:
   *  иначе негодное значение молча стёрло бы разрез. */
  put(next) {
    const wall = this.path;
    const clash = next && this.cross(next); // пол: линии одного направления пересеклись бы — эта причина точнее прочих
    if (clash || (next && !this.whole(wall, next))) { // пол: линия (или её удаление) оставила бы часть без пола
      this.say(clash || WHY.bare);
      this.render();
      return;
    }
    const kept = next && clean({ [this.wall]: next }, this.editor.source.objects, this.measure).splits[this.wall];
    if (next && this.count(kept) !== this.count(next)) {
      this.say(this.cross(next) ?? WHY.close);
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
    const el = event.target.closest("[data-cut], [data-cut-del], [data-cut-hdel], [data-cut-lean]");
    if (!el || !this.wall) return;
    const d = el.dataset;
    if (d.cutLean !== undefined) { // выбрали стену — «свой угол» больше не нужен
      this.own[this.dir === "v" ? 0 : 1] = false;
      this.tilt(this.dir === "v" ? 0 : 1, Number(d.cutLean));
    }
    else if (d.cut === "done") this.stop();
    else if (d.cut === "clear") this.put(null);
    else if (d.cutDel) this.put(removeCut(this.split, Number(d.cutDel)));
    else if (d.cutHdel) this.put(removeHeight(this.split, ...d.cutHdel.split(":").map(Number)));
  }

  /** Поля списка: место разреза и отметка в миллиметрах. Не принялось — поле возвращает прежнее число. */
  input(event) {
    const el = event.target, d = el.dataset;
    if (this.wall && el.name === "cutDir") return this.render(); // у другого направления линий — свой наклон: кнопки другие
    if (this.wall && d.cutOwn !== undefined) return this.ownAngle(el.checked);
    if (this.wall && d.cutDeg !== undefined) return this.tilt(this.dir === "v" ? 0 : 1, Math.max(-45, Math.min(45, Number(el.value) || 0))); // свой угол числом
    if (!this.wall || !(d.cutS ?? d.cutH)) return;
    const value = el.value.trim() === "" ? NaN : Number(el.value), wall = this.path;
    if (!Number.isFinite(value)) {
      this.say(WHY.number);
      return this.render();
    }
    if (d.cutH) {
      const [strip, n] = d.cutH.split(":").map(Number), marks = marksOf(this.split, strip);
      if (value <= (marks[n - 1] ?? -Infinity) || value >= (marks[n + 1] ?? Infinity)) { // перескочила соседнюю: части поменялись бы местами
        this.say(WHY.close);
        return this.render();
      }
      return this.put(moveHeight(this.split, strip, n, value));
    }
    if (value > 0 && value < wall.length && !this.solid(wall, { ...this.split, cuts: this.split.cuts.map((cut, i) => (i === Number(d.cutS) ? value : cut)) }, Number(d.cutS))) {
      this.say(WHY.hole);
      return this.render();
    }
    const cuts = this.split.cuts.map((cut, i) => (i === Number(d.cutS) ? value : cut));
    if (cuts.some((cut, i) => i && cut <= cuts[i - 1])) { // перескочил через соседний разрез: номера частей поехали бы
      this.say(WHY.close);
      return this.render();
    }
    this.put(moveCut(this.split, Number(d.cutS), value)); // наклон линии едет с ней
  }

  say(text) {
    $("#cutHint").textContent = text;
  }

  /** Панель режима: подпись стены и список разрезов. */
  render() {
    $("#cutter").hidden = !this.wall;
    if (!this.wall) return;
    const shown = this.pull?.want ?? this.split, { cuts = [], heights = {} } = shown ?? {}; // в протяжке — то, что показано сцене
    $("#cutLabel").textContent = this.editor.source.objects[this.wall].label;
    $("[data-cut=clear]").disabled = !this.split;
    // Пол: наклон линий выбранного направления — по плану, вдоль одной из стен или свой угол числом; у стены этого нет.
    const path = this.path, k = this.dir === "v" ? 0 : 1, now = this.angle[k], walls = path.flat ? path.leans[k ? "z" : "s"] : [];
    $("#cutLean").hidden = !path.flat;
    if (path.flat) {
      const own = this.owns(k), chip = (deg, text, title) => `<button class="chip" data-cut-lean="${deg}" aria-pressed="${deg === now}" title="${title}">${text}</button>`;
      $("#cutLeanPick").innerHTML = chip(0, "осей плана", `Линии «${this.words.dirs[k]}» идут по осям плана`)
        + walls.map((wall) => chip(wall.deg, `${SIDES[wall.side]} стены ${degrees(wall.deg)}`, "Линии этого направления пойдут параллельно этой стене — она подсвечена в сцене, пока курсор на кнопке")).join("")
        + `<label class="opt cut-own" title="${OWN_HELP}"><input type="checkbox" class="check" data-cut-own${own ? " checked" : ""}><span>свой угол</span></label>`
        + (own ? `<span class="cut-deg"><input type="number" data-cut-deg value="${now}" min="-45" max="45" step="0.5" aria-label="${OWN_HELP}" title="${OWN_HELP}">°</span>` : "");
    }
    this.walls.visible = false;
    const row = (text, field, value, unit, remove, title) => `<div class="g-row cut-row"><label>${esc(text)}<input type="number" ${field} value="${value}" step="${STEP}" min="0">${unit}</label>`
      + `<button ${remove} title="${title}">✕</button></div>`;
    const words = this.words;
    const bent = (axis, value) => (tiltOf(shown, axis, value) ? ` · ${degrees(tiltOf(shown, axis, value))}` : ""); // наклон линии — в её строке
    $("#cutList").innerHTML = cuts.map((s, i) => row(`Разрез ${i + 1}${shown.spans?.[i + 1] ? ` (${words.partial})` : ""}${bent("s", s)}`, `data-cut-s="${i}"`, s, `мм ${words.s}`, `data-cut-del="${i}"`, "Убрать разрез: части по обе стороны сольются")).join("")
      + Object.keys(heights).flatMap((strip) => marksOf(shown, strip).map((z, n, marks) => {
        const what = (marks.length === 1 ? words.one : `${words.mark} ${n + 1}`) + bent("z", z), text = cuts.length ? `Часть ${strip}: ${what}` : what[0].toUpperCase() + what.slice(1);
        if (shared(shown, strip, z)) return ""; // общая отметка слитых частей — одной строкой, у левой
        return row(text, `data-cut-h="${strip}:${n}"`, z, `мм ${words.z}`, `data-cut-hdel="${strip}:${n}"`, words.unmark);
      })).join("")
      || `<div class="sum" style="padding:4px 8px">${words.empty}</div>`;
    this.light();
  }
}
