// Раскладка плитки: логика без графики; окно «Раскладка» — tiler.js, картинка в сцене — materials.js,
// из консоли — scripts/tiles.mjs. Раскладка — свойство материала в наборе рядом с pattern, pin и shift:
//   layout: { tile: [ширина, высота], joint, bond, run?, origin: [вправо, вверх], grout?, skip? }
// tile — настоящий размер плитки, мм; joint — шов, мм: шаг сетки — плитка + шов. bond — схема: "stack" — шов в шов,
// "brick" — нечётные ряды сдвинуты вправо на долю run шага (по умолчанию 1/2), "brick-v" — так же сдвинуты вверх
// нечётные столбцы. origin — от начала поверхности до левого нижнего угла опорной плитки, мм. Начало поверхности
// (base): у стены — левый край главной грани, если стоять к ней лицом, и чистовой пол; у пола — угол габарита в плане
// (запад, юг). grout — цвет шва; skip — id предметов, за которыми плитку не кладут (только для счёта).
// Место на поверхности — пара мм: у стены «вдоль пути от левого края, от чистового пола» (как splits.js), у пола —
// план в осях модели (в окне «Раскладка» — от юго-западного угла габарита пола, как его режет splits.measureFloor).
// Область (region) — { tris: треугольники, bounds: [x0, y0, x1, y1], base, corners? }.

import { addFace, quarter, span } from "./placement.js";
import { clip, place } from "./splits.js";

const EPS = 0.05; // мм: ближе — одно и то же место
const GAP = 3; // мм: кусок уже этого плиткой не считается — его место занимает шов
const fix = (value) => Math.round(value * 10) / 10 + 0;

/** Готовые форматы: плитка, схема и подпись. Размер — [ширина, высота] на стене. */
export const FORMATS = [
  { id: "subway-75", title: "Кабанчик 7,5×15", tile: [150, 75], bond: "brick" },
  { id: "subway-100", title: "Кабанчик 10×20", tile: [200, 100], bond: "brick" },
  { id: "subway-65", title: "Кабанчик 6,5×20", tile: [200, 65], bond: "brick" },
  { id: "subway-tall", title: "Высокий кабанчик 7,5×30", tile: [75, 300], bond: "stack" },
  { id: "mosaic-50", title: "Мозаика 5×5", tile: [50, 50], bond: "stack" },
  { id: "square-100", title: "Квадрат 10×10", tile: [100, 100], bond: "stack" },
  { id: "square-150", title: "Квадрат 15×15", tile: [150, 150], bond: "stack" },
  { id: "square-200", title: "Квадрат 20×20", tile: [200, 200], bond: "stack" },
  { id: "square-600", title: "Крупный 60×60", tile: [600, 600], bond: "stack" },
  { id: "large-tall", title: "Крупный 60×120", tile: [600, 1200], bond: "stack" },
  { id: "large-wide", title: "Широкий 120×60", tile: [1200, 600], bond: "stack" },
  { id: "slab", title: "Плита 120×240", tile: [1200, 2400], bond: "stack" },
];

/** Готовые форматы доски (вкладка «Пол»): ламинат, паркетная доска, кварцвинил — вразбежку на треть; штучный паркет — ёлочкой.
 *  Длинная сторона — вдоль x. Шов 1 мм — фаска: без неё стыков в 3D не видно. */
export const PLANKS = [
  { id: "laminate", title: "Ламинат 138×19,3", tile: [1380, 193], bond: "brick", run: 0.3333 },
  { id: "vinyl", title: "Кварцвинил 122×18", tile: [1220, 180], bond: "brick", run: 0.3333 },
  { id: "engineered", title: "Инженерная 120×15", tile: [1200, 150], bond: "brick", run: 0.3333 },
  { id: "board", title: "Паркетная доска 220×19", tile: [2200, 190], bond: "brick", run: 0.3333 },
  { id: "herring-620", title: "Ёлочка 62×12,4", tile: [620, 124], bond: "herringbone" },
  { id: "herring-600", title: "Ёлочка 60×10", tile: [600, 100], bond: "herringbone" },
  { id: "herring-750", title: "Ёлочка 75×15", tile: [750, 150], bond: "herringbone" },
  { id: "herring-420", title: "Ёлочка 42×7", tile: [420, 70], bond: "herringbone" },
];

export const BONDS = ["stack", "brick", "brick-v", "herringbone"];

/** На сколько градусов (против часовой) сетка счёта повёрнута вокруг начала раскладки. У ёлочки сетка — доски вдоль
 *  осей лесенкой по диагонали; привычная ёлочка (зигзаг вдоль x, доски под ±45°) — она же, повёрнутая на −45°. */
export const turnOf = (layout) => (layout.angle ?? 0) - (layout.bond === "herringbone" ? 45 : 0);

