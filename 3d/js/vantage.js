// «Показать»: куда встать, чтобы увидеть поверхность. Логика без графики: точки — массивы [x, y, z]
// в метрах, оси three.js (y вверх); что заслоняет, говорит колбэк blocked(a, b) — луч по сцене у редактора.

/** Доля точек samples, до которых из p ничего не заслоняет. */
export function seen(p, samples, blocked) {
  return samples.filter((s) => !blocked(p, s)).length / samples.length;
}

/**
 * Точка обзора. Из точек съёмки cams ([{ at, room }]) — та, откуда видно больше точек предмета (с шагом в четверть),
 * затем своей комнаты room, затем ближняя. От неё — по горизонтали к центру, пока шар radius не займёт ~60 % кадра
 * по вертикали (fov — вертикальный угол, градусы), но не ближе radius + 0,5 м, не круче ~60° вверх-вниз и не дальше
 * самой точки съёмки. Вблизи заслонено или путь перекрыт — шагами назад к точке съёмки; не видно ниоткуда — не подходим.
 * height — высота глаз: точки съёмки бывают и у пола (снизу на светильники), оцениваются и встаём — на ней.
 * Без height — на высоте самой точки. Точек нет — null.
 */
export function vantage({ cams, room, center, radius, samples, fov, blocked, height }) {
  if (!cams.length) return null;
  const rated = cams.map((cam) => {
    const at = [cam.at[0], height ?? cam.at[1], cam.at[2]];
    return { at, see: seen(at, samples, blocked), home: Number(cam.room === room), far: Math.hypot(at[0] - center[0], at[1] - center[1], at[2] - center[2]) };
  });
  rated.sort((a, b) => Math.floor(b.see * 4) - Math.floor(a.see * 4) || b.home - a.home || a.far - b.far);
  const { at: start, see } = rated[0];
  const dx = center[0] - start[0], dz = center[2] - start[2], dy = center[1] - start[1], h0 = Math.hypot(dx, dz);
  if (h0 === 0 || see === 0) return { position: start, target: center };
  const need = Math.max(radius / Math.sin((fov * Math.PI) / 180 * 0.3), radius + 0.5);
  const h = Math.min(Math.max(Math.sqrt(Math.max(need ** 2 - dy ** 2, 0)), 0.6 * Math.abs(dy)), h0);
  for (const k of [0, 1 / 3, 2 / 3]) {
    const t = h + (h0 - h) * k;
    const p = [center[0] - (dx / h0) * t, start[1], center[2] - (dz / h0) * t];
    if (!blocked(start, p) && seen(p, samples, blocked) >= see) return { position: p, target: center };
  }
  return { position: start, target: center };
}
