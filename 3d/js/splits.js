// Деление стен на секции: логика без графики; сцену пересобирает main.js (resplit), режим «Разделить» — cutter.js.
// Разрезы — блок состояния сайта рядом с choice и edits:
//   splits: { id стены: { cuts: [мм…], heights: { номер полосы: мм | [мм, мм…] } } }
// cuts — вертикальные разрезы: мм от левого края стены, если стоять к ней лицом из комнаты, вдоль её пути (ступеньки
// входят в длину), по возрастанию. heights — горизонтальные разрезы полосы: отметки от чистового пола. Одна отметка — число
// (так писались все разрезы до 2026-12-07), несколько — список по возрастанию. В модели — поле splits у участка стены в
// rooms.json: объекты -lower / -upper, при нескольких отметках между ними -mid, -mid2, …
// Разрез не на всю высоту — spans: { номер разреза с 1: [низ, верх] }, отметки от чистового пола, null — до края стены.
// Вне этих пределов разреза нет: ячейки полос по обе его стороны — одна секция (ключ — левой ячейки: "1-lower").
// Условие (держит tidy): предел — общая отметка обеих полос, и за ним отметки полос совпадают — слитая секция остаётся
// прямоугольником. Поэтому отметку в слитой части ставят, двигают и убирают сразу во всех полосах, которые она
// проходит (linked). В модель такой разрез пока не переносится (site_sync.cutting отказывает).
// Фрагменты составных объектов (шаг «Отделить фрагмент») — запись объекта другого вида, не стены:
//   splits: { id объекта: { pieces: { N: [x, y, z] } } }
// N — номер фрагмента, значение — его центр в мм, абсолютные оси модели (pieces.js: locate находит фрагмент меша модели).
// Фрагмент — поверхность <объект>-piece-N рядом с объектом: сам объект остаётся, в отличие от стены. Запись фрагментов
// и разрезы стены вместе не живут.
// Секция — обычная поверхность со своим id: <стена>-1…N слева направо, по высоте -lower / -mid… / -upper — как назвала бы модель.
// Разрез по плитке (окно «Раскладка», шаг «По плиткам») — tiles: [{ at: [s, z], tile, joint, bond, run?, angle?, origin }]
// рядом с cuts: секция, в чью ячейку попала точка at (мм вдоль пути, мм от пола), режется по сетке раскладки — каждая
// плитка (с половиной шва вокруг) своя поверхность <секция>-tile-<грань>-<столбец>-<ряд>. Сетка — слепок геометрии
// раскладки, origin — как у неё, от начала секции. Режет tilecut.js; сюда он приходит функцией tiling (clean, derive,
// inherit) — как measure и centres. Стена только с tiles, без линий, — одна секция с id стены. В модель не переносится.
// Пол режется так же и тем же кодом (2026-12-08): запись того же вида, cuts — мм от западного края габарита пола (линии
// север — юг), heights — мм от южного края (линии запад — восток); «путь» пола — measureFloor (flat: true). Комната не
// прямоугольник, поэтому у пола своё условие: в каждой части есть пол (hollow) — линию, после которой часть осталась
// бы пустой, не ставят. В модели — части пола floor.parts в rooms.json (plan.split_floor).
// Линии пола под углом (2026-12-09) — у каждой линии свой наклон: поле lean рядом с cuts,
//   lean: { s: { "<место разреза>": градусы }, z: { "<место отметки>": градусы } }
// градусы против часовой, если смотреть на план сверху: у разреза — от оси север — юг, у отметки — от оси запад —
// восток; нет записи — линия по оси плана. Ключ — само число линии: место наклонного разреза — где он проходит
// середину глубины пола, отметки — середину ширины (вокруг этой точки линия и поворачивается). Отметки с одним числом —
// одна и та же прямая, в какой бы полосе ни стояли, поэтому логика сетки (layout, linked, levelOf, spans, join)
// по-прежнему сравнивает числа. Геометрию знают carve, shape, cellAt, segment и проверки зазоров (slack): линии одного
// направления в пределах пола не пересекаются. Наклон едет с линией при сдвиге (moveCut, moveHeight, drag).

import { locate as locatePiece, pieceId, pieceLabel } from "./pieces.js";

export const MIN = 20; // мм: ближе к краю стены, к соседнему разрезу, к полу или к верху разрез не ставится
const fix = (value) => Math.round(value * 10) / 10; // значения — до 0,1 мм, как координаты модели
const number = (value) => (typeof value === "number" && Number.isFinite(value) ? fix(value) : null);

const EPS = 0.05; // мм: значения записаны до 0,1
const CUT = new Set(["wall", "floor"]); // что режется на секции
const same = (a, b) => Math.abs(a - b) < EPS;
/** Отметка z там, где разреза с пределами span нет (или на самом пределе): полосы по обе стороны держат её вместе. */
const loose = (span, z) => Boolean(span) && ((span[0] != null && z <= span[0] + EPS) || (span[1] != null && z >= span[1] - EPS));

const key = (value) => String(fix(value)); // ключ линии в lean — её число

/** Градусы наклона в принятом виде: до тысячных, в пределах ±45; ноль и мусор — 0. */
export const degOf = (value) => (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 45 ? Math.round(value * 1000) / 1000 + 0 : 0);

/** Наклон линии разреза пола, градусы: axis "s" — разрез с местом value, "z" — отметка; нет записи — 0 (и у края пола). */
export const tiltOf = (split, axis, value) => split?.lean?.[axis]?.[key(value)] ?? 0;

/** lean с записью «линии axis с местом value — наклон deg»; нулевую запись уберёт tidy. */
const leaned = (split, axis, value, deg) => ({ ...split?.lean, [axis]: { ...split?.lean?.[axis], [key(value)]: deg } });

/** lean в принятом виде: записи только у линий, которые есть (cuts — разрезы, marks — все отметки), без нулей, ключи
 *  по возрастанию; пусто — null. */
function leanFor(raw, cuts, marks) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const pick = (table, values) => {
    const entries = Object.entries(table && typeof table === "object" ? table : {}), out = {};
    for (const value of [...new Set(values)].sort((a, b) => a - b)) {
      const hit = entries.find(([name]) => same(Number(name), value)), deg = hit ? degOf(hit[1]) : 0;
      if (deg) out[key(value)] = deg;
    }
    return Object.keys(out).length ? out : null;
  };
  const s = pick(raw.s, cuts), z = pick(raw.z, marks);
  return s || z ? { ...(s ? { s } : {}), ...(z ? { z } : {}) } : null;
}

/** Разрез в принятом виде: пустые поля убраны; пустой разрез — null. Пределы разрезов (spans) приводятся к условию:
 *  предел — общая отметка соседних полос, за ним их отметки совпадают; не так — разрез удлиняется до ближайшей годной
 *  отметки или до края стены (секции лучше останутся порознь, чем сольются не прямоугольником).
 *  from — разрез, из которого этот получен: от него едут записи разреза по плитке (tiles) и наклоны линий пола (lean —
 *  остаются у линий, которые есть). Порядок полей один — cuts, heights, spans, lean, tiles: разрезы сравнивают текстом. */
function tidy(cuts, heights, spans = {}, from = null) {
  const split = {};
  if (cuts.length) split.cuts = cuts;
  const lists = Object.fromEntries(Object.entries(heights).map(([strip, value]) => [strip, [].concat(value)]).filter(([, marks]) => marks.length));
  if (Object.keys(lists).length) split.heights = Object.fromEntries(Object.entries(lists).map(([strip, marks]) => [strip, marks.length === 1 ? marks[0] : marks]));
  const held = {};
  for (const [name, span] of Object.entries(spans ?? {})) {
    const j = Number(name);
    if (!Number.isInteger(j) || j < 1 || j > cuts.length || !Array.isArray(span)) continue;
    const left = lists[j] ?? [], right = lists[j + 1] ?? [], shared = left.filter((z) => right.some((mark) => same(mark, z)));
    const agree = (pick) => {
      const a = left.filter(pick), b = right.filter(pick);
      return a.length === b.length && a.every((z, i) => same(z, b[i]));
    };
    const low = span[0] == null ? null : shared.filter((z) => z <= span[0] + EPS && agree((mark) => mark < z - EPS)).at(-1) ?? null;
    const high = span[1] == null ? null : shared.find((z) => z >= span[1] - EPS && agree((mark) => mark > z + EPS)) ?? null;
    if ((low === null && high === null) || (low !== null && high !== null && low >= high)) continue;
    held[j] = [low, high];
  }
  if (Object.keys(held).length) split.spans = held;
  const lean = leanFor(from?.lean, cuts, Object.values(lists).flat());
  if (lean) split.lean = lean;
  if (from?.tiles?.length) split.tiles = from.tiles; // записи разреза по плитке едут как есть: место им находит reseat
  return Object.keys(split).length ? split : null;
}

/** Запись разреза по плитке в принятом виде (порядок полей один — разрезы сравнивают текстом) или null, если негодная.
 *  at — точка внутри секции; остальное — геометрия раскладки (tiles.js): плитка, шов, схема, сдвиг, угол, начало. */
export function record(item) {
  const pair = (value) => (Array.isArray(value) && value.length === 2 && value.every((v) => number(v) !== null) ? value.map(fix) : null);
  const at = pair(item?.at), tile = pair(item?.tile), origin = pair(item?.origin), joint = number(item?.joint);
  if (!at || !tile || !origin || joint === null || joint < 0 || tile.some((side) => side < 5) || typeof item.bond !== "string") return null;
  const out = { at, tile, joint, bond: item.bond };
  if (typeof item.run === "number" && Number.isFinite(item.run)) out.run = Math.round(item.run * 1e4) / 1e4;
  if (number(item.angle)) out.angle = number(item.angle);
  return { ...out, origin };
}

/** Пределы вертикального разреза index (с нуля, как в cuts) по высоте: [низ, верх]; null — до края стены. */
export const spanOf = (split, index) => split?.spans?.[index + 1] ?? [null, null];

/** То же числами: вместо null — low и high (низ и верх стены). */
export const extent = (split, index, low, high) => [spanOf(split, index)[0] ?? low, spanOf(split, index)[1] ?? high];