/** Точка, повёрнутая на angle градусов против часовой вокруг at. */
const spin = ([x, y], angle, at) => {
  const a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), dx = x - at[0], dy = y - at[1];
  return [at[0] + dx * c - dy * s, at[1] + dx * s + dy * c];
};

/** Доски ёлочки в сетке счёта (начало — в нуле), задевающие прямоугольник [x0, y0, x1, y1]: [{ i, j, x, y, w, h, turned }].
 *  Шаги a = длина + шов, b = ширина + шов. Узлы решётки — i · (b, b) + k · (a, −a): в узле лежит доска вдоль x,
 *  от узла на (a, b − a) — доска вдоль y (turned). */
export function herring(layout, [x0, y0, x1, y1]) {
  const [long, wide] = layout.tile, a = long + layout.joint, b = wide + layout.joint, out = [];
  const i0 = Math.floor(((x0 + y0) / 2 - a - b) / b), i1 = Math.ceil((x1 + y1) / 2 / b), k0 = Math.floor(((x0 - y1) / 2 - a - b) / a), k1 = Math.ceil(((x1 - y0) / 2 + a + b) / a);
  const put = (i, j, x, y, w, h, turned) => { if (x < x1 && x + w > x0 && y < y1 && y + h > y0) out.push({ i, j, x, y, w, h, turned }); };
  for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) {
    const x = i * b + k * a, y = i * b - k * a;
    put(i, 2 * k, x, y, long, wide, false);
    put(i, 2 * k + 1, x + a, y + b - a, wide, long, true);
  }
  return out;
}

