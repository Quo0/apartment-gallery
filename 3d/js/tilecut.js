// Разрез секции стены или пола по сетке раскладки плитки: каждая плитка — своя поверхность. Логика без графики; сцену
// собирает main.js (resplit), записи разреза живут в splits[стена].tiles (splits.js), ставит их окно «Раскладка» (tiler.js).
// Пол — путь с одной гранью (splits.measureFloor): в id плитки грань 0, место записи at — [от западного края, от южного].
//
// Режется там же, где сцена кладёт картинку раскладки: в развёртке меша. Точка — (u, 1 − v) · 1000, мм; начало сетки —
// placement.layoutOrigin по рамке развёртки секции (как у материала, который носит одна она); сетка повёрнута на
// turnOf(раскладка) вокруг начала — как в tiles.count. Поэтому разрез совпадает с нарисованными швами и на вторых гранях
// стены со ступенькой: у каждой грани своя ось развёртки, и плитка через угол не идёт (в id плитки — номер грани).
// Ячейка — плитка с половиной шва вокруг: шаг сетки. Ячейки покрывают секцию без дыр и наложений.

import { layoutOrigin, uvFrame } from "./placement.js";
import { carve, cellAt, clip, offsetOf, pack, record } from "./splits.js";
import { grid, steps, tidy, turnOf, wrap } from "./tiles.js";

export const CAP = 2000; // плиток в одной части: больше — отказ (каждая плитка — отдельный меш и вызов отрисовки)
export const WARN = 500; // от стольких — предупреждение в окне
const EPS = 0.05; // мм: вершина ближе к границе ячейки лежит на ней (координаты меша — float32)
const THIN = 0.1; // мм: кусок уже — не поверхность
const EDGE = 3; // мм: полоска у края части уже «полшва + EDGE» своей плиткой не становится — уходит соседней

/** Запись разреза по плитке из раскладки: at — точка внутри части [вдоль пути, от пола], мм. */
export function snapshot(layout, at) {
  return record({ at, tile: layout.tile, joint: layout.joint, bond: layout.bond, run: layout.run, angle: layout.angle, origin: layout.origin });
}

/** Сетка записи — раскладка в принятом виде (tiles.tidy) или null. */
export const gridOf = (item) => tidy({ tile: item.tile, joint: item.joint, bond: item.bond, run: item.run, angle: item.angle, origin: item.origin });

/** Сетки двух записей (или раскладок) совпадают: та же плитка, шов, схема и угол, начала — с точностью до периода. */
export function sameGrid(a, b) {
  const [p, q] = [a, b].map((item) => item && gridOf(item)).map((layout) => layout && wrap(layout));
  return Boolean(p && q) && JSON.stringify(p) === JSON.stringify(q);
}

/** Разрезать секции стены по плитке. geometry — массивы меша стены, wall — её путь (splits.measureWall), split — разрез
 *  с записями tiles. Ответ — по ключу секции, у которой есть запись (первая):
 *    { record, frame, tiles, find } — режется: frame — рамка развёртки секции (placement.uvFrame: от неё сцена кладёт
 *      рисунок на плитки), tiles — [{ facet, i, j, mid, spot, position, normal, uv?, uv1? }] по порядку (грань, ряд,
 *      столбец): номер грани стены, столбец и ряд сетки, mid — середина куска [вдоль пути, от пола], spot — она же в
 *      развёртке, мм; массивы — меш плитки без индекса; find(facet, spot) → номер плитки в tiles, чья ячейка держит
 *      точку развёртки, или −1;
 *    { record, refused, count } — не режется: причина словами и сколько плиток вышло бы.
 *  memo — памятка одной стены (Map): секция с теми же пределами и той же сеткой не режется заново, её плитки — те же
 *  массивы (сцена по ним узнаёт, что меш плитки можно оставить); хранит десяток последних секций. */
export function cutTiles(geometry, wall, split, memo = null) {
  const out = {}, records = split?.tiles ?? [];
  if (!records.length) return out;
  const uvAt = offsetOf(geometry, "uv");
  let sections = null; // режется, только если секции нет в памятке
  for (const item of records) {
    const cell = cellAt(split, item.at, wall);
    if (!cell || cell.key in out) continue;
    const sign = memo && JSON.stringify([cell.s0, cell.s1, cell.z0, cell.z1, gridOf(item), split.lean ?? 0]); // у пола те же числа при других наклонах линий — другая часть
    let found = memo?.get(sign);
    if (found) memo.delete(sign); // свежие — в конец
    else {
      const section = (sections ??= carve(geometry, wall, split)).find((other) => other.key === cell.key);
      found = cutSection(geometry, section, item, uvAt);
    }
    out[cell.key] = found.record === item ? found : { ...found, record: item }; // точка at у записи могла смениться — секция та же
    memo?.set(sign, out[cell.key]);
  }
  if (memo) for (const sign of memo.keys()) {
    if (memo.size <= 12) break;
    memo.delete(sign);
  }
  return out;
}

const boundsOf = (polys) => {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polys) for (const point of poly) {
    box[0] = Math.min(box[0], point[0]);
    box[1] = Math.min(box[1], point[1]);
    box[2] = Math.max(box[2], point[0]);
    box[3] = Math.max(box[3], point[1]);
  }
  return box;
};

