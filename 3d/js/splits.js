// Деление стен на секции: логика без графики; сцену пересобирает main.js (resplit), режим «Разделить» — cutter.js.
// Разрезы — блок состояния сайта рядом с choice и edits:
//   splits: { id стены: { cuts: [мм…], heights: { номер полосы: мм } } }
// cuts — вертикальные разрезы: мм от левого края стены, если стоять к ней лицом из комнаты, вдоль её пути (ступеньки
// входят в длину), по возрастанию. heights — горизонтальный разрез полосы: отметка от чистового пола; одна на полосу —
// столько умеет модель (поле splits у участка стены в rooms.json, объекты -lower / -upper).
// Секция — обычная поверхность со своим id: <стена>-1…N слева направо, по высоте -lower / -upper — как назвала бы модель.

export const MIN = 20; // мм: ближе к краю стены, к соседнему разрезу, к полу или к верху разрез не ставится
const fix = (value) => Math.round(value * 10) / 10; // значения — до 0,1 мм, как координаты модели
const number = (value) => (typeof value === "number" && Number.isFinite(value) ? fix(value) : null);

/** Разрез в принятом виде: пустые поля убраны; пустой разрез — null. */
function tidy(cuts, heights) {
  const split = {};
  if (cuts.length) split.cuts = cuts;
  if (Object.keys(heights).length) split.heights = heights;
  return Object.keys(split).length ? split : null;
}

/** Ячейки стены в мм: полосы слева направо, в полосе низ, потом верх. key — хвост id секции: "2", "3-lower";
 *  без вертикальных разрезов — "lower" / "upper". length — длина пути стены, top — её верх от чистового пола. */
export function layout(split, length, top) {
  const cuts = split?.cuts ?? [], heights = split?.heights ?? {}, edges = [0, ...cuts, length], cells = [];
  for (let k = 1; k < edges.length; k++) {
    const cell = (band, z0, z1) => cells.push({ key: [cuts.length ? k : "", band].filter(Boolean).join("-"), s0: edges[k - 1], s1: edges[k], z0, z1 });
    if (heights[k] === undefined) cell("", 0, top);
    else (cell("lower", 0, heights[k]), cell("upper", heights[k], top));
  }
  return cells;
}

const keysOf = (split) => layout(split, Infinity, Infinity).map((cell) => cell.key);

/** Id секций стены: { key: id }. Совпал бы хоть один с id из модели — у этой стены секции называются <стена>-part-N. */
export function sectionIds(id, split, objects) {
  const keys = keysOf(split), stem = keys.some((key) => `${id}-${key}` in objects) ? `${id}-part` : id;
  return Object.fromEntries(keys.map((key) => [key, `${stem}-${key}`]));
}

/** Подпись секции: подпись стены + «, часть N» и «, низ» / «, верх» (как plan.py у деления по высоте). */
export function sectionLabel(label, key) {
  const [first, second] = key.split("-"), strip = /^\d+$/.test(first) ? first : null, band = strip ? second : first;
  return label + (strip ? `, часть ${strip}` : "") + (band === "lower" ? ", низ" : band === "upper" ? ", верх" : "");
}

/** Разрезы из чекпоинта, ссылки, файла или поля ввода → только годные. objects — объекты модели (до деления),
 *  measure(id) → { length, top, bottom? } в мм (bottom — низ стены, если он выше чистового пола) или null, если стена
 *  не делится (остров). lost — стен, которых в модели уже нет. */
export function clean(splits, objects, measure) {
  const out = {};
  let lost = 0;
  for (const [id, split] of Object.entries(splits ?? {})) {
    if (!(id in objects)) {
      lost++;
      continue;
    }
    const size = objects[id].kind === "wall" ? measure(id) : null;
    if (!size) continue;
    const cuts = [];
    const wanted = (Array.isArray(split?.cuts) ? split.cuts : []).map(number).filter((s) => s !== null).sort((a, b) => a - b);
    for (const s of wanted) if (s >= MIN && s <= size.length - MIN && s - (cuts.at(-1) ?? -Infinity) >= MIN) cuts.push(s);
    const heights = {};
    for (const [strip, value] of Object.entries(split?.heights ?? {})) {
      const k = Number(strip), z = number(value);
      if (Number.isInteger(k) && k >= 1 && k <= cuts.length + 1 && z !== null && z >= (size.bottom ?? 0) + MIN && z <= size.top - MIN) heights[k] = z;
    }
    const tidied = tidy(cuts, heights);
    if (tidied) out[id] = tidied;
  }
  return { splits: out, lost };
}