/** Раскладка в принятом виде или null, если она негодная: числа до 0,1 мм, лишние поля убраны. */
export function tidy(layout) {
  const num = (value) => typeof value === "number" && Number.isFinite(value);
  if (!layout || !Array.isArray(layout.tile) || layout.tile.length !== 2 || !layout.tile.every((v) => num(v) && v >= 5 && v <= 5000)) return null;
  const joint = num(layout.joint) ? Math.min(Math.max(layout.joint, 0), 30) : 2, bond = BONDS.includes(layout.bond) ? layout.bond : "stack";
  const out = { tile: layout.tile.map(fix), joint: fix(joint), bond };
  if (bond === "herringbone") out.tile.sort((p, q) => q - p); // доска ёлочки: [длина, ширина]
  if (layout.kind === "plank") out.kind = "plank"; // доска (вкладка «Пол»), а не плитка: слова и смета
  if (num(layout.angle)) { // угол укладки, градусы против часовой: (−90, 90]
    const angle = fix(((((layout.angle + 90) % 180) + 180) % 180) - 90) || 0;
    if (angle) out.angle = angle === -90 ? 90 : angle;
  }
  if (bond !== "stack" && bond !== "herringbone" && num(layout.run) && layout.run > 0.01 && layout.run < 0.99 && Math.abs(layout.run - 0.5) > 1e-6) out.run = Math.round(layout.run * 1e4) / 1e4;
  out.origin = Array.isArray(layout.origin) && layout.origin.length === 2 && layout.origin.every(num) ? layout.origin.map(fix) : [0, 0];
  if (typeof layout.grout === "string" && /^#[0-9a-f]{6}$/i.test(layout.grout)) out.grout = layout.grout.toLowerCase();
  if (Array.isArray(layout.skip) && layout.skip.length) out.skip = [...new Set(layout.skip.filter((id) => typeof id === "string"))].sort();
  if (typeof layout.face === "string" && /^[\w-]+$/.test(layout.face)) out.face = layout.face; // рисунок в ячейке плитки: имя рисунка (face ниже)
  return out;
}

/** Шаг сетки и период рисунка, мм: { pitch: [x, y], size: [x, y], run }. */
export function steps(layout) {
  const pitch = [layout.tile[0] + layout.joint, layout.tile[1] + layout.joint], run = layout.bond === "stack" ? 0 : layout.run ?? 0.5;
  // ёлочка: период — прямоугольник в осях привычной ёлочки (зигзаг вдоль x): шаг зигзага и шаг ряда
  if (layout.bond === "herringbone") return { pitch, run: 0, size: [pitch[1] * Math.SQRT2, pitch[0] * Math.SQRT2] };
  return { pitch, run, size: [pitch[0] * (layout.bond === "brick-v" ? 2 : 1), pitch[1] * (layout.bond === "brick" ? 2 : 1)] };
}

/** Начало в пределах одного периода: [0, период). Раскладка та же. */
export function wrap(layout) {
  if (layout.angle) return { ...layout, origin: layout.origin.map(fix) }; // период повёрнут: по осям начало не сворачивается
  const { size } = steps(layout), mod = (value, step) => fix(((value % step) + step) % step);
  const origin = layout.origin.map((value, i) => { const m = mod(value, size[i]); return m >= fix(size[i]) ? 0 : m; });
  return { ...layout, origin };
}

/** Картинка одного периода: { size: [ширина, высота] мм, tiles: [[x, y, ширина, высота], …] } — плитки, остальное шов;
 *  y — вверх от низа картинки, плитка может выходить за край (повтор картинки её замыкает). Левый нижний угол
 *  картинки — угол опорной плитки. То же рисует pipeline/tiling.py (period). */
export function period(layout) {
  const { pitch, run, size } = steps(layout), [w, h] = layout.tile, tiles = [[0, 0, w, h]];
  if (layout.bond === "brick") tiles.push([run * pitch[0], pitch[1], w, h], [(run - 1) * pitch[0], pitch[1], w, h]);
  if (layout.bond === "brick-v") tiles.push([pitch[0], run * pitch[1], w, h], [pitch[0], (run - 1) * pitch[1], w, h]);
  return { size, tiles };
}

/** Имя картинки раскладки: от начала не зависит (оно — в сдвиге рисунка). FNV-1a, как pipeline/tiling.py (name). */
export function name(layout) {
  const text = [...layout.tile, layout.joint, layout.bond, layout.bond === "stack" ? 0 : layout.run ?? 0.5, layout.grout ?? "", ...(layout.face ? [layout.face] : [])].join("|"); // без face имя прежнее — как у tiling.py
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `tile-layout-${hash.toString(16).padStart(8, "0")}`;
}

/** Картинка периода точками: { width, height, data: RGBA, Uint8Array, ряды снизу вверх }. Формула рисунка сцены —
 *  цвет × альфа + RGB: плитка — альфа 255 и чёрный RGB (цвет материала как есть), шов — альфа 153 (тон 0,6), у шва
 *  своего цвета (grout) — альфа 0 и этот цвет. Точка считается по своему центру. Масштаб: шов не уже двух точек,
 *  картинка не больше limit точек по стороне. То же — pipeline/tiling.py (pixels). */
export function pixels(layout, limit = 2048) {
  const { size, tiles } = period(layout), scale = Math.min(Math.max(1, layout.joint > 0 ? 2 / layout.joint : 1), limit / Math.max(...size));
  const width = Math.max(1, Math.round(size[0] * scale)), height = Math.max(1, Math.round(size[1] * scale)), data = new Uint8Array(width * height * 4);
  const grout = layout.grout ? [1, 3, 5].map((at) => parseInt(layout.grout.slice(at, at + 2), 16)) : null;
  if (layout.bond === "herringbone") { // точка картинки (оси привычной ёлочки) → сетка счёта: поворот на +45°
    const r = Math.SQRT1_2, planks = herring(layout, [-size[1] * r, 0, size[0] * r, (size[0] + size[1]) * r]);
    for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
      const u = ((px + 0.5) * size[0]) / width, v = ((py + 0.5) * size[1]) / height, x = (u - v) * r, y = (u + v) * r, at = (py * width + px) * 4;
      if (planks.some((p) => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h)) data[at + 3] = 255;
      else if (grout) data.set(grout, at);
      else data[at + 3] = 153;
    }
    return { width, height, data };
  }
  for (let py = 0; py < height; py++) {
    const y = ((py + 0.5) * size[1]) / height, row = tiles.filter(([, ty, , th]) => y >= ty && y < ty + th);
    for (let px = 0; px < width; px++) {
      const x = ((px + 0.5) * size[0]) / width, at = (py * width + px) * 4;
      if (row.some(([tx, , tw]) => x >= tx && x < tx + tw)) data[at + 3] = 255;
      else if (grout) data.set(grout, at);
      else data[at + 3] = 153;
    }
  }
  return { width, height, data };
}

/** Рисунок — серая картинка: тон в яркости, альфы и вставок нет. Признак grey в записи рисунка (файлы библиотеки — WebP);
 *  без него — по расширению: серый JPEG у рисунков объекта и своих материалов. То же — paths.grey в pipeline/paths.py. */
export const isGrey = (meta) => Boolean(meta?.grey ?? meta?.ext === "jpg");

/** Картинка периода с рисунком в ячейке (поле face раскладки): в каждой плитке — вырезка рисунка source в натуральном
 *  масштабе от левого нижнего угла плитки (у стоячей доски ёлочки рисунок повёрнут вдоль доски), шов — как у pixels.
 *  Так образец с рисунком на отдельной плитке (секция разрезана по плитке — tilecut.js) ложится в её ячейку, а сетка
 *  швов остаётся. source — { width, height, data } — точки рисунка RGBA, ряды снизу вверх, как лежат в файле;
 *  meta — его запись: size — мм на картинку, серый (isGrey: тон в яркости, sRGB), иначе тон в альфе и вставки в
 *  RGB; mirror — повтор зеркальный; gain — усиление тона. Ответ — как у pixels, тон в альфе; усиление — gain рисунка:
 *  альфа шва поделена на него (шов — те же 0,6 цвета). Масштаб — как у рисунка, но не мельче pixels и не больше limit.
 *  turn — поворот рисунка в плитке (placement.quarter: 90 — против часовой, −90 — по часовой, 180): вырезка повёрнута
 *  вокруг середины плитки, сама плитка и шов на месте; у неквадратной на четверти оборота вырезка — «высота × ширина». */