/** Отметка z полосы strip — общая с полосой слева (разреза между ними на этой высоте нет): в списках она одна. */
export const shared = (split, strip, z) => loose(split?.spans?.[strip - 1], z);

/** Полосы, которые отметка z держит вместе с полосой strip: соседние, между которыми на этой высоте разреза нет. */
function linked(split, strip, z) {
  const count = (split?.cuts ?? []).length + 1;
  let a = Number(strip), b = a;
  while (a > 1 && loose(split?.spans?.[a - 1], z)) a--;
  while (b < count && loose(split?.spans?.[b], z)) b++;
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** Отметки полосы strip снизу вверх: []; одна отметка в разрезе записана числом. */
export const marksOf = (split, strip) => (split?.heights?.[strip] === undefined ? [] : [].concat(split.heights[strip]));

/** Имена частей полосы по высоте снизу вверх при count отметках: нет отметок — [""], одна — lower, upper; дальше между
 *  ними mid, mid2, … Низ и верх имён не меняют, сколько бы отметок ни добавили. */
export const bands = (count) => (count ? ["lower", ...Array.from({ length: count - 1 }, (_, i) => `mid${i ? i + 1 : ""}`), "upper"] : [""]);

/** Ячейки стены в мм: полосы слева направо, в полосе снизу вверх. key — хвост id секции: "2", "3-lower", "3-mid";
 *  без вертикальных разрезов — "lower" / "mid" / "upper". length — длина пути стены, top — её верх от чистового пола.
 *  Где разрез не доходит (spans), ячейка правой полосы входит в ячейку левой: одна секция с ключом левой; k0, k1 —
 *  полосы, которые ячейка занимает. */
export function layout(split, length, top) {
  const cuts = split?.cuts ?? [], edges = [0, ...cuts, length], cells = [];
  let before = [];
  for (let k = 1; k < edges.length; k++) {
    const marks = marksOf(split, k), levels = [0, ...marks, top], span = split?.spans?.[k - 1], row = [];
    bands(marks.length).forEach((band, n) => {
      const z0 = levels[n], z1 = levels[n + 1], absent = span && ((span[0] != null && z1 <= span[0] + EPS) || (span[1] != null && z0 >= span[1] - EPS));
      let cell = absent ? before.find((other) => same(other.z0, z0) && (other.z1 === z1 || same(other.z1, z1))) : null;
      if (cell) Object.assign(cell, { s1: edges[k], k1: k });
      else cells.push((cell = { key: [cuts.length ? k : "", band].filter(Boolean).join("-"), s0: edges[k - 1], s1: edges[k], z0, z1, k0: k, k1: k }));
      row.push(cell);
    });
    before = row;
  }
  return cells;
}

const keysOf = (split) => layout(split, Infinity, Infinity).map((cell) => cell.key);

/** Id секций стены: { key: id }. Совпал бы хоть один с id из модели — у этой стены секции называются <стена>-part-N. */
export function sectionIds(id, split, objects) {
  const keys = keysOf(split), stem = keys.some((key) => key && `${id}-${key}` in objects) ? `${id}-part` : id;
  return Object.fromEntries(keys.map((key) => [key, key ? `${stem}-${key}` : id])); // без линий (только разрез по плитке) секция одна — сама стена
}

const TILE = /-tile-(\d+)-(m?\d+)-(m?\d+)$/; // хвост id плитки: грань, столбец, ряд; отрицательный номер — m3
const coded = (n) => (n < 0 ? `m${-n}` : String(n));
const decoded = (text) => (text[0] === "m" ? -Number(text.slice(1)) : Number(text));

/** Id плитки секции section: грань стены (с нуля), столбец и ряд сетки раскладки. */
export const tileId = (section, facet, i, j) => `${section}-tile-${facet}-${coded(i)}-${coded(j)}`;

/** Плитка по id: { home — id секции, facet, i, j }; не плитка — null. */
export function tileOf(id) {
  const found = TILE.exec(id);
  return found ? { home: id.slice(0, found.index), facet: Number(found[1]), i: decoded(found[2]), j: decoded(found[3]) } : null;
}

/** Секция, плиткой которой является id (по имени); не плитка — null. */
export const homeOf = (id) => tileOf(id)?.home ?? null;

// --- геометрия наклонных линий пола ---
// Точка — [s, z]: мм от западного и от южного края габарита пола. size — { length, top } пола: линия поворачивается
// вокруг своей точки на середине глубины (разрез) или ширины (отметка).
const rad = (deg) => (deg * Math.PI) / 180, slope = (deg) => Math.tan(rad(deg));

/** Расстояние со знаком от линии разреза до точки, мм: axis "s" — разрез с местом value (плюс — восточнее),
 *  "z" — отметка (плюс — севернее). Без наклона (и у края пола) — просто разность. */
export function side(split, size, axis, value, [s, z]) {
  const deg = tiltOf(split, axis, value);
  if (!deg) return axis === "s" ? s - value : z - value;
  return axis === "s" ? (s - value) * Math.cos(rad(deg)) + (z - size.top / 2) * Math.sin(rad(deg)) : (z - value) * Math.cos(rad(deg)) - (s - size.length / 2) * Math.sin(rad(deg));
}

/** Место линии с наклоном deg, проходящей через точку: число, которым она запишется (без наклона — сама координата). */
export const through = (axis, deg, [s, z], size) => (!deg ? (axis === "s" ? s : z) : axis === "s" ? s + slope(deg) * (z - size.top / 2) : z - slope(deg) * (s - size.length / 2));

/** Точка встречи разреза (место c, наклон a) и отметки (место h, наклон b): [s, z]. Край пола — линия без наклона. */
export function meet(size, c, a, h, b) {
  const ta = slope(a), tb = slope(b), sm = size.length / 2, zm = size.top / 2, s = (c - ta * (h - zm) + ta * tb * sm) / (1 + ta * tb);
  return [s, h + tb * (s - sm)];
}

/** Концы линии разреза: { cut: номер в cuts } — в своих пределах по высоте; { strip, n, solo? } — отметка всей линией
 *  (levelOf; solo — только там, где её держат вместе). Ответ — [[s, z], [s, z]]. */
export function segment(split, size, grab) {
  const cuts = split?.cuts ?? [];
  if (grab.cut !== undefined) {
    const c = cuts[grab.cut], a = tiltOf(split, "s", c), [low, high] = extent(split, grab.cut, 0, size.top);
    return [meet(size, c, a, low, tiltOf(split, "z", low)), meet(size, c, a, high, tiltOf(split, "z", high))];
  }
  const h = marksOf(split, grab.strip)[grab.n], b = tiltOf(split, "z", h), strips = grab.solo ? linked(split, grab.strip, h) : levelOf(split, grab.strip, h);
  const left = cuts[strips[0] - 2] ?? 0, right = cuts[strips.at(-1) - 1] ?? size.length;
  return [meet(size, left, tiltOf(split, "s", left), h, b), meet(size, right, tiltOf(split, "s", right), h, b)];
}

/** Полоса, в которую попала точка: сколько разрезов западнее неё, плюс один. */
export const stripAt = (split, size, at) => (split?.cuts ?? []).filter((c) => side(split, size, "s", c, at) > 0).length + 1;

/** На сколько мм места двух линий одного направления должны отстоять сверх MIN, чтобы линии не сошлись в пределах пола:
 *  разрезы — на всей глубине, отметки — на ширине своей полосы reach = [от, до]. Наклоны равны — 0. */
function slack(split, size, axis, a, b, reach = null) {
  const gap = Math.abs(slope(tiltOf(split, axis, a)) - slope(tiltOf(split, axis, b)));
  if (!gap) return 0;
  return axis === "s" ? (gap * size.top) / 2 : gap * Math.max(Math.abs(reach[0] - size.length / 2), Math.abs(reach[1] - size.length / 2));
}

/** Ширина полосы strip с запасом: [самое западное место её левого разреза, самое восточное — правого] по глубине пола. */
function reachOf(split, size, strip) {
  const cuts = split?.cuts ?? [], ends = (c) => [0, size.top].map((z) => c - slope(tiltOf(split, "s", c)) * (z - size.top / 2));
  const left = cuts[strip - 2], right = cuts[strip - 1];
  return [left === undefined ? 0 : Math.min(...ends(left)), right === undefined ? size.length : Math.max(...ends(right))];
}

/** Линии одного направления, которые сошлись бы в пределах габарита пола: первая пара, чьи места отстоят хотя бы на MIN, но
 *  ближе, чем MIN с запасом на разницу наклонов (slack), — { axis: "s" | "z", a, b } (места, мм), иначе null. По ней
 *  называют причину отказа: такой разрез clean отбрасывает молча, а «слишком близко» тут сбивает с толку. */
export function crossed(split, size) {
  if (!split?.lean) return null;
  const sorted = (list) => [...list].sort((a, b) => a - b), cuts = sorted(split.cuts ?? []);
  const pair = (axis, list, reach) => {
    for (let i = 1; i < list.length; i++) {
      const gap = list[i] - list[i - 1];
      if (gap >= MIN && gap < MIN + slack(split, size, axis, list[i - 1], list[i], reach)) return { axis, a: list[i - 1], b: list[i] };
    }
    return null;
  };
  let found = pair("s", cuts);
  for (const [k, value] of Object.entries(split.heights ?? {})) found ??= pair("z", sorted([].concat(value)), reachOf({ ...split, cuts }, size, Number(k)));
  return found;
}

/** Ячейки разреза с геометрией: { cells — layout, has(cell, точка) — точка в ячейке, mid(cell) — точка внутри неё }.
 *  У пола с наклонными линиями ячейка — четырёхугольник между линиями, иначе — прямоугольник своих пределов. */
export function shape(split, size) {
  const cells = layout(split, size.length, size.top);
  if (!split?.lean) return { cells, has: (cell, [s, z]) => s >= cell.s0 - EPS && s <= cell.s1 + EPS && z >= cell.z0 - EPS && z <= cell.z1 + EPS, mid: (cell) => [(cell.s0 + cell.s1) / 2, (cell.z0 + cell.z1) / 2] };
  const has = (cell, at) => side(split, size, "s", cell.s0, at) >= -EPS && side(split, size, "s", cell.s1, at) <= EPS && side(split, size, "z", cell.z0, at) >= -EPS && side(split, size, "z", cell.z1, at) <= EPS;
  const mid = (cell) => { // встреча «средних» линий: между левой и правой, между нижней и верхней
    const mean = (axis, a, b) => (slope(tiltOf(split, axis, a)) + slope(tiltOf(split, axis, b))) / 2, ta = mean("s", cell.s0, cell.s1), tb = mean("z", cell.z0, cell.z1);
    const c = (cell.s0 + cell.s1) / 2, h = (cell.z0 + cell.z1) / 2, sm = size.length / 2, zm = size.top / 2, s = (c - ta * (h - zm) + ta * tb * sm) / (1 + ta * tb);
    return [s, h + tb * (s - sm)];
  };
  return { cells, has, mid };
}

/** Ячейка стены (layout), в которую попала точка at = [s, z]; size — { length, top }. */
export function cellAt(split, at, size) {
  const { cells, has } = shape(split, size);
  return cells.find((cell) => has(cell, at)) ?? null;
}

/** Записи разреза по плитке после правки линий: before → after (after несёт прежние записи как есть), size — { length, top }.
 *  Линии только сдвинулись (секции те же) — запись остаётся у своей секции. Иначе правило то же, что у отделки (inherit):
 *  новая секция режется по плитке, если резалась прежняя, в которую попала её середина; keep — ключи прежних
 *  секций-победителей (объединение, исчезнувшая часть): новая, в которую попала середина такой, берёт её как источник.
 *  at записи — середина её новой ячейки: следующая правка линий точку не заденет. */
export function reseat(before, after, size, keep = []) {
  const records = before?.tiles ?? [];
  if (!records.length) return after ?? null;
  const { tiles: _carried, ...lines } = after ?? {}, bare = Object.keys(lines).length ? lines : null;
  const was = shape(before, size), now = shape(bare, size), old = was.cells, cells = now.cells;
  const owner = new Map(); // ключ прежней ячейки → её запись (первая)
  for (const item of records) {
    const cell = old.find((other) => was.has(other, item.at));
    if (cell && !owner.has(cell.key)) owner.set(cell.key, item);
  }
  const still = String(old.map((cell) => cell.key)) === String(cells.map((cell) => cell.key)); // секции те же
  const winners = keep.map((name) => old.find((cell) => cell.key === name)).filter(Boolean), tiles = [];
  for (const cell of cells) {
    const from = still ? old.find((other) => other.key === cell.key) : winners.find((other) => now.has(cell, was.mid(other))) ?? old.find((other) => was.has(other, now.mid(cell)));
    const item = from && owner.get(from.key);
    if (item) tiles.push({ ...item, at: now.mid(cell).map(fix) });
  }
  return tiles.length ? { ...bare, tiles } : bare;
}

/** Подпись секции: подпись стены + «, часть N» и «, низ» / «, середина» / «, верх» (как plan.py у деления по высоте).
 *  flat — секция пола: её полосы идут с юга на север — «, юг» / «, середина» / «, север» (как plan.split_floor). */
export function sectionLabel(label, key, flat = false) {
  const [first, second] = key.split("-"), strip = /^\d+$/.test(first) ? first : null, band = (strip ? second : first) ?? "";
  const [low, high] = flat ? ["юг", "север"] : ["низ", "верх"];
  const tail = band === "lower" ? `, ${low}` : band === "upper" ? `, ${high}` : band.startsWith("mid") ? `, середина${band.length > 3 ? ` ${band.slice(3)}` : ""}` : "";
  return label + (strip ? `, часть ${strip}` : "") + tail;
}

/** Разрезы из чекпоинта, ссылки, файла или поля ввода → только годные. objects — объекты модели (до деления),
 *  measure(id) → { length, top, bottom? } в мм (bottom — низ стены, если он выше чистового пола) или null, если стена
 *  не делится (остров); centres(id) → центры фрагментов меша модели или null (объект не составной). lost — стен и
 *  фрагментов, которых в модели уже нет. tiling(id, split) → ответ tilecut.cutTiles по ключам секций: запись разреза
 *  по плитке, чья секция не режется (одна плитка, больше предела), уходит; без tiling годные записи проходят как есть.
 *  Режутся стены и полы (у пола measure отдаёт measureFloor). Разрез пола, у которого часть осталась бы без пола
 *  (hollow), уходит целиком и считается в lost: это страховка устаревшей ссылки — правку такую не пускает редактор. */
export function clean(splits, objects, measure, centres = () => null, tiling = null) {
  const out = {};
  let lost = 0;
  for (const [id, split] of Object.entries(splits ?? {})) {
    if (!(id in objects)) {
      lost++;
      continue;
    }
    const size = CUT.has(objects[id].kind) ? measure(id) : null;
    let tidied = size ? cutsOf(split, size) : null;
    if (tidied && hollow(size, size.geometry, tidied).length) {
      lost++;
      continue;
    }
    if (tidied?.tiles && tiling) {
      const cutting = tiling(id, tidied), { tiles, ...lines } = tidied, live = tiles.filter((item) => cutting[cellAt(tidied, item.at, size).key]?.tiles);
      tidied = live.length ? { ...lines, tiles: live } : Object.keys(lines).length ? lines : null;
    }
    const entries = Object.entries(split?.pieces ?? {});
    if (tidied) {
      out[id] = tidied;
      lost += entries.length;
      continue;
    }
    const pieces = piecesOf(id, entries, centres(id), objects);
    lost += entries.length - Object.keys(pieces).length;
    if (Object.keys(pieces).length) out[id] = { pieces };
  }
  return { splits: out, lost };
}

/** Годные разрезы стены (или null). У пола (size.flat) линии несут наклоны (lean): линии одного направления должны
 *  отстоять так, чтобы не сойтись в пределах пола (slack). */
function cutsOf(split, size) {
  const numbers = (list) => [].concat(list).map(number).filter((value) => value !== null).sort((a, b) => a - b);
  const wanted = numbers(Array.isArray(split?.cuts) ? split.cuts : []), raw = Object.entries(split?.heights ?? {}).map(([strip, value]) => [Number(strip), numbers(value)]);
  const bent = { lean: size.flat ? leanFor(split?.lean, wanted, raw.flatMap(([, marks]) => marks)) : null }, cuts = [];
  for (const s of wanted) if (s >= MIN && s <= size.length - MIN && (!cuts.length || s - cuts.at(-1) >= MIN + slack(bent, size, "s", cuts.at(-1), s))) cuts.push(s);
  const heights = {};
  for (const [k, list] of raw) {
    const marks = [];
    if (!Number.isInteger(k) || k < 1 || k > cuts.length + 1) continue;
    const reach = bent.lean?.z ? reachOf({ cuts, lean: bent.lean }, size, k) : null;
    for (const z of list) {
      if (z >= (size.bottom ?? 0) + MIN && z <= size.top - MIN && (!marks.length || z - marks.at(-1) >= MIN + (reach ? slack(bent, size, "z", marks.at(-1), z, reach) : 0))) marks.push(z);
    }
    if (marks.length) heights[k] = marks;
  }
  const spans = {};
  for (const [name, value] of Object.entries(split?.spans ?? {})) if (Array.isArray(value) && value.length === 2) spans[name] = value.map((z) => (z == null ? null : number(z)));
  // Разрез по плитке: годные записи, по одной на секцию (первая) — точка at внутри стены.
  const lines = tidy(cuts, heights, spans, bent), tiles = [], taken = new Set();
  for (const item of Array.isArray(split?.tiles) ? split.tiles.map(record).filter(Boolean) : []) {
    const cell = cellAt(lines, item.at, size);
    if (!cell || taken.has(cell.key)) continue;
    taken.add(cell.key);
    tiles.push(item);
  }
  return tiles.length ? { ...lines, tiles } : lines;
}

/** Годные фрагменты объекта id: по возрастанию N; номер не занят объектом модели <id>-piece-N (после переноса и нового
 *  экспорта — иначе один id на два куска), центр попал в свободный фрагмент модели, и после него остался хоть один. */
function piecesOf(id, entries, centres, objects) {
  const out = {}, taken = new Set();
  if (!centres) return out;
  const numbered = ([n]) => Number.isInteger(Number(n)) && Number(n) >= 1 && String(Number(n)) === n; // ключ — номер ≥ 1 без хвостов
  const sorted = entries.filter(numbered).map(([n, at]) => [Number(n), at]).sort((a, b) => a[0] - b[0]); // мусор — до сортировки: NaN её ломает
  for (const [k, at] of sorted) {
    const centre = Array.isArray(at) && at.length === 3 ? at.map(number) : null;
    if (!centre || centre.includes(null) || pieceId(id, k) in objects) continue;
    const index = locatePiece(centres, centre);
    if (index < 0 || taken.has(index) || taken.size + 1 >= centres.length) continue;
    taken.add(index);
    out[k] = centre;
  }
  return out;
}

/** Новый вертикальный разрез на месте s: обе половины разделённой полосы держат её отметку, номера правее сдвигаются.
 *  span — [низ, верх] разреза не на всю высоту: отметки полосы, в которую он встаёт (null — до края стены).
 *  tilt — наклон линии пола, градусы. */
export function addCut(split, s, span = null, tilt = 0) {
  const cuts = split?.cuts ?? [], at = cuts.filter((cut) => cut < s).length, heights = {}, spans = {};
  for (const [strip, z] of Object.entries(split?.heights ?? {})) {
    const k = Number(strip);
    if (k <= at + 1) heights[k] = z;
    if (k >= at + 1) heights[k + 1] = z;
  }
  for (const [name, value] of Object.entries(split?.spans ?? {})) spans[Number(name) > at ? Number(name) + 1 : name] = value;
  if (span) spans[at + 1] = span;
  return tidy([...cuts.slice(0, at), s, ...cuts.slice(at)], heights, spans, degOf(tilt) ? { ...split, lean: leaned(split, "s", s, degOf(tilt)) } : split);
}

/** Пределы по высоте для разреза под точкой (s, z): отметки ячейки, в которую он встаёт, — [низ, верх], null — край стены.
 *  size — { length, top } пола с наклонными линиями: полоса и отметки берутся по самим линиям. */
export function spanAt(split, s, z, size = null) {
  const marks = marksOf(split, size ? stripAt(split, size, [s, z]) : (split?.cuts ?? []).filter((cut) => cut < s).length + 1);
  const under = (mark) => (size ? side(split, size, "z", mark, [s, z]) >= 0 : mark <= z);
  return [marks.filter(under).at(-1) ?? null, marks.find((mark) => !under(mark)) ?? null];
}

/** Разрезу index (с нуля) — другие пределы по высоте: [низ, верх], null — до края стены. */
export function setSpan(split, index, span) {
  const { [index + 1]: _was, ...rest } = split?.spans ?? {};
  return tidy(split?.cuts ?? [], split?.heights ?? {}, span ? { ...rest, [index + 1]: span } : rest, split);
}

/** Убрать вертикальный разрез по номеру в cuts: две полосы сливаются, слитая держит отметку левой (side "left")
 *  или правой ("right"). */
export function removeCut(split, index, side = "left") {
  const heights = {};
  for (const [strip, z] of Object.entries(split?.heights ?? {})) {
    const k = Number(strip);
    if (k <= index) heights[k] = z;
    else if (k === index + 1 || k === index + 2) {
      if (k === (side === "left" ? index + 1 : index + 2)) heights[index + 1] = z;
    } else heights[k - 1] = z;
  }
  const spans = {};
  for (const [key, value] of Object.entries(split?.spans ?? {})) if (Number(key) !== index + 1) spans[Number(key) > index + 1 ? Number(key) - 1 : key] = value;
  return tidy((split?.cuts ?? []).filter((_, i) => i !== index), heights, spans, split);
}

/** Отметки полосы strip целиком: z — число, список или null (убрать все). */
export function setHeight(split, strip, z) {
  const heights = { ...split?.heights };
  if (z == null) delete heights[strip];
  else heights[strip] = z;
  return tidy(split?.cuts ?? [], heights, split?.spans, split);
}

/** Место для отметки с наклоном deg, не занятое другой прямой. Отметки с одним числом — одна прямая, поэтому у отметки
 *  с другим наклоном число обязано отличаться: оно отступает по 0,1 мм, пока не разойдётся. skip(полоса, отметка) —
 *  какие отметки не в счёт (те, что сами едут). */
function vacant(split, z, deg, skip = () => false) {
  const taken = (value) => tiltOf(split, "z", value) !== deg && Object.keys(split?.heights ?? {}).some((strip) => marksOf(split, strip).some((mark) => same(mark, value) && !skip(Number(strip), mark)));
  let value = z;
  for (let n = 0; n < 50 && taken(value); n++) value = fix(value + 0.1);
  return value;
}

/** Ещё одна отметка в полосе strip на высоте z (по возрастанию) — и в полосах, слитых с ней на этой высоте.
 *  tilt — наклон линии пола, градусы. */
export function addHeight(split, strip, z, tilt = 0) {
  const heights = { ...split?.heights }, deg = degOf(tilt), at = vacant(split, z, deg);
  for (const k of linked(split, strip, at)) if (!marksOf(split, k).some((mark) => same(mark, at))) heights[k] = [...marksOf(split, k), at].sort((a, b) => a - b);
  return tidy(split?.cuts ?? [], heights, split?.spans, deg ? { ...split, lean: leaned(split, "z", at, deg) } : split);
}

/** Отметка z сразу во всех полосах — горизонтальная линия «от и до», через все вертикальные разрезы (окно «Раскладка»,
 *  инструмент «─»). В полосе, где такая отметка уже есть, ничего не меняется; без разрезов — то же, что addHeight.
 *  tilt — наклон линии пола, градусы. */
export function addLevel(split, z, tilt = 0) {
  const count = (split?.cuts ?? []).length + 1, heights = { ...split?.heights }, deg = degOf(tilt), at = vacant(split, z, deg);
  for (let k = 1; k <= count; k++) if (!marksOf(split, k).some((mark) => same(mark, at))) heights[k] = [...marksOf(split, k), at].sort((a, b) => a - b);
  return tidy(split?.cuts ?? [], heights, split?.spans, deg ? { ...split, lean: leaned(split, "z", at, deg) } : split);
}

/** Линия по высоте — подряд идущие полосы вокруг strip, у каждой из которых есть отметка z: отрезки одной высоты в
 *  соседних частях — одна линия, её тянут целиком (drag). Шире, чем linked: там полосы держат отметку вместе, потому
 *  что между ними на этой высоте нет разреза; здесь разрез есть, а высота просто общая. Нет такой отметки — []. */
export function levelOf(split, strip, z) {
  const count = (split?.cuts ?? []).length + 1, has = (k) => marksOf(split, k).some((mark) => same(mark, z));
  let a = Number(strip), b = a;
  if (!has(a)) return [];
  while (a > 1 && has(a - 1)) a--;
  while (b < count && has(b + 1)) b++;
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** Отметку n (с нуля, снизу) полосы strip — на высоту z; порядок отметок не меняется. Отметка, общая с соседними
 *  полосами (там разреза нет или она — его предел), едет в них тоже, предел разреза — с ней. strips — в каких полосах
 *  двигать (подряд идущие, например вся линия levelOf); по умолчанию — те, что держат отметку вместе. Наклон едет
 *  с отметкой; место, занятое прямой другого наклона, обходится (vacant). */
export function moveHeight(split, strip, n, z, strips = null) {
  const old = marksOf(split, strip)[n], heights = { ...split?.heights }, spans = { ...split?.spans };
  if (old === undefined) return split;
  const group = strips ?? linked(split, strip, old), deg = tiltOf(split, "z", old), at = vacant(split, z, deg, (k, mark) => group.includes(k) && same(mark, old));
  group.forEach((k, i) => {
    heights[k] = marksOf(split, k).map((mark) => (same(mark, old) ? at : mark));
    if (i && spans[k - 1]) spans[k - 1] = spans[k - 1].map((end) => (end != null && same(end, old) ? at : end));
  });
  return tidy(split?.cuts ?? [], heights, spans, deg ? { ...split, lean: leaned(split, "z", at, deg) } : split);
}

/** Убрать отметку n полосы strip: части над ней и под ней сливаются. Общая отметка уходит из всех полос, которые
 *  держат её вместе; была пределом разреза — разрез удлиняется до следующей общей отметки или края стены.
 *  strips — из каких полос убрать (вся линия levelOf); по умолчанию — те, что держат отметку вместе. */
export function removeHeight(split, strip, n, strips = null) {
  const old = marksOf(split, strip)[n], heights = { ...split?.heights };
  if (old === undefined) return split;
  for (const k of strips ?? linked(split, strip, old)) heights[k] = marksOf(split, k).filter((mark) => !same(mark, old));
  return tidy(split?.cuts ?? [], heights, split?.spans, split);
}

/** Разрез i — на место value: число меняется, наклон едет с ним. Порядок разрезов и пределы — как были (без tidy). */
function shift(split, i, value) {
  const old = split.cuts[i], deg = tiltOf(split, "s", old), cuts = split.cuts.map((cut, n) => (n === i ? value : cut));
  if (!deg) return { ...split, cuts };
  const { [key(old)]: _was, ...rest } = split.lean.s, s = Object.fromEntries(Object.entries({ ...rest, [key(value)]: deg }).sort((a, b) => Number(a[0]) - Number(b[0])));
  return { ...split, cuts, lean: { ...split.lean, s } };
}

/** Разрезу i (номер в cuts) — другое место; наклон линии остаётся при ней. */
export function moveCut(split, i, value) {
  const next = shift(split, i, value);
  return tidy(next.cuts, next.heights ?? {}, next.spans, next);
}

/** Линии — другой наклон, градусы: grab — { cut: номер в cuts } или { strip, n, solo? } (отметка — всей линией levelOf;
 *  solo — только там, где её держат вместе). Линия поворачивается вокруг своей середины: место — то же число. Если
 *  отметки с этим числом есть и в других полосах, они остаются при своём наклоне: поворачиваемая отступает на 0,1 мм. */
export function turn(split, grab, deg) {
  if (grab.cut !== undefined) return tidy(split.cuts, split.heights ?? {}, split.spans, { ...split, lean: leaned(split, "s", split.cuts[grab.cut], degOf(deg)) });
  const old = marksOf(split, grab.strip)[grab.n], group = grab.solo ? linked(split, grab.strip, old) : levelOf(split, grab.strip, old);
  const marked = (value, others) => Object.keys(split.heights ?? {}).some((strip) => (!others || !group.includes(Number(strip))) && marksOf(split, strip).some((mark) => same(mark, value)));
  let at = old;
  if (marked(old, true)) do at = fix(at + 0.1); while (marked(at, false));
  const moved = at === old ? split : moveHeight(split, grab.strip, grab.n, at, group);
  return tidy(moved.cuts ?? [], moved.heights ?? {}, moved.spans, { ...moved, lean: leaned(moved, "z", at, degOf(deg)) });
}

const stripKeys = (split, strip) => layout(split, Infinity, Infinity).filter((cell) => cell.k0 <= strip && strip <= cell.k1).map((cell) => cell.key); // секции, занимающие полосу

// Место — до 0,1 мм и внутрь пределов: длина и низ стены некруглые, округление после зажима вынесло бы разрез за предел.
const clamp = (value, lo, hi) => Math.min(Math.max(fix(value), Math.ceil(lo * 10 - 1e-6) / 10), Math.floor(hi * 10 + 1e-6) / 10);

/** Разрезы i и j (номера в cuts) по высоте не встречаются: это разные части стены, один проходит мимо другого. */
function apart(split, i, j) {
  const [a0, a1] = extent(split, i, -Infinity, Infinity), [b0, b1] = extent(split, j, -Infinity, Infinity);
  return a1 <= b0 + EPS || b1 <= a0 + EPS;
}

/** Соседние разрезы i и i + 1, которые по высоте не встречаются, меняются местами: тот, что едет (dir 1 — левый
 *  вправо, −1 — правый влево), встаёт на место at за соседом. Пределы едут с разрезами; полоса между ними теперь по
 *  другую сторону от обоих: на высоте проехавшего она держит отметки дальней от него полосы, на остальной — ближней. */
function hop(split, i, dir, at) {
  const cuts = [...split.cuts], [a, b] = [cuts[i], cuts[i + 1]], heights = { ...split.heights }, spans = { ...split.spans };
  const [low, high] = extent(split, dir > 0 ? i : i + 1, -Infinity, Infinity), inside = (z) => z > low + EPS && z < high - EPS;
  const near = marksOf(split, dir > 0 ? i + 3 : i + 1), far = marksOf(split, dir > 0 ? i + 1 : i + 3); // ближняя — куда едет разрез
  const middle = [...far.filter(inside), ...near.filter((z) => !inside(z))].sort((p, q) => p - q);
  if (middle.length) heights[i + 2] = middle;
  else delete heights[i + 2];
  [cuts[i], cuts[i + 1]] = dir > 0 ? [b, at] : [at, a];
  const [left, right] = [spans[i + 1], spans[i + 2]];
  delete spans[i + 1];
  delete spans[i + 2];
  if (right) spans[i + 1] = right;
  if (left) spans[i + 2] = left;
  const deg = tiltOf(split, "s", dir > 0 ? a : b); // наклон едет с проехавшим разрезом: у него новое число
  return tidy(cuts, heights, spans, deg ? { ...split, lean: leaned(split, "s", at, deg) } : split);
}

/** Протяжка вертикального разреза k (см. drag). Сосед, с которым разрез по высоте не встречается, — не преграда:
 *  разрез проходит мимо него (ближе MIN не встаёт) и едет дальше; cut в ответе — номер разреза в move.
 *  Наклонные линии пола держат зазор с запасом (slack): в пределах пола они не сходятся. */
function pull(split, k, value, size) {
  const dir = value < split.cuts[k] ? -1 : 1;
  const gap = (state, i, j) => MIN + (j < 0 || j >= state.cuts.length ? 0 : slack(state, size, "s", state.cuts[i], state.cuts[j])); // зазор разреза i с соседом j (или с краем)
  let now = split, at = k;
  for (;;) {
    const cuts = now.cuts, next = at + dir;
    if (next < 0 || next >= cuts.length || !apart(now, at, next)) break;
    const beyond = cuts[next] + dir * gap(now, at, next), room = dir > 0 ? (cuts[next + 1] ?? size.length) - gap(now, at, next + 1) : (cuts[next - 1] ?? 0) + gap(now, at, next - 1);
    if (dir * (value - cuts[next]) <= 0 || dir * (room - beyond) < 0) break; // не дотянули или за соседом нет места
    now = hop(now, Math.min(at, next), dir, fix(beyond));
    at = next;
  }
  const cuts = now.cuts, lo = (cuts[at - 1] ?? 0) + gap(now, at, at - 1), hi = (cuts[at + 1] ?? size.length) - gap(now, at, at + 1);
  const gone = value < lo ? -1 : value > hi ? 1 : 0, other = at + gone;
  const move = shift(now, at, clamp(value, lo, hi));
  if (!gone) return { move, gone, cut: at };
  // Вправо: исчезает полоса правее разреза, растёт левая — и наоборот. Сосед — разрез не на всю высоту: на его месте
  // остаётся более длинный из двух; пределы не вложены один в другой — часть не исчезает, разрез упирается.
  let squash = removeCut(now, at, gone > 0 ? "left" : "right");
  if (other >= 0 && other < cuts.length) {
    const [a0, a1] = extent(now, at, -Infinity, Infinity), [b0, b1] = extent(now, other, -Infinity, Infinity);
    if (b0 >= a0 && b1 <= a1) squash = setSpan(squash, Math.min(at, other), now.spans?.[at + 1] ?? null);
    else if (!(a0 >= b0 && a1 <= b1)) return { move, gone: 0, cut: at };
  }
  // Росшая часть — ключами прежних секций (до протяжки): по серединам её ячеек.
  const before = shape(split, size), grown = shape(now, size), strip = gone > 0 ? at + 1 : at + 2, keep = [];
  for (const cell of grown.cells.filter((c) => c.k0 <= strip && strip <= c.k1)) {
    const was = before.cells.find((c) => before.has(c, grown.mid(cell)));
    if (was && !keep.includes(was.key)) keep.push(was.key);
  }
  return { move, gone, squash, keep, cut: at };
}

/** Разрез тянут мышью на место value (мм). grab — что тянут: { cut: номер в cuts } или { strip: полоса, n: номер
 *  отметки снизу, по умолчанию 0, solo? }; size — { length, top, bottom? } стены. Отметка едет всей линией — во всех
 *  соседних полосах, где она на той же высоте (levelOf): так тянется и линия «от и до», и отметка, которую пересёк
 *  вертикальный разрез; solo — только свой отрезок (Ctrl). Линия из нескольких отрезков исчезает лишь целиком, когда
 *  дотянута до края стены; в соседнюю отметку хотя бы одной полосы она упирается. Ответ:
 *  move — разрезы со сдвинутым: ближе MIN к соседнему разрезу и к краю стены он не подходит;
 *  gone — 0, либо −1 / 1: дотянули до соседа или края слева (снизу) / справа (сверху) — часть между ними исчезает;
 *  тогда squash — разрезы без неё, keep — ключи секций части, которая росла: её отделка занимает освободившееся место;
 *  cut — номер тянутого разреза в move: он меняется, когда разрез прошёл мимо соседа с другой высоты.
 *  Записи разреза по плитке (tiles) в move и squash пересажены в свои секции (reseat). */
export function drag(split, grab, value, size) {
  const out = tow(split, grab, value, size);
  if (!split?.tiles?.length) return out;
  const squash = out.squash === undefined ? {} : { squash: reseat(split, out.squash, size, out.keep) };
  return { ...out, move: reseat(split, out.move, size), ...squash };
}

function tow(split, grab, value, size) {
  const k = grab.cut, vertical = k !== undefined, n = grab.n ?? 0, marks = vertical ? [] : marksOf(split, grab.strip);
  if (vertical) return pull(split, k, value, size);
  // Отметка едет во всех полосах своей линии (solo — только там, где её держат вместе): пределы — по самой тесной из них.
  // Наклонные линии пола держат зазор с запасом (slack): в своей полосе они не сходятся.
  const old = marks[n], tied = linked(split, grab.strip, old), group = grab.solo ? tied : levelOf(split, grab.strip, old);
  const around = group.map((strip) => {
    const list = marksOf(split, strip), i = list.findIndex((mark) => same(mark, old)), reach = split?.lean?.z ? reachOf(split, size, strip) : null;
    const pad = (other) => (other === undefined || !reach ? 0 : slack(split, size, "z", other, old, reach));
    return { list, i, lo: (list[i - 1] ?? size.bottom ?? 0) + MIN + pad(list[i - 1]), hi: (list[i + 1] ?? size.top) - MIN - pad(list[i + 1]) };
  });
  const lo = Math.max(...around.map((item) => item.lo)), hi = Math.min(...around.map((item) => item.hi));
  const at = clamp(value, lo, hi), gone = value < lo ? -1 : value > hi ? 1 : 0;
  const move = moveHeight(split, grab.strip, n, at, group);
  if (!gone) return { move, gone };
  // Вверх: исчезает часть над отметкой, растёт часть под ней. Отметка — предел разреза: она только упирается.
  if (group.some((strip, i) => i && (split?.spans?.[strip - 1] ?? []).some((end) => end != null && same(end, old)))) return { move, gone: 0 };
  // Линия из нескольких отрезков: в соседнюю отметку хоть одной полосы упирается; уходит целиком — только у края стены.
  if (group.length > tied.length && around.some(({ list, i }) => list[i + gone] !== undefined)) return { move, gone: 0 };
  const grows = layout(split, size.length, size.top).filter((cell) => cell.k1 >= group[0] && cell.k0 <= group.at(-1) && same(gone > 0 ? cell.z1 : cell.z0, old));
  return { move, gone, squash: removeHeight(split, grab.strip, n, group), keep: grows.map((cell) => cell.key) };
}

/** Объединить выделенные секции (keys — их ключи): уходит отметка полосы, у которой выделены части над ней и под ней, и разрез,
 *  по обе стороны которого полосы выделены целиком. Ответ — разрезы после этого (null — стена снова целая);
 *  undefined — объединять нечего: секции не соседние или полоса выделена не вся. */
export function join(split, keys) {
  const picked = new Set(keys), count = (split?.cuts ?? []).length + 1, cells = layout(split, Infinity, Infinity);
  const has = (strip, z0) => picked.has(cells.find((cell) => cell.k0 <= strip && strip <= cell.k1 && same(cell.z0, z0))?.key); // выделена ли секция полосы от отметки z0
  // Всё решается по разрезам до объединения: что убрать, потом — убрать.
  const marks = []; // [полоса, отметка]: по обе стороны отметки секции выделены — во всех полосах, которые держат её вместе
  for (let strip = 1; strip <= count; strip++) for (const z of marksOf(split, strip)) {
    const group = linked(split, strip, z);
    const both = (k) => { const list = marksOf(split, k), i = list.findIndex((mark) => same(mark, z)); return i >= 0 && has(k, list[i - 1] ?? 0) && has(k, z); };
    if (group[0] === strip && group.every(both)) marks.push([strip, z]);
  }
  const gone = []; // разрезы: по всей его высоте секции слева и справа выделены
  for (let cut = 0; cut < count - 1; cut++) {
    const [low, high] = extent(split, cut, -Infinity, Infinity);
    const whole = (strip) => [0, ...marksOf(split, strip)].every((z0, i, levels) => z0 < low - EPS || (levels[i + 1] ?? Infinity) > high + EPS || has(strip, z0));
    if (whole(cut + 1) && whole(cut + 2)) gone.push(cut);
  }
  let out = split ?? null;
  for (const [strip, z] of marks.sort((a, b) => b[1] - a[1])) { // сверху вниз
    const n = marksOf(out, strip).findIndex((mark) => same(mark, z));
    if (n >= 0) out = removeHeight(out, strip, n);
  }
  for (const cut of gone.reverse()) out = removeCut(out, cut); // справа налево: номера разрезов и полос левее убранного не меняются
  return marks.length || gone.length ? out : undefined;
}

/** Назначения материалов после правки разрезов стены id. before / after — разрез до и после (или undefined),
 *  size — { length, top } стены, objects — объекты модели (до деления).
 *  Разрезы только сдвинулись (секции те же) — каждая остаётся при своей записи, как бы далеко разрез ни уехал.
 *  Иначе новая секция берёт запись прежней ячейки, в которую попала её середина; разрезов не стало — стена берёт
 *  запись левой нижней. keep — id прежних секций-победителей: новая секция, в которую попала середина такой, берёт
 *  её запись, а нет записи — остаётся без неё (объединение: чья отделка остаётся, выбрал человек). Попало несколько
 *  победителей — берёт первого по списку keep. */
export function inherit(assign, id, before, after, size, objects, keep = [], tiling = null) {
  // Секция, разрезанная по плитке (tiling — ответ tilecut.cutTiles): её поверхности — плитки, записи — у них.
  const cellsOf = (split) => {
    const ids = split ? sectionIds(id, split, objects) : { "": id }, cutting = split?.tiles && tiling ? tiling(id, split) : {};
    return shape(split, size).cells.map((cell) => {
      const found = cutting[cell.key]?.tiles ? cutting[cell.key] : null, section = ids[cell.key];
      return { ...cell, id: section, cutting: found, leaves: found ? found.tiles.map((tile) => tileId(section, tile.facet, tile.i, tile.j)) : [section] };
    });
  };
  const old = cellsOf(before), now = cellsOf(after), tiled = [...old, ...now].some((cell) => cell.cutting);
  const still = Boolean(before && after) && String(old.map((cell) => cell.key)) === String(now.map((cell) => cell.key)); // секции те же
  if (still && !tiled) return { ...assign };
  const was = shape(before, size), fresh = shape(after, size); // ячейки с геометрией: у пола с наклонными линиями — четырёхугольники
  const winners = keep.map((id) => old.find((cell) => cell.id === (homeOf(id) ?? id))).filter(Boolean), out = { ...assign }; // в порядке keep
  for (const cell of old) for (const leaf of cell.leaves) delete out[leaf];
  // Запись секции, собранной из плиток (и плитки на новом месте): самая частая у её плиток; «без записи» — тоже значение.
  const usual = (cell) => {
    const votes = new Map();
    for (const leaf of cell.leaves) votes.set(assign[leaf], (votes.get(assign[leaf]) ?? 0) + 1);
    return [...votes].reduce((best, vote) => (vote[1] > best[1] ? vote : best))[0];
  };
  for (const cell of now) {
    const from = still ? old.find((other) => other.key === cell.key) : winners.find((other) => fresh.has(cell, was.mid(other))) ?? (after ? old.find((other) => was.has(other, fresh.mid(cell))) : old[0]);
    if (!from) continue;
    const whole = from.cutting ? usual(from) : assign[from.id];
    cell.leaves.forEach((leaf, n) => {
      // Плитка берёт запись прежней плитки, в ячейку которой попала её середина (место — в развёртке: оно от разрезов не зависит).
      const tile = cell.cutting?.tiles[n], under = tile && from.cutting ? from.cutting.find(tile.facet, tile.spot) : -1;
      const entry = under >= 0 ? assign[from.leaves[under]] : whole;
      if (entry !== undefined) out[leaf] = entry;
    });
  }
  return out;
}

/** Плитки секций стены id, разрезанных по плитке: { id секции: [id плиток] } — по порядку tilecut (грань, ряд, столбец). */
export function tileIds(id, split, objects, tiling) {
  const cutting = split?.tiles && tiling ? tiling(id, split) : {}, ids = sectionIds(id, split, objects), out = {};
  for (const [key, found] of Object.entries(cutting)) if (found.tiles && key in ids) out[ids[key]] = found.tiles.map((tile) => tileId(ids[key], tile.facet, tile.i, tile.j));
  return out;
}

/** Данные сайта с секциями вместо разрезанных стен. source — поля apartment.json: objects, light, current, variants,
 *  presets (не меняются); splits — уже очищенные. В ответе те же поля, parts: { id стены: { key: id секции } } и pieces: { id объекта: { N: id фрагмента } }.
 *  tiles: { id секции: [id плиток] } — секции, разрезанные по плитке (tiling — как у clean): такой секции среди объектов нет,
 *  вместо неё плитки; leaves: { id стены: [её поверхности — секции и плитки] }.
 *  Назначение на объект с фрагментами повторяется фрагментам.
 *  Назначение на стену в наборе раскрывается на все её секции: пресет, красивший стену целиком, красит их все. */
export function derive(source, splits, measure, tiling = null) {
  const parts = {}, order = {}, objects = {}, pieces = {}, tiles = {}, leaves = {};
  for (const [id, object] of Object.entries(source.objects)) {
    const split = splits[id];
    if (split?.pieces) {
      objects[id] = object;
      pieces[id] = {};
      for (const n of Object.keys(split.pieces)) {
        pieces[id][n] = pieceId(id, n);
        objects[pieces[id][n]] = { ...object, label: pieceLabel(object.label, n) };
      }
      order[id] = [id, ...Object.values(pieces[id])];
      continue;
    }
    if (!split || !measure(id)) {
      objects[id] = object;
      continue;
    }
    // Секция, разрезанная по плитке: вместо неё — плитки, сама она поверхностью не остаётся (в parts — есть).
    const cut = tileIds(id, split, source.objects, tiling);
    if (!split.cuts && !split.heights && !cut[id]) { // линий нет, и по плитке стена не режется — она целая
      objects[id] = object;
      continue;
    }
    parts[id] = sectionIds(id, split, source.objects);
    for (const key of keysOf(split)) {
      const section = parts[id][key], label = sectionLabel(object.label, key, object.kind === "floor");
      if (!cut[section]) objects[section] = { ...object, label };
      else cut[section].forEach((tile, n) => (objects[tile] = { ...object, label: `${label}, плитка ${n + 1}` }));
    }
    Object.assign(tiles, cut);
    order[id] = leaves[id] = keysOf(split).flatMap((key) => cut[parts[id][key]] ?? [parts[id][key]]);
  }
  const spread = (ids) => ids.flatMap((id) => order[id] ?? [id]);
  const variant = (item) => (item?.assign ? { ...item, assign: Object.fromEntries(Object.entries(item.assign).flatMap(([id, name]) => spread([id]).map((part) => [part, name]))) } : item);
  return {
    objects,
    light: source.light && { ...source.light, rooms: Object.fromEntries(Object.entries(source.light.rooms ?? {}).map(([room, ids]) => [room, spread(ids)])) },
    current: variant(source.current),
    variants: Object.fromEntries(Object.entries(source.variants ?? {}).map(([name, item]) => [name, variant(item)])),
    presets: (source.presets ?? []).map((preset) => (preset.variants ? { ...preset, variants: preset.variants.map((item) => (typeof item === "string" ? item : variant(item))) } : preset)),
    parts,
    pieces,
    tiles,
    leaves,
  };
}

/** Стена (или пол) модели, секцией которой id мог бы быть, — по имени, какие бы разрезы сейчас ни действовали; иначе null.
 *  Свои группы помнят секции и тогда, когда разрез ещё не применён (загрузка страницы) или снят отменой. */
export function sectionOf(id, objects) {
  const home = homeOf(id); // плитка: стена её секции
  if (home) return CUT.has(objects[home]?.kind) ? home : sectionOf(home, objects);
  for (const tail of [/-\d+-(?:lower|upper|mid\d*)$/, /-(?:\d+|lower|upper|mid\d*)$/]) {
    const wall = tail.test(id) ? id.replace(tail, "").replace(/-part$/, "") : null;
    if (wall && CUT.has(objects[wall]?.kind)) return wall;
  }
  return null;
}

/** Стена, секцией которой является id (или плиткой её секции); не секция — null. */
export function wallOf(id, parts) {
  const section = homeOf(id) ?? id;
  return Object.keys(parts).find((wall) => Object.values(parts[wall]).includes(section)) ?? null;
}

// --- путь стены и резка геометрии ---
// Меш стены из glb: метры, оси three.js (x — восток, y — вверх, z — на юг), координаты локальные (от начала меша).
// Стена — вертикальные грани лицом в комнату; грани идут цепочкой (ступеньки, углы). Место на стене — пара «мм вдоль пути
// от левого края, мм от чистового пола»: на грани обе величины линейны по положению, поэтому резать можно в них.

const ATTRS = [["position", 3], ["normal", 3], ["uv", 2], ["uv1", 2]]; // что несёт меш; uv — рисунок, uv1 — запечённый свет

/** Путь стены из её меша. geometry — { position, normal, uv?, uv1?, index? }, плоские массивы; lift — на сколько метров
 *  начало меша выше чистового пола. Ответ: { length, top, bottom, corners, lift, facets } — длина пути, верх и низ от
 *  чистового пола, места вершин пути от левого края (всё в мм); facets — грани слева направо (служебное).
 *  null — стена не делится: грани не вертикальны или не идут одной цепочкой (остров, разрыв). */
export function measureWall(geometry, lift = 0) {
  const { position: p, normal: nrm, index } = geometry;
  const count = index ? index.length : p.length / 3, at = (i) => (index ? index[i] : i);
  const planes = [];
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < count; i += 3) {
    const tri = [at(i), at(i + 1), at(i + 2)], v = tri[0] * 3, flat = Math.hypot(nrm[v], nrm[v + 2]);
    if (flat < 0.999) return null; // не вертикальная грань
    const n = [nrm[v] / flat, nrm[v + 2] / flat], dir = [n[1], -n[0]]; // dir — слева направо, если стоять лицом к грани
    const d = p[v] * n[0] + p[v + 2] * n[1];
    let plane = planes.find((other) => other.n[0] * n[0] + other.n[1] * n[1] > 0.99996 && Math.abs(other.d - d) < 0.001); // 0,5° и 1 мм
    if (!plane) planes.push((plane = { n, dir, d, tris: [] }));
    const ts = tri.map((vertex) => p[vertex * 3] * plane.dir[0] + p[vertex * 3 + 2] * plane.dir[1]);
    plane.tris.push({ tri, t0: Math.min(...ts), t1: Math.max(...ts) });
    for (const vertex of tri) {
      low = Math.min(low, p[vertex * 3 + 1]);
      high = Math.max(high, p[vertex * 3 + 1]);
    }
  }
  // В одной плоскости могут лежать две грани (стена с выступом посередине): делим по разрывам вдоль плоскости.
  const facets = [];
  for (const { n, dir, d, tris } of planes) {
    let facet = null;
    for (const { tri, t0, t1 } of tris.sort((a, b) => a.t0 - b.t0)) {
      if (!facet || t0 > facet.t1 + 0.001) facets.push((facet = { n, dir, d, t0, t1, tris: [] }));
      facet.t1 = Math.max(facet.t1, t1);
      facet.tris.push(tri);
    }
  }
  for (const facet of facets) {
    const point = (t) => [facet.n[0] * facet.d + facet.dir[0] * t, facet.n[1] * facet.d + facet.dir[1] * t];
    Object.assign(facet, { a: point(facet.t0), b: point(facet.t1), len: (facet.t1 - facet.t0) * 1000 });
  }
  const joined = (p0, p1) => Math.hypot(p0[0] - p1[0], p0[1] - p1[1]) < 0.002;
  const starts = facets.filter((facet) => !facets.some((other) => other !== facet && joined(other.b, facet.a)));
  if (starts.length !== 1) return null; // замкнутый путь или несколько кусков
  const chain = [starts[0]];
  while (chain.length < facets.length) {
    const next = facets.find((facet) => !chain.includes(facet) && joined(chain.at(-1).b, facet.a));
    if (!next) return null;
    chain.push(next);
  }
  let length = 0;
  for (const facet of chain) {
    facet.s0 = length;
    length += facet.len;
  }
  return { length, top: (high + lift) * 1000, bottom: (low + lift) * 1000, corners: [0, ...chain.map((facet) => facet.s0 + facet.len)], lift, facets: chain };
}

/** Путь пола из его меша — того же вида, что путь стены, с flat: true: им пользуются те же layout, carve, drag, cutTiles.
 *  Место на полу — пара «мм от западного края габарита, мм от южного края» (план в осях модели: x — восток, y — север);
 *  length — ширина габарита, top — его глубина, bottom — 0. Грань одна — весь пол (min — юго-западный угол габарита в
 *  плане, м); level — высота пола в осях меша, м; knots — { s, z, points }: места вершин контура по обеим осям и сами
 *  вершины [s, z], мм, — к ним прилипает линия разреза (наклонная — проходя через вершину).
 *  leans — { s, z }: наклоны, которые есть смысл предложить линии, — направления стен этого пола, [{ deg, len — мм стен
 *  такого наклона, side — сторона самой длинной: "w" | "e" у s, "s" | "n" у z, edges — сами стены отрезками
 *  [x0, z0, x1, z1] в осях меша, м: их подсвечивают, когда наклон предлагают }], длинные первыми; ноль в списке не
 *  повторяется. null — меш не горизонтальный лицом вверх или пустой. */
export function measureFloor(geometry) {
  const { position: p, normal: nrm, index } = geometry;
  const count = index ? index.length : p.length / 3, at = (i) => (index ? index[i] : i), tris = [], min = [Infinity, Infinity], far = [-Infinity, -Infinity];
  for (let i = 0; i + 2 < count; i += 3) {
    const tri = [at(i), at(i + 1), at(i + 2)];
    if (nrm && nrm[tri[0] * 3 + 1] < 0.999) return null; // не пол: грань не смотрит вверх
    tris.push(tri);
    for (const vertex of tri) [p[vertex * 3], -p[vertex * 3 + 2]].forEach((value, k) => { // план: север — меньший z three.js
      min[k] = Math.min(min[k], value);
      far[k] = Math.max(far[k], value);
    });
  }
  if (!tris.length) return null;
  const length = (far[0] - min[0]) * 1000, top = (far[1] - min[1]) * 1000, facet = { flat: true, min, s0: 0, len: length, tris }, spots = new Map();
  for (const vertex of new Set(tris.flat())) {
    const here = place(geometry, null, facet, vertex).map(fix);
    spots.set(String(here), here);
  }
  const points = [...spots.values()], distinct = (axis) => [...new Set(points.map((here) => here[axis]))].sort((a, b) => a - b);
  return { flat: true, length, top, bottom: 0, corners: [0, length], lift: 0, level: p[tris[0][0] * 3 + 1], knots: { s: distinct(0), z: distinct(1), points }, leans: leansOf(geometry, tris), facets: [facet] };
}

const NEAR = 0.15; // градусы: стены, чьи наклоны ближе, — одно направление (и «по плану», если это ноль)

/** Наклоны стен пола — по краям его меша (рёбра без пары): { s, z } для measureFloor. Край ближе к оси «запад — восток»
 *  задаёт наклон линий «запад — восток» (z), иначе — «север — юг» (s). Короткие стены (в сумме до 300 мм) не в счёт. */
function leansOf({ position: p }, tris) {
  const edges = new Map(), name = (vertex) => `${Math.round(p[vertex * 3] * 1e4)},${Math.round(p[vertex * 3 + 2] * 1e4)}`;
  for (const tri of tris) for (let k = 0; k < 3; k++) {
    const from = tri[k], to = tri[(k + 1) % 3], back = `${name(to)}|${name(from)}`;
    if (edges.has(back)) edges.delete(back);
    else edges.set(`${name(from)}|${name(to)}`, [from, to]);
  }
  const box = [Infinity, Infinity, -Infinity, -Infinity], walls = { s: [], z: [] };
  for (const [from, to] of edges.values()) for (const vertex of [from, to]) {
    box[0] = Math.min(box[0], p[vertex * 3]);
    box[1] = Math.min(box[1], -p[vertex * 3 + 2]);
    box[2] = Math.max(box[2], p[vertex * 3]);
    box[3] = Math.max(box[3], -p[vertex * 3 + 2]);
  }
  for (const [from, to] of edges.values()) {
    const dx = p[to * 3] - p[from * 3], dy = -(p[to * 3 + 2] - p[from * 3 + 2]), len = Math.hypot(dx, dy) * 1000;
    const turned = ((Math.atan2(dy, dx) * 180) / Math.PI + 180) % 180, flat = turned < 45 || turned > 135; // 0…180: направление без знака
    const mid = [(p[from * 3] + p[to * 3]) / 2, -(p[from * 3 + 2] + p[to * 3 + 2]) / 2];
    walls[flat ? "z" : "s"].push({ deg: flat ? (turned < 45 ? turned : turned - 180) : turned - 90, len, edge: [p[from * 3], p[from * 3 + 2], p[to * 3], p[to * 3 + 2]],
      side: flat ? (mid[1] > (box[1] + box[3]) / 2 ? "n" : "s") : mid[0] > (box[0] + box[2]) / 2 ? "e" : "w" });
  }
  const group = (list) => {
    const found = [];
    for (const wall of list.sort((a, b) => b.len - a.len)) { // длинные первыми: наклон направления — наклон его самой длинной стены
      const own = Math.abs(wall.deg) < NEAR ? null : found.find((other) => Math.abs(other.deg - wall.deg) < NEAR);
      if (own) (own.len += wall.len, own.edges.push(wall.edge));
      else if (Math.abs(wall.deg) >= NEAR) found.push({ deg: Math.round(wall.deg * 1000) / 1000, len: wall.len, side: wall.side, edges: [wall.edge] });
    }
    return found.filter((item) => item.len >= 300).sort((a, b) => b.len - a.len).slice(0, 6).map((item) => ({ ...item, len: Math.round(item.len) }));
  };
  return { s: group(walls.s), z: group(walls.z) };
}

/** Место точки плана пола (x, z — оси меша, м): [s, z], мм; за габаритом — как есть, без зажима. */
export const spot = (wall, x, z) => [(x - wall.facets[0].min[0]) * 1000, (-z - wall.facets[0].min[1]) * 1000];

/** Обратно: место на полу [s, z], мм → точка плана [x, z] в осях меша, м. */
export const point = (wall, s, z) => [s / 1000 + wall.facets[0].min[0], -(z / 1000 + wall.facets[0].min[1])];

/** Место вершины меша на грани: [мм вдоль пути, мм от чистового пола]; у пола — [мм от западного края, мм от южного]. */
export function place({ position: p }, wall, facet, vertex) {
  if (facet.flat) return [(p[vertex * 3] - facet.min[0]) * 1000, (-p[vertex * 3 + 2] - facet.min[1]) * 1000];
  const t = (p[vertex * 3] - facet.a[0]) * facet.dir[0] + (p[vertex * 3 + 2] - facet.a[1]) * facet.dir[1];
  return [facet.s0 + t * 1000, (p[vertex * 3 + 1] + wall.lift) * 1000];
}

/** Точка на стене (локальные метры) → { s, z, facet }: мм вдоль пути, мм от чистового пола, номер грани.
 *  У пола — мм от западного и от южного края габарита; точка за габаритом встаёт на его край. */
export function locate(wall, [x, y, z]) {
  if (wall.flat) {
    const at = spot(wall, x, z), within = (value, max) => Math.min(Math.max(value, 0), max);
    return { s: within(at[0], wall.length), z: within(at[1], wall.top), facet: 0 };
  }
  let best = null;
  wall.facets.forEach((facet, index) => {
    const t = ((x - facet.a[0]) * facet.dir[0] + (z - facet.a[1]) * facet.dir[1]) * 1000;
    const off = Math.abs(x * facet.n[0] + z * facet.n[1] - facet.d) * 1000 + Math.max(0, -t, t - facet.len);
    if (!best || off < best.off) best = { off, s: facet.s0 + Math.min(Math.max(t, 0), facet.len), facet: index };
  });
  return { s: best.s, z: (y + wall.lift) * 1000, facet: best.facet };
}

/** Точки стены от места s0 до s1 на высоте z (мм) — через вершины пути между ними; локальные метры. s0 = s1 — одна точка.
 *  У пола — точки плана (s, z) на его плоскости. */
export function polyline(wall, s0, s1, z) {
  if (wall.flat) return [s0, ...(s1 > s0 ? [s1] : [])].map((s) => { const [x, y] = point(wall, s, z); return [x, wall.level, y]; });
  const at = (s) => {
    const facet = wall.facets.find((other) => s <= other.s0 + other.len + 1e-6) ?? wall.facets.at(-1);
    const t = (Math.min(Math.max(s, facet.s0), facet.s0 + facet.len) - facet.s0) / 1000;
    return [facet.a[0] + facet.dir[0] * t, z / 1000 - wall.lift, facet.a[1] + facet.dir[1] * t];
  };
  return [s0, ...wall.corners.filter((corner) => corner > s0 + 1e-6 && corner < s1 - 1e-6), ...(s1 > s0 ? [s1] : [])].map(at);
}

/** Стена на месте s сплошная на всю высоту (от low до high — у разреза не на всю высоту)? Нет — там проём: модель такой разрез не построит.
 *  В вершине пути проверяется грань справа от неё. */
export function covered(wall, geometry, s, low = 0, high = wall.top) {
  const facet = wall.facets.find((other) => s < other.s0 + other.len - 1e-6) ?? wall.facets.at(-1);
  const spans = [];
  for (const tri of facet.tris) {
    const points = tri.map((vertex) => place(geometry, wall, facet, vertex)), zs = [];
    for (let k = 0; k < 3; k++) {
      const [s0, z0] = points[k], [s1, z1] = points[(k + 1) % 3], on0 = Math.abs(s0 - s) < 0.01, on1 = Math.abs(s1 - s) < 0.01;
      if (on0) zs.push(z0);
      if (on1) zs.push(z1);
      if (!on0 && !on1 && (s0 - s) * (s1 - s) < 0) zs.push(z0 + ((z1 - z0) * (s - s0)) / (s1 - s0));
    }
    if (zs.length) spans.push([Math.min(...zs), Math.max(...zs)]);
  }
  let total = 0, upto = -Infinity;
  for (const [z0, z1] of spans.sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, Math.min(z1, high) - Math.max(z0, upto, low));
    upto = Math.max(upto, z1);
  }
  return total >= high - low - 2; // от чистового пола: стена-перемычка над проёмом (низ выше пола) не сплошная нигде
}