function cutSection(geometry, section, item, uvAt) {
  const layout = gridOf(item);
  if (!layout || uvAt < 0 || !section.polys.length) return { record: item, refused: "у поверхности нет развёртки", count: 0 };
  const frame = uvFrame(pack(geometry, section.polys.map((poly) => poly.points)));
  const origin = layoutOrigin(frame.corner, frame.faces.values(), layout).map((value) => value * 1000), turn = turnOf(layout);
  const angle = (-turn * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle), half = layout.joint / 2, grow = layout.joint + 1;
  const toGrid = (u, v) => [(u - origin[0]) * cos - (v - origin[1]) * sin, (u - origin[0]) * sin + (v - origin[1]) * cos]; // развёртка, мм → оси сетки
  // Вершина: [вдоль сетки, поперёк, …атрибуты как у carve, вдоль пути, от пола] — по граням стены.
  const facets = new Map();
  for (const { facet, points } of section.polys) {
    if (!facets.has(facet)) facets.set(facet, []);
    facets.get(facet).push(points.map((point) => [...toGrid(point[uvAt] * 1000, (1 - point[uvAt + 1]) * 1000), ...point.slice(2), point[0], point[1]]));
  }
  const boxes = new Map([...facets].map(([facet, polys]) => [facet, boundsOf(polys)]));
  const { pitch } = steps(layout), zero = { ...layout, origin: [0, 0] }, plain = !turn; // сетка вдоль осей развёртки: узкие полоски у края — соседу
  // Ячейка сетки на грани: плитка с половиной шва вокруг. Линия сетки ближе near к краю грани уходит за край — узкой
  // полоски (край части попал в шов) не выходит; null — ячейка пуста.
  const rectOf = (cell, box) => {
    const w = cell.w ?? layout.tile[0], h = cell.h ?? layout.tile[1], rect = [cell.x - half, cell.y - half, cell.x + w + half, cell.y + h + half];
    if (!plain) return rect;
    const near = half + EDGE, snap = (line, low, high) => (line - low < near ? -Infinity : high - line < near ? Infinity : line);
    const out = [snap(rect[0], box[0], box[2]), snap(rect[1], box[1], box[3]), snap(rect[2], box[0], box[2]), snap(rect[3], box[1], box[3])];
    return out[0] < out[2] && out[1] < out[3] ? out : null;
  };
  const cellsAt = (box) => grid(zero, { bounds: [box[0] - grow, box[1] - grow, box[2] + grow, box[3] + grow], base: [0, 0] });
  // Мозаика: счёт заранее по габариту — тысячи ячеек не перебираются.
  let estimate = 0;
  for (const [x0, y0, x1, y1] of boxes.values()) estimate += ((x1 - x0) * (y1 - y0)) / (pitch[0] * pitch[1]);
  const many = (count) => ({ record: item, refused: `плиток ${count} — больше ${CAP}`, count });
  if (estimate > CAP * 6) return many(Math.round(estimate));
  const tiles = [], tail = section.polys[0].points[0].length; // где в вершине лежат «вдоль пути, от пола»
  let count = 0;
  for (const [facet, polys] of facets) {
    const box = boxes.get(facet);
    for (const cell of cellsAt(box)) {
      const rect = rectOf(cell, box), pieces = [];
      if (!rect) continue;
      for (const poly of polys) {
        let part = poly;
        for (const [axis, bound, sign] of [[0, rect[0], 1], [0, rect[2], -1], [1, rect[1], 1], [1, rect[3], -1]]) if (Number.isFinite(bound) && part.length >= 3) part = clip(part, axis, bound, sign, EPS);
        if (part.length >= 3) pieces.push(part);
      }
      if (!pieces.length) continue;
      const [x0, y0, x1, y1] = boundsOf(pieces);
      if (x1 - x0 < THIN || y1 - y0 < THIN) continue;
      // середина куска — по площади его треугольников
      let weight = 0;
      const sum = [0, 0, 0, 0]; // вдоль пути, от пола, u, v
      for (const part of pieces) for (let k = 1; k + 1 < part.length; k++) {
        const [a, b, c] = [part[0], part[k], part[k + 1]], size = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
        weight += size;
        [tail, tail + 1, uvAt, uvAt + 1].forEach((at, n) => (sum[n] += (size * (a[at] + b[at] + c[at])) / 3));
      }
      if (weight < 1e-6) continue;
      if (++count > CAP) continue; // дальше только счёт
      const arrays = pack(geometry, pieces), fix = (value) => Math.round(value * 10) / 10;
      if (!arrays.position.length) { count--; continue; }
      tiles.push({ facet, i: cell.i, j: cell.j, mid: [fix(sum[0] / weight), fix(sum[1] / weight)], spot: [(sum[2] / weight) * 1000, (1 - sum[3] / weight) * 1000], ...arrays });
    }
  }
  if (count > CAP) return many(count);
  if (count < 2) return { record: item, refused: "в части одна плитка — резать нечего", count };
  tiles.sort((a, b) => a.facet - b.facet || a.j - b.j || a.i - b.i);
  const index = new Map(tiles.map((tile, n) => [`${tile.facet},${tile.i},${tile.j}`, n]));
  const find = (facet, [u, v]) => {
    const box = boxes.get(facet), [x, y] = toGrid(u, v);
    if (!box) return -1;
    for (const cell of cellsAt([x, y, x, y])) {
      const rect = rectOf(cell, box);
      if (rect && x >= rect[0] && x <= rect[2] && y >= rect[1] && y <= rect[3]) return index.get(`${facet},${cell.i},${cell.j}`) ?? -1;
    }
    return -1;
  };
  return { record: item, frame, tiles, find };
}