export function face(layout, source, meta, turn = 0, limit = 2048) {
  const { size } = steps(layout), gain = meta.gain ?? 1, grey = isGrey(meta), grout = layout.grout ? [1, 3, 5].map((at) => parseInt(layout.grout.slice(at, at + 2), 16)) : null;
  const scale = Math.min(Math.max(1, layout.joint > 0 ? 2 / layout.joint : 1, source.width / meta.size[0]), limit / Math.max(...size));
  const width = Math.max(1, Math.round(size[0] * scale)), height = Math.max(1, Math.round(size[1] * scale)), data = new Uint8Array(width * height * 4);
  const seam = Math.min(255, Math.round(153 / gain)), linear = (byte) => { const c = byte / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }, spin = quarter(turn);
  const fold = (value, count) => { // место на картинке рисунка при повторе: обычном или зеркальном
    const period = meta.mirror ? count * 2 : count, at = ((Math.floor(value) % period) + period) % period;
    return at < count ? at : period - 1 - at;
  };
  // Плитки, задевающие период, — в осях сетки счёта: у ёлочки сетка повёрнута на +45° к картинке, у остальных совпадает.
  const herringbone = layout.bond === "herringbone", r = Math.SQRT1_2, zero = { ...layout, origin: [0, 0] };
  const reach = herringbone ? [-size[1] * r, 0, size[0] * r, (size[0] + size[1]) * r] : [0, 0, size[0], size[1]];
  const cells = grid(zero, { bounds: reach, base: [0, 0] }).map((cell) => ({ ...cell, w: cell.w ?? layout.tile[0], h: cell.h ?? layout.tile[1] }));
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    const u = ((px + 0.5) * size[0]) / width, v = ((py + 0.5) * size[1]) / height, x = herringbone ? (u - v) * r : u, y = herringbone ? (u + v) * r : v, at = (py * width + px) * 4;
    const cell = cells.find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h);
    if (!cell) {
      if (grout) data.set(grout, at);
      else data[at + 3] = seam;
      continue;
    }
    const [long, wide] = cell.turned ? [cell.h, cell.w] : [cell.w, cell.h]; // плитка в своих осях: вдоль и поперёк
    const [tx, ty] = cell.turned ? [y - cell.y, cell.w - (x - cell.x)] : [x - cell.x, y - cell.y]; // мм от угла плитки: вдоль и поперёк
    const [lx, ly] = spin === 90 ? [ty, long - tx] : spin === 180 ? [long - tx, wide - ty] : spin === -90 ? [wide - ty, tx] : [tx, ty]; // место на вырезке до поворота
    const from = (fold((ly / meta.size[1]) * source.height, source.height) * source.width + fold((lx / meta.size[0]) * source.width, source.width)) * 4;
    if (grey) data[at + 3] = Math.round(linear(source.data[from]) * 255);
    else data.set(source.data.subarray(from, from + 4), at);
  }
  return { width, height, data, gain };
}

const area = (poly) => { let sum = 0; for (let k = 0; k < poly.length; k++) { const p = poly[k], q = poly[(k + 1) % poly.length]; sum += p[0] * q[1] - q[0] * p[1]; } return Math.abs(sum) / 2; };
const fan = (poly, out) => { for (let k = 1; k + 1 < poly.length; k++) if (area([poly[0], poly[k], poly[k + 1]]) > 1e-6) out.push([poly[0], poly[k], poly[k + 1]]); return out; };
const boundsOf = (tris) => tris.reduce((b, tri) => tri.reduce((c, [x, y]) => [Math.min(c[0], x), Math.min(c[1], y), Math.max(c[2], x), Math.max(c[3], y)], b), [Infinity, Infinity, -Infinity, -Infinity]).map(fix); // до 0,1 мм: координаты меша — float32

/** Контур области: рёбра треугольников, у которых нет пары, — [[точка, точка], …]. */
export function outline(tris) {
  const edges = new Map(), key = ([x, y]) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  for (const tri of tris) for (let k = 0; k < 3; k++) {
    const a = tri[k], b = tri[(k + 1) % 3], forward = `${key(a)}|${key(b)}`, back = `${key(b)}|${key(a)}`;
    if (edges.has(back)) edges.delete(back);
    else edges.set(forward, [a, b]);
  }
  return [...edges.values()];
}

/** Часть многоугольника внутри прямоугольника [x0, y0, x1, y1]. */
function inside(poly, [x0, y0, x1, y1]) {
  for (const [axis, bound, sign] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]]) if (poly.length >= 3) poly = clip(poly, axis, bound, sign);
  return poly.length >= 3 ? poly : null;
}