/** Новый вертикальный разрез на месте s: обе половины разделённой полосы держат её отметку, номера правее сдвигаются. */
export function addCut(split, s) {
  const cuts = split?.cuts ?? [], at = cuts.filter((cut) => cut < s).length, heights = {};
  for (const [strip, z] of Object.entries(split?.heights ?? {})) {
    const k = Number(strip);
    if (k <= at + 1) heights[k] = z;
    if (k >= at + 1) heights[k + 1] = z;
  }
  return tidy([...cuts.slice(0, at), s, ...cuts.slice(at)], heights);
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
  return tidy((split?.cuts ?? []).filter((_, i) => i !== index), heights);
}

/** Горизонтальный разрез полосы strip на отметке z; null — убрать. */
export function setHeight(split, strip, z) {
  const heights = { ...split?.heights };
  if (z == null) delete heights[strip];
  else heights[strip] = z;
  return tidy(split?.cuts ?? [], heights);
}

const stripOf = (key) => (/^\d/.test(key) ? parseInt(key, 10) : 1); // полоса секции по её ключу
const stripKeys = (split, strip) => keysOf(split).filter((key) => stripOf(key) === strip);

/** Разрез тянут мышью на место value (мм). grab — что тянут: { cut: номер в cuts } или { strip: полоса } — её
 *  отметку; size — { length, top, bottom? } стены. Ответ:
 *  move — разрезы со сдвинутым: ближе MIN к соседнему разрезу и к краю стены он не подходит;
 *  gone — 0, либо −1 / 1: дотянули до соседа или края слева (снизу) / справа (сверху) — часть между ними исчезает;
 *  тогда squash — разрезы без неё, keep — ключи секций части, которая росла: её отделка занимает освободившееся место. */
export function drag(split, grab, value, size) {
  const cuts = split?.cuts ?? [], k = grab.cut, vertical = k !== undefined;
  const lo = (vertical ? (cuts[k - 1] ?? 0) : (size.bottom ?? 0)) + MIN, hi = (vertical ? (cuts[k + 1] ?? size.length) : size.top) - MIN;
  // Место — до 0,1 мм и внутрь пределов: длина и низ стены некруглые, округление после зажима вынесло бы разрез за предел.
  const at = Math.min(Math.max(fix(value), Math.ceil(lo * 10 - 1e-6) / 10), Math.floor(hi * 10 + 1e-6) / 10), gone = value < lo ? -1 : value > hi ? 1 : 0;
  const move = vertical ? { ...split, cuts: cuts.map((cut, i) => (i === k ? at : cut)) } : setHeight(split, grab.strip, at);
  if (!gone) return { move, gone };
  // Вправо: исчезает полоса правее разреза, растёт левая — и наоборот. Вверх: исчезает верх полосы, растёт низ.
  if (vertical) return { move, gone, squash: removeCut(split, k, gone > 0 ? "left" : "right"), keep: stripKeys(split, gone > 0 ? k + 1 : k + 2) };
  return { move, gone, squash: setHeight(split, grab.strip, null), keep: stripKeys(split, Number(grab.strip)).filter((key) => key.endsWith(gone > 0 ? "lower" : "upper")) };
}

/** Объединить выделенные секции (keys — их ключи): уходит отметка полосы, у которой выделены и низ, и верх, и разрез,
 *  по обе стороны которого полосы выделены целиком. Ответ — разрезы после этого (null — стена снова целая);
 *  undefined — объединять нечего: секции не соседние или полоса выделена не вся. */
export function join(split, keys) {
  const picked = new Set(keys), strips = (split?.cuts ?? []).length + 1;
  const whole = (strip) => stripKeys(split, strip).every((key) => picked.has(key));
  let out = split ?? null, changed = false;
  for (let strip = 1; strip <= strips; strip++) {
    if (split?.heights?.[strip] !== undefined && whole(strip)) (out = setHeight(out, strip, null), changed = true);
  }
  // справа налево: номера разрезов и полос левее убранного не меняются
  for (let cut = strips - 2; cut >= 0; cut--) if (whole(cut + 1) && whole(cut + 2)) (out = removeCut(out, cut), changed = true);
  return changed ? out : undefined;
}

