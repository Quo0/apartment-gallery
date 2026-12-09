// Линейка: размеры по сцене — логика без графики; режим, слой и панель — ruler.js.
// Линейка — { a: [x, y, z], b: [x, y, z] }: две точки в мм в осях модели (x — восток, y — север, z — вверх от чистового
// пола), как at в moves.js. Рулетка в один клик даёт такую же запись. Линейки живут в браузере отдельно от чекпоинтов,
// как свои группы: отделку переключают, а размеры остаются; в ссылку «поделиться» и файл сохранений едут рядом.
import { toModel, toThree } from "./moves.js";
import { key } from "./object.js";

const KEY = key("apartment-3d-rulers"); // у каждого объекта свои (web/3d/js/object.js)
const UNIT = [0, 0, 0, 1];
const fix = (value) => Number(value.toFixed(1)) + 0; // 0,1 мм; + 0: без «−0»
const numbers = (list, n) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
const digits = (value) => String(Math.round(value)).replace(/\B(?=(\d{3})+$)/g, " "); // 12 345: разряды неразрывным пробелом

/** Точка сцены three.js (Y вверх, метры) → мм в осях модели. */
export const pointToModel = (point) => toModel(point, UNIT).at;
/** Мм в осях модели → точка сцены three.js. */
export const pointToThree = (at) => toThree({ at, quat: UNIT }).position;

/** Длина линейки, мм. */
export const length = ({ a, b }) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
/** Подпись длины: «1 250 мм». */
export const caption = (mm) => `${digits(mm)} мм`;
/** Подпись габаритов: «600 × 580 × 2 400 мм»; размер меньше миллиметра (плоскость) пропускается. */
export function sizeCaption(...sizes) {
  const shown = sizes.filter((size) => Math.round(size) >= 1).map(digits);
  return shown.length ? `${shown.join(" × ")} мм` : "";
}
/** Габариты точек [[x, y, z]…] — метры three.js (Y вверх) в осях корпуса — подписью sizeCaption: в плане (x, z) —
 *  прямоугольник наименьшей площади (minRect), по высоте — размах по y. Точек нет — "". */
export function boxCaption(points) {
  if (!points.length) return "";
  const { w, d } = minRect(points.map(([x, , z]) => [x, z]));
  let low = Infinity, high = -Infinity;
  for (const [, y] of points) (low = Math.min(low, y), high = Math.max(high, y));
  return sizeCaption(w * 1000, d * 1000, (high - low) * 1000);
}

/** Линейки из хранилища, ссылки или файла → только годные: две точки из трёх чисел, длина от 1 мм. */
export function clean(list) {
  return (Array.isArray(list) ? list : [])
    .filter((ruler) => numbers(ruler?.a, 3) && numbers(ruler?.b, 3))
    .map(({ a, b }) => ({ a: a.map(fix), b: b.map(fix) }))
    .filter((ruler) => length(ruler) >= 1);
}

/** Добавить линейки из ссылки или файла: такие же, как уже есть, пропускаются. Вернуть список и число добавленных. */
export function merge(own, incoming) {
  const have = new Set(own.map((ruler) => JSON.stringify(ruler))), fresh = [];
  for (const ruler of clean(incoming)) {
    const key = JSON.stringify(ruler);
    if (!have.has(key)) (have.add(key), fresh.push(ruler));
  }
  return { rulers: fresh.length ? [...own, ...fresh] : own, added: fresh.length };
}

