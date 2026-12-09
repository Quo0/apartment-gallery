// Где на поверхности лежит рисунок: привязка к краю или центру (pin), сдвиг (shift) и поворот (turn) — свойства
// материала в наборе, как pattern. Логика без three.js. Та же формула начала рисунка — в pipeline/paint.py (_origin):
// сайт и Blender кладут рисунок одинаково. Развёртку мешам пишет pipeline/build.py (fill): метры сцены, «коробкой».

/** Поворот рисунка в принятом виде: четверти оборота против часовой, если стоять к поверхности лицом, —
 *  0, 90, 180 или −90 (по часовой). Не число — 0. То же — paint._quarter. */
export function quarter(angle) {
  const turns = ((Math.round((Number(angle) || 0) / 90) % 4) + 4) % 4;
  return turns === 3 ? -90 : turns * 90;
}

/** Повёрнутый рисунок в координатах картинки: картинка = Поворот(rotate − turn) · Масштаб · (развёртка − начало) + сдвиг.
 *  Ответ — { swap — стороны картинки на поверхности поменялись местами (четверть оборота), offset — сдвиг в картинках }.
 *  Сдвиг — целые картинки: рисунок повёрнут «на месте», его рамка по-прежнему стоит левым нижним углом в начале
 *  (у простого повтора это тот же рисунок, что поворот вокруг начала; у зеркального — та же картинка в начале, а не её
 *  отражение). То же — paint._pattern. */
export function turned(turn) {
  const angle = quarter(turn);
  return { angle, swap: angle === 90 || angle === -90, offset: angle === 90 ? [0, 1] : angle === 180 ? [1, 1] : angle === -90 ? [1, 0] : [0, 0] };
}

/** Начало рисунка в развёртке, метры: u — вправо, если стоять к поверхности лицом, v — вверх.
 *  meta — запись рисунка из index.json (size — мм, anchor — класть от угла развёртки);
 *  corner — [левый, нижний] угол развёртки всех объектов, которые носят материал (нужен при anchor);
 *  edges — [левый, правый] края этих объектов для привязки (span; нужны при pin);
 *  pin — "left" / "center" / "right": к краю или середине; пусто — как задаёт рисунок;
 *  shift — [вправо, вверх], мм. По высоте привязки нет: низ — как у рисунка.
 *  turn — поворот рисунка (quarter): на четверти оборота ширина рисунка на поверхности — его высота. */
export function origin(meta, corner = [0, 0], edges = [0, 0], pin, shift, turn = 0) {
  const [left, right] = edges, width = meta.size[turned(turn).swap ? 1 : 0];
  const u = pin === "left" ? left : pin === "right" ? right : pin === "center" ? (left + right) / 2 - width / 2000 : meta.anchor ? corner[0] : 0;
  return [u + (shift?.[0] ?? 0) / 1000, (meta.anchor ? corner[1] : 0) + (shift?.[1] ?? 0) / 1000];
}

const upto = (value, step) => Math.round(value / step) * step + 0; // «+ 0» — без минус-нуля

/** Сложить грань в группы по ориентации (groups — Map): normal — её нормаль в осях модели (x — восток, y — север,
 *  z — вверх), area — площадь, м², left и right — края её развёртки. Нормали сравниваются до сотых. */
export function addFace(groups, normal, area, left, right) {
  const n = normal.map((v) => upto(v, 0.01)), key = n.map((v) => v.toFixed(2)).join();
  const group = groups.get(key) ?? { normal: n, area: 0, left: Infinity, right: -Infinity };
  groups.set(key, { normal: n, area: group.area + area, left: Math.min(group.left, left), right: Math.max(group.right, right) });
  return groups;
}

/** Рамка развёртки меша: { corner — её левый нижний угол [u, v], faces — грани по ориентациям с краями развёртки
 *  каждой (addFace) }. geometry — { position, uv, index? }, плоские массивы как в glb: метры, оси three.js, v сверху
 *  вниз; в ответе — координаты Blender (v вверх), нормали — в осях модели. По рамке считается начало рисунка и
 *  раскладки (origin, layoutOrigin) — и сценой (materials.js), и резкой по плитке (tilecut.js). */
export function uvFrame({ position: p, uv, index }) {
  const faces = new Map(), count = index ? index.length : p.length / 3, at = (i) => (index ? index[i] : i);
  let u0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < uv.length; i += 2) {
    u0 = Math.min(u0, uv[i]);
    v1 = Math.max(v1, uv[i + 1]);
  }
  for (let i = 0; i < count; i += 3) {
    const [a, b, c] = [at(i) * 3, at(i + 1) * 3, at(i + 2) * 3], us = [uv[(a / 3) * 2], uv[(b / 3) * 2], uv[(c / 3) * 2]];
    const e = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], f = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], double = Math.hypot(...n);
    if (double / 2 > 1e-9) addFace(faces, [n[0] / double, -n[2] / double, n[1] / double], double / 2, Math.min(...us), Math.max(...us)); // оси three.js → оси модели
  }
  return { corner: [u0, 1 - v1], faces };
}

/** Края поверхности для привязки рисунка: [левый, правый]. У вертикальной грани развёртка идёт вдоль неё самой,
 *  поэтому у стены с углом или ступенькой общего «лево — право» нет: края берутся по граням главной ориентации —
 *  той, чья площадь больше (groups — группы из addFace по всем объектам материала). Поровну (перед и зад корпуса) —
 *  та, чья нормаль больше по порядку (x, y, z): на сайте и в Blender (paint._span) выбор один. */
export function span(groups) {
  const best = lead(groups);
  return best ? [best.left, best.right] : [0, 0];
}

/** Главная ориентация: группа граней с большей площадью (см. span) или null. */
export function lead(groups) {
  let best = null;
  for (const group of groups) {
    const more = best && upto(group.area, 1e-4) - upto(best.area, 1e-4), later = best && group.normal.find((v, i) => v !== best.normal[i]) > best.normal.find((v, i) => v !== group.normal[i]);
    if (!best || more > 1e-9 || (Math.abs(more) <= 1e-9 && later)) best = group;
  }
  return best;
}

/** Начало раскладки плитки (tiles.js, свойство материала layout) в развёртке, метры: угол опорной плитки.
 *  У стены — левый край главной грани и чистовой пол, у пола и потолка — угол развёртки; плюс layout.origin, мм.
 *  corner и groups — как у origin и span. То же — paint._layout_origin. */
export function layoutOrigin(corner, groups, layout) {
  const main = lead(groups), flat = main && Math.abs(main.normal[2]) > 0.7;
  return [(main ? main.left : corner[0]) + layout.origin[0] / 1000, (flat ? corner[1] : 0) + layout.origin[1] / 1000];
}

/** Точка на грани сдвинулась на delta (метры, оси three.js: x — восток, y — вверх, z — юг; грань с нормалью normal) —
 *  на сколько сдвинулась её развёртка. Горизонтальная грань развёрнута планом, (x, y) модели; вертикальная — вдоль
 *  себя слева направо и по высоте. */
export function uvDelta([nx, ny, nz], [dx, dy, dz]) {
  return Math.abs(ny) > 0.7 ? [dx, -dz] : [dx * nz - dz * nx, dy];
}