/** Область стены: wall — measureWall её меша, geometry — его массивы, top — потолок комнаты от чистового пола, мм
 *  (стена идёт выше, до плиты). Проёмы — дыры меша — выходят сами. corners — вершины пути, base — [левый край
 *  главной грани, 0]: главная — ориентация с большей площадью, как placement.span, от неё сцена кладёт рисунок. */
export function wallRegion(geometry, wall, top = Infinity) {
  const tris = [], groups = new Map();
  for (const facet of wall.facets) {
    let size = 0;
    for (const tri of facet.tris) {
      const points = tri.map((vertex) => place(geometry, wall, facet, vertex));
      size += area(points);
      const cut = Number.isFinite(top) ? clip(points, 1, top, -1) : points;
      if (cut.length >= 3) fan(cut, tris);
    }
    addFace(groups, [facet.n[0], -facet.n[1], 0], size / 1e6, facet.s0, facet.s0 + facet.len);
  }
  return { kind: "wall", tris, bounds: boundsOf(tris), corners: wall.corners, base: [span(groups.values())[0], 0] };
}

/** Область пола: geometry — массивы меша (оси three.js, метры), origin — начало меша в осях модели, мм (окно «Раскладка»
 *  даёт сдвиг, при котором юго-западный угол габарита пола — ноль: лист пола в тех же осях, что его разрезы). План модели:
 *  x — восток, y — север. base — юго-западный угол габарита: от него сцена кладёт рисунок пола. */
export function floorRegion({ position: p, index }, origin = [0, 0, 0]) {
  const count = index ? index.length : p.length / 3, at = (i) => (index ? index[i] : i), tris = [];
  for (let i = 0; i < count; i += 3) fan([0, 1, 2].map((k) => [p[at(i + k) * 3] * 1000 + origin[0], -p[at(i + k) * 3 + 2] * 1000 + origin[1]]), tris);
  const bounds = boundsOf(tris);
  return { kind: "floor", tris, bounds, base: [bounds[0], bounds[1]] };
}

/** Область без прямоугольников rects ([x0, y0, x1, y1]): за предметом плитку не кладут. */
export function without(region, rects) {
  let tris = region.tris;
  for (const [x0, y0, x1, y1] of rects) {
    const next = [];
    for (const tri of tris) {
      const parts = [clip(tri, 0, x0, -1), clip(tri, 0, x1, 1)], middle = clip(clip(tri, 0, x0, 1), 0, x1, -1);
      if (middle.length >= 3) parts.push(clip(middle, 1, y0, -1), clip(middle, 1, y1, 1));
      for (const part of parts) if (part.length >= 3) fan(part, next);
    }
    tris = next;
  }
  return { ...region, tris };
}

/** Часть области внутри прямоугольника [x0, y0, x1, y1] (края могут быть ±Infinity): секция стены на чертеже.
 *  Начало (base) остаётся прежним; пустая часть — tris пуст, bounds — null. */
export function within(region, [x0, y0, x1, y1]) {
  const tris = [];
  for (const tri of region.tris) {
    let poly = tri;
    for (const [axis, bound, sign] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]]) if (Number.isFinite(bound) && poly.length >= 3) poly = clip(poly, axis, bound, sign);
    if (poly.length >= 3) fan(poly, tris);
  }
  return { ...region, tris, bounds: tris.length ? boundsOf(tris) : null };
}

/** Плитки сетки, задевающие габарит области: [{ i, j, x, y }] — номер столбца и ряда, левый нижний угол. */
export function grid(layout, region) {
  const { pitch, run } = steps(layout), [w, h] = layout.tile, [x0, y0, x1, y1] = region.bounds;
  const ox = region.base[0] + layout.origin[0], oy = region.base[1] + layout.origin[1], cells = [];
  if (layout.bond === "herringbone") return herring(layout, [x0 - ox, y0 - oy, x1 - ox, y1 - oy]).map((cell) => ({ ...cell, x: cell.x + ox, y: cell.y + oy }));
  const range = (from, to, start, step, size) => [Math.floor((from - start - size) / step), Math.ceil((to - start) / step)];
  if (layout.bond === "brick-v") {
    const [i0, i1] = range(x0, x1, ox, pitch[0], w);
    for (let i = i0; i <= i1; i++) {
      const start = oy + (i & 1) * run * pitch[1], [j0, j1] = range(y0, y1, start, pitch[1], h);
      for (let j = j0; j <= j1; j++) cells.push({ i, j, x: ox + i * pitch[0], y: start + j * pitch[1] });
    }
  } else {
    const [j0, j1] = range(y0, y1, oy, pitch[1], h);
    for (let j = j0; j <= j1; j++) {
      const start = ox + (j & 1) * run * pitch[0], [i0, i1] = range(x0, x1, start, pitch[0], w);
      for (let i = i0; i <= i1; i++) cells.push({ i, j, x: start + i * pitch[0], y: oy + j * pitch[1] });
    }
  }
  return cells.filter((c) => c.x < x1 - EPS && c.x + w > x0 + EPS && c.y < y1 - EPS && c.y + h > y0 + EPS);
}