/** К чему прилипает вертикальный разрез на грани facet: её концы и края габаритов предметов
 *  (boxes: [[minX, minZ, maxX, maxZ], …], локальные метры), спроецированные на грань и попавшие внутрь неё. */
export function candidates(wall, facet, boxes) {
  const { a, dir, s0, len } = wall.facets[facet], list = [s0, s0 + len];
  for (const [x0, z0, x1, z1] of boxes) {
    const ts = [[x0, z0], [x0, z1], [x1, z0], [x1, z1]].map(([x, z]) => ((x - a[0]) * dir[0] + (z - a[1]) * dir[1]) * 1000);
    for (const t of [Math.min(...ts), Math.max(...ts)]) if (t > 0 && t < len) list.push(s0 + t);
  }
  return list;
}

/** Ближайшее из list в пределах reach мм; нет такого — value с шагом 10 мм. */
export function snap(value, list, reach = 40) {
  const near = list.reduce((best, item) => (Math.abs(item - value) < Math.abs(best - value) ? item : best), Infinity);
  return Math.abs(near - value) <= reach ? near : Math.round(value / 10) * 10;
}

/** Отсечь многоугольник полуплоскостью sign · (v[axis] − bound) ≥ 0 (Сазерленд — Ходжман); вершина — вектор чисел.
 *  eps — вершина ближе к границе считается лежащей на ней: шум float32 не рождает полосок в тысячную миллиметра. */