/** Назначения материалов после правки разрезов стены id. before / after — разрез до и после (или undefined),
 *  size — { length, top } стены, objects — объекты модели (до деления).
 *  Разрезы только сдвинулись (секции те же) — каждая остаётся при своей записи, как бы далеко разрез ни уехал.
 *  Иначе новая секция берёт запись прежней ячейки, в которую попала её середина; разрезов не стало — стена берёт
 *  запись левой нижней. keep — id прежних секций-победителей: новая секция, в которую попала середина такой, берёт
 *  её запись, а нет записи — остаётся без неё (объединение: чья отделка остаётся, выбрал человек). Попало несколько
 *  победителей — берёт первого по списку keep. */
export function inherit(assign, id, before, after, size, objects, keep = []) {
  if (before && after && String(keysOf(before)) === String(keysOf(after))) return { ...assign };
  const cellsOf = (split) => {
    const ids = split ? sectionIds(id, split, objects) : { "": id };
    return layout(split, size.length, size.top).map((cell) => ({ ...cell, id: ids[cell.key] }));
  };
  const middle = (cell) => [(cell.s0 + cell.s1) / 2, (cell.z0 + cell.z1) / 2];
  const holds = (cell, [s, z]) => s >= cell.s0 && s <= cell.s1 && z >= cell.z0 && z <= cell.z1;
  const old = cellsOf(before), winners = keep.map((id) => old.find((cell) => cell.id === id)).filter(Boolean), out = { ...assign }; // в порядке keep
  for (const cell of old) delete out[cell.id];
  for (const cell of cellsOf(after)) {
    const from = winners.find((was) => holds(cell, middle(was))) ?? (after ? old.find((was) => holds(was, middle(cell))) : old[0]);
    if (from && from.id in assign) out[cell.id] = assign[from.id];
  }
  return out;
}

/** Данные сайта с секциями вместо разрезанных стен. source — поля apartment.json: objects, light, current, variants,
 *  presets (не меняются); splits — уже очищенные. В ответе те же поля и parts: { id стены: { key: id секции } }.
 *  Назначение на стену в наборе раскрывается на все её секции: пресет, красивший стену целиком, красит их все. */
export function derive(source, splits, measure) {
  const parts = {}, order = {}, objects = {};
  for (const [id, object] of Object.entries(source.objects)) {
    const split = splits[id];
    if (!split || !measure(id)) {
      objects[id] = object;
      continue;
    }
    parts[id] = sectionIds(id, split, source.objects);
    order[id] = keysOf(split).map((key) => parts[id][key]);
    for (const key of keysOf(split)) objects[parts[id][key]] = { ...object, label: sectionLabel(object.label, key) };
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
  };
}

/** Стена модели, секцией которой id мог бы быть, — по имени, какие бы разрезы сейчас ни действовали; иначе null.
 *  Свои группы помнят секции и тогда, когда разрез ещё не применён (загрузка страницы) или снят отменой. */
export function sectionOf(id, objects) {
  for (const tail of [/-\d+-(?:lower|upper)$/, /-(?:\d+|lower|upper)$/]) {
    const wall = tail.test(id) ? id.replace(tail, "").replace(/-part$/, "") : null;
    if (wall && objects[wall]?.kind === "wall") return wall;
  }
  return null;
}