/** Узкая подрезка: кусок уже четверти стороны плитки, но не шире 50 мм. */
export const narrow = (side) => Math.min(side / 4, 50);

/** Посчитать раскладку на области. Ответ:
 *  tiles — плитки, попавшие на область: { i, j, x, y, whole, box: [x0, y0, x1, y1] куска, size: [ширина, высота] куска,
 *          area — мм² куска, thin — узкая полоска };
 *  whole, cut, thin — сколько целых, резаных и узких; area — площадь под плиткой, мм² (без швов);
 *  edges — { left, right, bottom, top }: самый маленький кусок у каждого края габарита, мм (целая плитка — её размер);
 *  least — самая маленькая сторона куска среди резаных, мм (нет резаных — null). */
export function count(layout, source) {
  // Сетка под углом (и ёлочка): область поворачивается навстречу вокруг начала раскладки — счёт идёт в осях сетки.
  // tiles тогда — в этих осях, turn — { angle, at }: как повернуть их обратно на чертеже. Кусков «у края» у повёрнутой нет.
  const turn = turnOf(layout), at = [source.base[0] + layout.origin[0], source.base[1] + layout.origin[1]];
  const spun = turn ? source.tris.map((tri) => tri.map((point) => spin(point, -turn, at))) : null, region = spun ? { ...source, tris: spun, bounds: boundsOf(spun) } : source;
  const tiles = [], [bx0, by0, bx1, by1] = region.bounds, near = layout.joint + GAP; // у края — до шва от него
  const stats = { tiles, whole: 0, cut: 0, thin: 0, area: 0, least: null, edges: { left: null, right: null, bottom: null, top: null } };
  if (turn) stats.turn = { angle: turn, at };
  for (const cell of grid(layout, region)) {
    const w = cell.w ?? layout.tile[0], h = cell.h ?? layout.tile[1], full = w * h, rect = [cell.x, cell.y, cell.x + w, cell.y + h];
    let size = 0, box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const tri of region.tris) {
      if (Math.max(tri[0][0], tri[1][0], tri[2][0]) <= rect[0] || Math.min(tri[0][0], tri[1][0], tri[2][0]) >= rect[2]
        || Math.max(tri[0][1], tri[1][1], tri[2][1]) <= rect[1] || Math.min(tri[0][1], tri[1][1], tri[2][1]) >= rect[3]) continue;
      const part = inside(tri, rect), s = part ? area(part) : 0;
      if (s < 1e-6) continue;
      size += s;
      for (const [x, y] of part) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    }
    const piece = [box[2] - box[0], box[3] - box[1]];
    if (size < 1 || piece[0] < GAP || piece[1] < GAP) continue; // плитка мимо области или щель под шов
    const whole = size > full - Math.max(1, full * 1e-6), thin = !whole && (piece[0] < narrow(w) - EPS || piece[1] < narrow(h) - EPS);
    tiles.push({ ...cell, w, h, whole, box: box.map(fix), size: (cell.turned ? [piece[1], piece[0]] : piece).map(fix), area: size, thin }); // size — в осях доски: [вдоль, поперёк]
    stats.area += size;
    if (whole) stats.whole++;
    else {
      stats.cut++;
      if (thin) stats.thin++;
      for (const k of [0, 1]) if (piece[k] < [w, h][k] - EPS) stats.least = Math.min(stats.least ?? Infinity, fix(piece[k]));
    }
    if (turn) continue;
    const edge = (key, touches, value) => { if (touches) stats.edges[key] = Math.min(stats.edges[key] ?? Infinity, fix(value)); };
    edge("left", box[0] < bx0 + near, piece[0]);
    edge("right", box[2] > bx1 - near, piece[0]);
    edge("bottom", box[1] < by0 + near, piece[1]);
    edge("top", box[3] > by1 - near, piece[1]);
  }
  return stats;
}

/** Смета. stats — ответ count; reserve — запас, %; perBox — плиток в коробке; kerf — пропил, мм.
 *  need — плиток, если каждая подрезка из новой плитки; thrifty — если обрезки идут в дело: кусок прямым резом во всю
 *  высоту (или ширину) плитки кладётся с другими такими же в одну плитку. buy — к покупке: thrifty + запас;
 *  laid — м² под плиткой, bought — м² купленного, waste — доля купленного, ушедшая в отход, %; boxes — коробок. */