export function clip(poly, axis, bound, sign, eps = 0) {
  const out = [], side = (value) => (Math.abs(value - bound) <= eps ? 0 : sign * (value - bound));
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length], dp = side(p[axis]), dq = side(q[axis]);
    if (dp >= 0) out.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const w = (bound - p[axis]) / (q[axis] - p[axis]);
      out.push(p.map((value, i) => value + (q[i] - value) * w));
    }
  }
  return out;
}

/** Отсечь многоугольник полуплоскостью sign · far(вершина) ≥ 0, где far — расстояние со знаком до наклонной линии пола
 *  (side). Точка встречи считается одинаково по обе стороны линии — между частями нет щели. */
export function sever(poly, far, sign, eps = 0) {
  const out = [], values = poly.map((vertex) => { const d = far(vertex); return Math.abs(d) <= eps ? 0 : sign * d; });
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length], dp = values[k], dq = values[(k + 1) % poly.length];
    if (dp >= 0) out.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const w = dp / (dp - dq);
      out.push(p.map((value, i) => value + (q[i] - value) * w));
    }
  }
  return out;
}

/** Стороны ячейки пола с наклонными линиями: [{ far(точка) — расстояние со знаком до линии, sign }]; край габарита — без
 *  отсечения. Ими режут carve и окно «Раскладка». */