export function loadRulers() {
  try {
    return clean(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export function saveRulers(rulers) {
  try {
    localStorage.setItem(KEY, JSON.stringify(rulers));
  } catch { /* закрытое хранилище: линейки живут до перезагрузки */ }
}

/** Привязка точки на грани к её углам и рёбрам. point — точка под курсором, normal — нормаль грани (единичная),
 *  segments — рёбра меша подряд по шесть чисел (positions у EdgesGeometry), всё в одних осях и единицах;
 *  reach — { corner, edge }: радиусы прилипания, или null — без привязки. В расчёт идут только рёбра, лежащие
 *  в плоскости грани (до tol): дальние и задние рёбра предмета на экране рядом, а в пространстве — нет.
 *  Вернуть { point, kind }: "corner" — угол, "edge" — ребро, "face" — точка как была. */
export function snapPoint(point, normal, segments, reach, tol = 1e-3) {
  if (!reach) return { point, kind: "face" };
  const off = (x, y, z) => Math.abs((x - point[0]) * normal[0] + (y - point[1]) * normal[1] + (z - point[2]) * normal[2]);
  let corner = null, cornerAt = reach.corner, edge = null, edgeAt = reach.edge;
  for (let i = 0; i + 5 < segments.length; i += 6) {
    const [px, py, pz, qx, qy, qz] = [segments[i], segments[i + 1], segments[i + 2], segments[i + 3], segments[i + 4], segments[i + 5]];
    if (off(px, py, pz) > tol || off(qx, qy, qz) > tol) continue;
    for (const [x, y, z] of [[px, py, pz], [qx, qy, qz]]) {
      const far = Math.hypot(x - point[0], y - point[1], z - point[2]);
      if (far <= cornerAt) (cornerAt = far, corner = [x, y, z]);
    }
    const dx = qx - px, dy = qy - py, dz = qz - pz, size = dx * dx + dy * dy + dz * dz;
    const t = size ? Math.min(1, Math.max(0, ((point[0] - px) * dx + (point[1] - py) * dy + (point[2] - pz) * dz) / size)) : 0;
    const on = [px + dx * t, py + dy * t, pz + dz * t], far = Math.hypot(on[0] - point[0], on[1] - point[1], on[2] - point[2]);
    if (far <= edgeAt) (edgeAt = far, edge = on);
  }
  return corner ? { point: corner, kind: "corner" } : edge ? { point: edge, kind: "edge" } : { point, kind: "face" };
}

/** Отрезок в осях камеры (она смотрит вдоль −z) обрезать по ближней плоскости: конец за спиной подтягивается к ней.
 *  Вернуть [a, b] или null — отрезок целиком за спиной. */
export function clipNear(a, b, near) {
  const limit = -near, hidden = (point) => point[2] > limit;
  if (hidden(a) && hidden(b)) return null;
  const cut = (from, to) => { // from виден, to за спиной
    const t = (limit - from[2]) / (to[2] - from[2]);
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, limit];
  };
  return [hidden(a) ? cut(b, a) : a, hidden(b) ? cut(a, b) : b];
}

/** Габарит точек на плоскости — прямоугольник наименьшей площади: { w, d }, w ≥ d. Одна из его сторон идёт вдоль
 *  ребра выпуклой оболочки, поэтому у повёрнутого шкафа выходят его стороны, а не размах по осям плана. */
export function minRect(points) {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const chain = (list) => {
    const out = [];
    for (const point of list) {
      while (out.length > 1 && cross(out.at(-2), out.at(-1), point) <= 0) out.pop();
      out.push(point);
    }
    return out.slice(0, -1);
  };
  const hull = [...chain(sorted), ...chain(sorted.reverse())];
  let best = { w: 0, d: 0 }, area = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length], size = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!size) continue;
    const ux = (q[0] - p[0]) / size, uy = (q[1] - p[1]) / size;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of hull) {
      const u = x * ux + y * uy, v = y * ux - x * uy;
      (u0 = Math.min(u0, u), u1 = Math.max(u1, u), v0 = Math.min(v0, v), v1 = Math.max(v1, v));
    }
    if ((u1 - u0) * (v1 - v0) < area) (area = (u1 - u0) * (v1 - v0), best = { w: Math.max(u1 - u0, v1 - v0), d: Math.min(u1 - u0, v1 - v0) });
  }
  return best;
}