export function estimate(stats, layout, { reserve = 10, perBox = 0, kerf = 3 } = {}) {
  const [w, h] = layout.tile, cuts = stats.tiles.filter((tile) => !tile.whole);
  const strip = (tile, k) => Math.abs(tile.size[1 - k] - layout.tile[1 - k]) < EPS * 2 && Math.abs(tile.area - tile.size[0] * tile.size[1]) < 1;
  const pack = (sizes, length) => { // «первый подходящий» по убыванию
    const bins = [];
    for (const size of sizes.sort((a, b) => b - a)) {
      const k = bins.findIndex((left) => left >= size + kerf);
      if (k < 0) bins.push(length - size);
      else bins[k] -= size + kerf;
    }
    return bins.length;
  };
  const across = cuts.filter((tile) => strip(tile, 0)), along = cuts.filter((tile) => !strip(tile, 0) && strip(tile, 1));
  const thrifty = stats.whole + pack(across.map((tile) => tile.size[0]), w) + pack(along.map((tile) => tile.size[1]), h) + (cuts.length - across.length - along.length);
  const need = stats.whole + stats.cut, buy = Math.ceil(thrifty * (1 + reserve / 100) - 1e-9), one = (w * h) / 1e6;
  const out = { need, thrifty, buy, laid: stats.area / 1e6, bought: buy * one, waste: buy ? (1 - stats.area / 1e6 / (buy * one)) * 100 : 0 };
  if (perBox > 0) Object.assign(out, { boxes: Math.ceil(buy / perBox), boxed: Math.ceil(buy / perBox) * perBox });
  return out;
}

/** Счёт нескольких поверхностей — в общую смету: list — [{ layout, stats }]. Ответ — по строке на плитку (размер без
 *  учёта поворота, от большей площади): [{ tile: [короткая, длинная], layout, stats, parts }]: stats — общий счёт, куски
 *  повёрнутой плитки приведены к одной ориентации — estimate(stats, layout) пускает обрезки в дело между поверхностями. */
export function pool(list) {
  const groups = new Map();
  for (const { layout, stats } of list) {
    const [w, h] = layout.tile, turned = w > h, tile = turned ? [h, w] : [w, h], key = tile.join("×");
    if (!groups.has(key)) groups.set(key, { tile, kind: layout.kind ?? "tile", layout: { tile }, stats: { tiles: [], whole: 0, cut: 0, thin: 0, area: 0 }, parts: 0 });
    const group = groups.get(key), sum = group.stats;
    group.parts++;
    for (const piece of stats.tiles) sum.tiles.push(turned ? { ...piece, size: [piece.size[1], piece.size[0]] } : piece);
    for (const name of ["whole", "cut", "thin", "area"]) sum[name] += stats[name];
  }
  return [...groups.values()].sort((a, b) => b.stats.area - a.stats.area);
}

/** Сетка идёт через угол: начало по ширине для области to, если раскладка layout на области from кончилась у её правого
 *  края на середине плитки, — на to плитка продолжается с того же места (обрезок уходит за угол). */
export function carry(layout, from, to) {
  const { pitch } = steps(layout), phase = (((from.bounds[2] - from.base[0] - layout.origin[0]) % pitch[0]) + pitch[0]) % pitch[0];
  return fix(to.bounds[0] - phase - to.base[0]);
}

export const ANCHORS = { x: ["left", "right", "center", "joint"], y: ["bottom", "top", "center", "joint"] };
const WORDS = { left: "целая слева", right: "целая справа", bottom: "целая от низа", top: "целая под верхом", center: "плитка по центру", joint: "шов по центру" };

/** Начало по одной оси (k: 0 — вправо, 1 — вверх) для привязки how: "left" / "bottom" — целая плитка от начала
 *  габарита, "right" / "top" — целая у его конца, "center" — плитка серединой на середине, "joint" — шов на середине. */
export function anchor(layout, region, k, how) {
  const lo = region.bounds[k], hi = region.bounds[k + 2], side = layout.tile[k], mid = (lo + hi) / 2;
  const at = how === "left" || how === "bottom" ? lo : how === "right" || how === "top" ? hi - side : how === "center" ? mid - side / 2 : mid + layout.joint / 2;
  return at - region.base[k];
}

/** Варианты раскладки той же плиткой: все привязки по горизонтали и вертикали, с поворотом плитки (turn — можно ли).
 *  Ответ — по убыванию годности: [{ layout, stats, x, y, turned, label }]. Порядок: без узких полосок → края слева и
 *  справа равны → меньше резаных → больше самый маленький кусок. Одинаковые по счёту и кускам у краёв — один раз. */