export function bounds(split, size, cell) {
  const line = (axis, value, sign) => ({ far: (vertex) => side(split, size, axis, value, vertex), sign });
  return [cell.s0 > 0 && line("s", cell.s0, 1), cell.s1 < size.length && line("s", cell.s1, -1), cell.z0 > 0 && line("z", cell.z0, 1), cell.z1 < size.top && line("z", cell.z1, -1)].filter(Boolean);
}

/** Разрезать меш стены на секции: по ячейке layout — { key, position, normal, uv?, uv1? } (Float32Array без индекса).
 *  Каждый треугольник обрезается прямоугольником ячейки в координатах «вдоль пути, высота», атрибуты интерполируются
 *  по тем же весам — рисунок не съезжает, атлас света остаётся прежним. Без разреза — одна секция с key "". */
export function cutWall(geometry, wall, split) {
  return carve(geometry, wall, split).map(({ key, polys }) => ({ key, ...pack(geometry, polys.map((poly) => poly.points)) }));
}

/** Секции стены многоугольниками: по ячейке layout — { key, cell, polys: [{ facet — номер грани, points }] }.
 *  Вершина многоугольника — [вдоль пути, высота, …атрибуты подряд (ATTRS, какие есть у меша)]: её режут дальше
 *  (tilecut.js — по сетке плитки) и пакуют в массивы (pack). */