/** Стена, секцией которой является id; не секция — null. */
export function wallOf(id, parts) {
  return Object.keys(parts).find((wall) => Object.values(parts[wall]).includes(id)) ?? null;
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

/** Место вершины меша на грани: [мм вдоль пути, мм от чистового пола]. */
function place({ position: p }, wall, facet, vertex) {
  const t = (p[vertex * 3] - facet.a[0]) * facet.dir[0] + (p[vertex * 3 + 2] - facet.a[1]) * facet.dir[1];
  return [facet.s0 + t * 1000, (p[vertex * 3 + 1] + wall.lift) * 1000];
}

/** Точка на стене (локальные метры) → { s, z, facet }: мм вдоль пути, мм от чистового пола, номер грани. */
export function locate(wall, [x, y, z]) {
  let best = null;
  wall.facets.forEach((facet, index) => {
    const t = ((x - facet.a[0]) * facet.dir[0] + (z - facet.a[1]) * facet.dir[1]) * 1000;
    const off = Math.abs(x * facet.n[0] + z * facet.n[1] - facet.d) * 1000 + Math.max(0, -t, t - facet.len);
    if (!best || off < best.off) best = { off, s: facet.s0 + Math.min(Math.max(t, 0), facet.len), facet: index };
  });
  return { s: best.s, z: (y + wall.lift) * 1000, facet: best.facet };
}

/** Точки стены от места s0 до s1 на высоте z (мм) — через вершины пути между ними; локальные метры. s0 = s1 — одна точка. */
export function polyline(wall, s0, s1, z) {
  const at = (s) => {
    const facet = wall.facets.find((other) => s <= other.s0 + other.len + 1e-6) ?? wall.facets.at(-1);
    const t = (Math.min(Math.max(s, facet.s0), facet.s0 + facet.len) - facet.s0) / 1000;
    return [facet.a[0] + facet.dir[0] * t, z / 1000 - wall.lift, facet.a[1] + facet.dir[1] * t];
  };
  return [s0, ...wall.corners.filter((corner) => corner > s0 + 1e-6 && corner < s1 - 1e-6), ...(s1 > s0 ? [s1] : [])].map(at);
}

/** Стена на месте s сплошная на всю высоту? Нет — там проём: модель такой разрез не построит.
 *  В вершине пути проверяется грань справа от неё. */
export function covered(wall, geometry, s) {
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
    total += Math.max(0, z1 - Math.max(z0, upto));
    upto = Math.max(upto, z1);
  }
  return total >= wall.top - 2; // от чистового пола: стена-перемычка над проёмом (низ выше пола) не сплошная нигде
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

/** Отсечь многоугольник полуплоскостью sign · (v[axis] − bound) ≥ 0 (Сазерленд — Ходжман); вершина — вектор чисел. */
function clip(poly, axis, bound, sign) {
  const out = [];
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length], dp = sign * (p[axis] - bound), dq = sign * (q[axis] - bound);
    if (dp >= 0) out.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const w = (bound - p[axis]) / (q[axis] - p[axis]);
      out.push(p.map((value, i) => value + (q[i] - value) * w));
    }
  }
  return out;
}

/** Разрезать меш стены на секции: по ячейке layout — { key, position, normal, uv?, uv1? } (Float32Array без индекса).
 *  Каждый треугольник обрезается прямоугольником ячейки в координатах «вдоль пути, высота», атрибуты интерполируются
 *  по тем же весам — рисунок не съезжает, атлас света остаётся прежним. Без разреза — одна секция с key "". */
export function cutWall(geometry, wall, split) {
  const attrs = ATTRS.filter(([name]) => geometry[name]);
  const open = (value, edge, far) => (value === edge ? far : value); // край стены — без отсечения: на округлении ничего не теряется
  const cells = layout(split, wall.length, wall.top).map(({ key, s0, s1, z0, z1 }) => ({ key, out: attrs.map(() => []),
    planes: [[0, open(s0, 0, -Infinity), 1], [0, open(s1, wall.length, Infinity), -1], [1, open(z0, 0, -Infinity), 1], [1, open(z1, wall.top, Infinity), -1]] }));
  for (const facet of wall.facets) for (const tri of facet.tris) {
    // вершина: [вдоль пути, высота, …атрибуты подряд]
    const corners = tri.map((vertex) => [...place(geometry, wall, facet, vertex), ...attrs.flatMap(([name, size]) => Array.from({ length: size }, (_, i) => geometry[name][vertex * size + i]))]);
    for (const cell of cells) {
      let poly = corners;
      for (const [axis, bound, sign] of cell.planes) if (Number.isFinite(bound) && poly.length >= 3) poly = clip(poly, axis, bound, sign);
      for (let k = 1; k + 1 < poly.length; k++) {
        const [a, b, c] = [poly[0], poly[k], poly[k + 1]], u = [b[2] - a[2], b[3] - a[3], b[4] - a[4]], v = [c[2] - a[2], c[3] - a[3], c[4] - a[4]];
        if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2 < 1e-9) continue; // вырожденный
        for (const vertex of [a, b, c]) {
          let from = 2;
          attrs.forEach(([, size], i) => {
            cell.out[i].push(...vertex.slice(from, from + size));
            from += size;
          });
        }
      }
    }
  }
  return cells.map(({ key, out }) => ({ key, ...Object.fromEntries(attrs.map(([name], i) => [name, new Float32Array(out[i])])) }));
}