export function variants(layout, region, { turn = true } = {}) {
  const seen = new Set(), list = [];
  for (const turned of layout.tile[0] === layout.tile[1] || !turn || layout.bond === "herringbone" ? [false] : [false, true]) {
    const tile = turned ? [layout.tile[1], layout.tile[0]] : layout.tile, bond = !turned ? layout.bond : layout.bond === "brick" ? "brick-v" : layout.bond === "brick-v" ? "brick" : "stack";
    for (const x of ANCHORS.x) for (const y of ANCHORS.y) {
      const draft = { ...layout, tile, bond };
      const next = wrap({ ...draft, origin: [anchor(draft, region, 0, x), anchor(draft, region, 1, y)] }), stats = count(next, region);
      const key = [turned, stats.whole, stats.cut, stats.thin, ...Object.values(stats.edges).map((v) => Math.round(v ?? 0))].join();
      if (seen.has(key)) continue;
      seen.add(key);
      const even = Math.abs((stats.edges.left ?? 0) - (stats.edges.right ?? 0)) < 1;
      list.push({ layout: next, stats, x, y, turned, even, label: `${turned ? "повёрнута, " : ""}${WORDS[x]}, ${WORDS[y]}` });
    }
  }
  const rank = (v) => [v.stats.thin, v.even ? 0 : 1, v.stats.cut, -(v.stats.least ?? Infinity)];
  return list.sort((a, b) => { const ra = rank(a), rb = rank(b), k = ra.findIndex((value, i) => value !== rb[i]); return k < 0 ? 0 : ra[k] - rb[k]; });
}

/** Сколько плиток стороны side ложится в длину length при шве joint: { count — целых, rest — остаток под подрезку, мм }. */
export function remainder(length, side, joint) {
  const n = Math.floor((length + joint + EPS) / (side + joint)), rest = length - n * (side + joint);
  return { count: n, rest: rest < EPS ? 0 : fix(rest) };
}

/** Ходовые крестики и клинья систем выравнивания, мм. */
export const SPACERS = [1, 1.5, 2, 2.5, 3, 4, 5];

/** Обычный шов для формата плитки — [от, до] мм: крупный формат (сторона от 600) кладут с тонким швом, остальное шире. */
export const usual = (tile) => (Math.max(...tile) >= 600 ? [1.5, 2] : [2, 3]);

/** Самый широкий шов (шагом 0,5 мм), при котором в длину length ещё ложатся все целые плитки со стороной side, —
 *  { count, joint }; null — плитка одна или не помещается. */
export function widest(length, side) {
  const n = Math.floor((length + EPS) / side);
  return n < 2 ? null : { count: n, joint: Math.floor(((length - n * side) / (n - 1) + EPS) * 2) / 2 };
}

/** Что сказать про шов: usual — обычный диапазон, wide / narrow — шов вне его, spacers — ближайшие ходовые крестики,
 *  если такого нет, fits — [{ k, count, joint }] по осям, где шов уже съел целую плитку (lengths — [ширина, высота]). */
export function jointAdvice(layout, lengths) {
  const { tile, joint } = layout, range = usual(tile), out = { usual: range, wide: joint > range[1], narrow: joint < range[0], fits: [] };
  if (!SPACERS.includes(joint)) out.spacers = [SPACERS.filter((s) => s < joint).pop(), SPACERS.find((s) => s > joint)].filter((s) => s !== undefined);
  lengths.forEach((length, k) => {
    const most = widest(length, tile[k]);
    if (most && most.joint >= 1 && most.joint <= 6 && joint > most.joint) out.fits.push({ k, ...most });
  });
  return out;
}

/** «Сколько подойдёт»: стороны плитки, при которых в длину length ложится целое число плиток со швом joint, —
 *  [{ count, side }] от крупных к мелким, сторона от min до max мм. */
export function fit(length, joint, { min = 40, max = 1300 } = {}) {
  const out = [];
  for (let n = 1; n < 400; n++) {
    const side = (length + joint) / n - joint;
    if (side < min) break;
    if (side <= max) out.push({ count: n, side: fix(side) });
  }
  return out;
}

const cm = (mm) => String(fix(mm / 10)).replace(".", ",");

/** Подпись раскладки: «плитка 60×120 см, шов 2 мм, вразбежку»; lang "en" — по-английски (промпт съёмки). */
export function caption(layout, lang = "ru") {
  const plank = layout.kind === "plank", angle = layout.angle ? String(layout.angle) : "", half = !layout.run || Math.abs(layout.run - 0.5) < 1e-6;
  if (lang === "en") {
    const bond = layout.bond === "stack" ? "stacked, joints aligned" : layout.bond === "herringbone" ? "herringbone" : `running bond${half ? "" : ` offset ${Math.round(layout.run * 100)}%`}${layout.bond === "brick-v" ? ", vertical" : ""}`;
    return `${plank ? "planks" : "tiles"} ${fix(layout.tile[0] / 10)}×${fix(layout.tile[1] / 10)} cm, ${layout.joint} mm joints, ${bond}${angle ? `, laid at ${angle}°` : ""}`;
  }
  const bond = layout.bond === "stack" ? "шов в шов" : layout.bond === "herringbone" ? "ёлочкой" : `вразбежку${half ? "" : ` на ${Math.round(layout.run * 100)} %`}${layout.bond === "brick-v" ? " по вертикали" : ""}`;
  return `${plank ? "доска" : "плитка"} ${cm(layout.tile[0])}×${cm(layout.tile[1])} см, шов ${String(layout.joint).replace(".", ",")} мм, ${bond}${angle ? `, под углом ${angle.replace(".", ",")}°` : ""}`;
}