export function carve(geometry, wall, split) {
  const attrs = ATTRS.filter(([name]) => geometry[name]);
  const open = (value, edge, far) => (value === edge ? far : value); // край стены — без отсечения: на округлении ничего не теряется
  const bent = Boolean(wall.flat && split?.lean); // пол с наклонными линиями: ячейка — четырёхугольник между линиями
  const cells = layout(split, wall.length, wall.top).map((cell) => ({ key: cell.key, cell, polys: [], planes: bent ? bounds(split, wall, cell)
    : [[0, open(cell.s0, 0, -Infinity), 1], [0, open(cell.s1, wall.length, Infinity), -1], [1, open(cell.z0, 0, -Infinity), 1], [1, open(cell.z1, wall.top, Infinity), -1]] }));
  wall.facets.forEach((facet, index) => {
    for (const tri of facet.tris) {
      const corners = tri.map((vertex) => [...place(geometry, wall, facet, vertex), ...attrs.flatMap(([name, size]) => Array.from({ length: size }, (_, i) => geometry[name][vertex * size + i]))]);
      for (const cell of cells) {
        let poly = corners;
        for (const plane of cell.planes) {
          if (poly.length < 3) break;
          if (plane.far) poly = sever(poly, plane.far, plane.sign);
          else if (Number.isFinite(plane[1])) poly = clip(poly, plane[0], plane[1], plane[2]);
        }
        if (poly.length >= 3) cell.polys.push({ facet: index, points: poly });
      }
    }
  });
  return cells.map(({ key, cell, polys }) => ({ key, cell, polys }));
}

