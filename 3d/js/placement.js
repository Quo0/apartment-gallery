// Где на поверхности лежит рисунок: привязка к краю или центру (pin) и сдвиг (shift) — свойства материала в наборе,
// как pattern. Логика без three.js. Та же формула начала рисунка — в pipeline/paint.py (_origin): сайт и Blender
// кладут рисунок одинаково. Развёртку мешам пишет pipeline/build.py (fill): метры сцены, «коробкой».

/** Начало рисунка в развёртке, метры: u — вправо, если стоять к поверхности лицом, v — вверх.
 *  meta — запись рисунка из index.json (size — мм, anchor — класть от угла развёртки);
 *  corner — [левый, нижний] угол развёртки всех объектов, которые носят материал (нужен при anchor);
 *  edges — [левый, правый] края этих объектов для привязки (span; нужны при pin);
 *  pin — "left" / "center" / "right": к краю или середине; пусто — как задаёт рисунок;
 *  shift — [вправо, вверх], мм. По высоте привязки нет: низ — как у рисунка. */
export function origin(meta, corner = [0, 0], edges = [0, 0], pin, shift) {
  const [left, right] = edges;
  const u = pin === "left" ? left : pin === "right" ? right : pin === "center" ? (left + right) / 2 - meta.size[0] / 2000 : meta.anchor ? corner[0] : 0;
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

/** Края поверхности для привязки рисунка: [левый, правый]. У вертикальной грани развёртка идёт вдоль неё самой,
 *  поэтому у стены с углом или ступенькой общего «лево — право» нет: края берутся по граням главной ориентации —
 *  той, чья площадь больше (groups — группы из addFace по всем объектам материала). Поровну (перед и зад корпуса) —
 *  та, чья нормаль больше по порядку (x, y, z): на сайте и в Blender (paint._span) выбор один. */
export function span(groups) {
  let best = null;
  for (const group of groups) {
    const more = best && upto(group.area, 1e-4) - upto(best.area, 1e-4), later = best && group.normal.find((v, i) => v !== best.normal[i]) > best.normal.find((v, i) => v !== group.normal[i]);
    if (!best || more > 1e-9 || (Math.abs(more) <= 1e-9 && later)) best = group;
  }
  return best ? [best.left, best.right] : [0, 0];
}

/** Точка на грани сдвинулась на delta (метры, оси three.js: x — восток, y — вверх, z — юг; грань с нормалью normal) —
 *  на сколько сдвинулась её развёртка. Горизонтальная грань развёрнута планом, (x, y) модели; вертикальная — вдоль
 *  себя слева направо и по высоте. */
export function uvDelta([nx, ny, nz], [dx, dy, dz]) {
  return Math.abs(ny) > 0.7 ? [dx, -dz] : [dx * nz - dz * nx, dy];
}
