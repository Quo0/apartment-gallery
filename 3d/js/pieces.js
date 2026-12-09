// Фрагменты составного объекта: логика без графики (спека — plan/3d-site.md, «Фрагменты и скрытие»).
// Фрагмент — связный кусок меша: вершины свариваются по положению (ключ — координата в 0,1 мм), два треугольника
// связаны, только если у них общий край (оба конца); общий угол не связывает. Номера треугольников — в порядке меша.
// Центр фрагмента — центр рамки его вершин, мм в осях модели, абсолютный (как at в moves.json и линейки): меш glb — от
// origin объекта (gen_origin, objects[id].origin в apartment.json), он прибавляется. Центр и опознаёт фрагмент в наборе,
// пока номера плывут. Та же связность и тот же центр — `plan.islands`, `plan.centre`; поменял одну — поменяй другую.

/** Радиус опознания фрагмента по центру, мм. */
export const REACH = 5;

const SIZES = { position: 3, normal: 3, uv: 2, uv1: 2 };
const fix = (value) => Number(value.toFixed(1)) + 0; // 0,1 мм; + 0: без «−0»

/** Номер вершины треугольника t, угол k (0…2). */
const corner = (index, t, k) => (index ? index[3 * t + k] : 3 * t + k);

/** Фрагменты меша: номера треугольников по связным кускам; в порядке наименьшего номера, номера по возрастанию. */
export function islands({ position, index = null }) {
  const count = (index ? index.length : position.length / 3) / 3;
  const weld = new Map(), keys = new Map(); // положение → номер сварки; вершина → номер сварки
  const welded = (v) => {
    if (!keys.has(v)) {
      const key = `${Math.round(position[3 * v] * 10000)},${Math.round(position[3 * v + 1] * 10000)},${Math.round(position[3 * v + 2] * 10000)}`;
      if (!weld.has(key)) weld.set(key, weld.size);
      keys.set(v, weld.get(key));
    }
    return keys.get(v);
  };
  const parent = Array.from({ length: count }, (_, t) => t);
  const root = (t) => { while (parent[t] !== t) t = parent[t] = parent[parent[t]]; return t; };
  const edges = new Map(); // край (пара сварок) → первый треугольник с ним
  for (let t = 0; t < count; t++) {
    const w = [0, 1, 2].map((k) => welded(corner(index, t, k)));
    for (let k = 0; k < 3; k++) {
      const a = w[k], b = w[(k + 1) % 3], key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (edges.has(key)) parent[root(t)] = root(edges.get(key));
      else edges.set(key, t);
    }
  }
  const groups = new Map();
  for (let t = 0; t < count; t++) {
    const r = root(t);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(t);
  }
  return [...groups.values()]; // вставка по возрастанию t: порядок наименьшего номера уже есть
}

/** Центр рамки вершин фрагмента: меш three.js (м, Y вверх) → мм в осях модели; origin — начало меша в модели, мм. */
export function centre({ position, index = null }, triangles, origin = [0, 0, 0]) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles) {
    for (let k = 0; k < 3; k++) {
      const v = corner(index, t, k);
      for (let a = 0; a < 3; a++) {
        const value = position[3 * v + a];
        if (value < lo[a]) lo[a] = value;
        if (value > hi[a]) hi[a] = value;
      }
    }
  }
  const mid = lo.map((value, a) => (value + hi[a]) / 2);
  return [mid[0] * 1000 + origin[0], -mid[2] * 1000 + origin[1], mid[1] * 1000 + origin[2]].map(fix);
}

/** Фрагменты меша и их центры: { list — номера треугольников (islands), centres — мм в осях модели (centre) }.
 *  geometry — BufferGeometry three.js или плоские массивы { position, index }; origin — objects[id].origin из
 *  apartment.json (экспорт без него — [0, 0, 0]: центры от начала меша, опознание в пределах той же выгрузки). */
export function fragmentsOf(geometry, origin = [0, 0, 0]) {
  const mesh = geometry.attributes ? { position: geometry.attributes.position.array, index: geometry.index?.array ?? null } : geometry;
  const list = islands(mesh);
  return { list, centres: list.map((triangles) => centre(mesh, triangles, origin)) };
}

/** Номер единственного центра в радиусе reach от точки at; нет или несколько — −1. */
export function locate(centres, at, reach = REACH) {
  const near = [];
  centres.forEach((c, n) => { if (Math.hypot(c[0] - at[0], c[1] - at[1], c[2] - at[2]) <= reach) near.push(n); });
  return near.length === 1 ? near[0] : -1;
}

/** Меш из выбранных треугольников: Float32Array без индекса; атрибута нет на входе — нет и на выходе. */
export function extract(source, triangles) {
  const out = {};
  for (const [name, size] of Object.entries(SIZES)) {
    const from = source[name];
    if (!from) continue;
    const to = new Float32Array(triangles.length * 3 * size);
    triangles.forEach((t, i) => {
      for (let k = 0; k < 3; k++) {
        const v = corner(source.index, t, k);
        for (let a = 0; a < size; a++) to[(3 * i + k) * size + a] = from[v * size + a];
      }
    });
    out[name] = to;
  }
  return out;
}

/** Id фрагмента n объекта id. */
export const pieceId = (id, n) => `${id}-piece-${n}`;
/** Подпись фрагмента n объекта с подписью label. */
export const pieceLabel = (label, n) => `${label}, фрагмент ${n}`;

/** Наименьший номер n ≥ 1, свободный у объекта id: нет ни объекта `pieceId(id, n)`, ни ключа n в record. */
export function free(id, record, objects) {
  let n = 1;
  while (pieceId(id, n) in objects || n in record) n++;
  return n;
}

/** Чей фрагмент объект id: { object, n } по записи pieces `{ объект: { N: id фрагмента } }`; не фрагмент — null. */
export function ownerOf(id, pieces) {
  for (const [object, record] of Object.entries(pieces))
    for (const [n, piece] of Object.entries(record)) if (piece === id) return { object, n: Number(n) };
  return null;
}