/** Части пола без пола: ключи ячеек разреза split, в которые пол не попал или попал клочком — меньше MIN × MIN мм²
 *  либо уже MIN по одной из осей. Комната не прямоугольник, и ячейка сетки может лежать вне её: такую часть не создают —
 *  линию, после которой она появилась бы, не ставят и не дотягивают (cutter.js, tiler.js, editor.splitWall).
 *  wall — путь (measureFloor), geometry — массивы меша. У стены, без геометрии и без разреза — []. */
export function hollow(wall, geometry, split) {
  if (!wall?.flat || !geometry || !split) return [];
  return carve(geometry, wall, split).filter(({ polys }) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    let area = 0;
    for (const { points } of polys) points.forEach((point, k) => {
      const next = points[(k + 1) % points.length];
      area += (point[0] * next[1] - next[0] * point[1]) / 2;
      box[0] = Math.min(box[0], point[0]);
      box[1] = Math.min(box[1], point[1]);
      box[2] = Math.max(box[2], point[0]);
      box[3] = Math.max(box[3], point[1]);
    });
    return !(Math.abs(area) >= MIN * MIN && box[2] - box[0] >= MIN && box[3] - box[1] >= MIN);
  }).map(({ key }) => key);
}

/** Многоугольники (вершина — как у carve) → массивы меша { position, normal, uv?, uv1? } (Float32Array без индекса):
 *  веером, вырожденные треугольники пропускаются. Какие атрибуты есть — по geometry. */
export function pack(geometry, polys) {
  const attrs = ATTRS.filter(([name]) => geometry[name]), out = attrs.map(() => []);
  for (const poly of polys) for (let k = 1; k + 1 < poly.length; k++) {
    const [a, b, c] = [poly[0], poly[k], poly[k + 1]], u = [b[2] - a[2], b[3] - a[3], b[4] - a[4]], v = [c[2] - a[2], c[3] - a[3], c[4] - a[4]];
    if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2 < 1e-9) continue; // вырожденный
    for (const vertex of [a, b, c]) {
      let from = 2;
      attrs.forEach(([, size], i) => {
        for (let n = 0; n < size; n++) out[i].push(vertex[from + n]);
        from += size;
      });
    }
  }
  return Object.fromEntries(attrs.map(([name], i) => [name, new Float32Array(out[i])]));
}

/** Какой по счёту атрибут в вершине carve: смещение name в векторе [s, z, …] или −1, если его у меша нет. */
export function offsetOf(geometry, name) {
  let from = 2;
  for (const [attr, size] of ATTRS) {
    if (!geometry[attr]) continue;
    if (attr === name) return from;
    from += size;
  }
  return -1;
}
