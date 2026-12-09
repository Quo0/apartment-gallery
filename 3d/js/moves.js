// Перестановка: положения предметов поверх модели — логика без графики; гизмо и панель — mover.js.
// Запись: { id корня связки: { at: [x, y, z] мм, quat: [x, y, z, w] } } в осях модели (x — восток, y — север, z — вверх).
// Это location и ориентация объекта в Blender: файл с сайта можно применить к сцене без пересчёта и без задвоения
// при повторе. Деталь (фасад, ручка, экран) своей записи не имеет: едет за корпусом.

export const LOCKS = ["fixed", "shell", "bearing"]; // замки по возрастанию, как plan.LOCKS; нет замка — предмет свободен

const fix = (value, digits) => Number(value.toFixed(digits)) + 0; // + 0: без «−0»
const mul = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
const inv = ([x, y, z, w]) => [-x, -y, -z, w];
/** Поворот от положения в модели до нынешнего, w ≥ 0. */
function turnFrom(move, base) {
  const q = mul(move.quat, inv(base.quat));
  return q[3] < 0 ? q.map((v) => -v) : q;
}

/** Узел three.js (Y вверх, метры; position и quaternion — массивы) → запись в осях модели. */
export function toModel([x, y, z], [qx, qy, qz, qw]) {
  return { at: [fix(x * 1000, 1), fix(-z * 1000, 1), fix(y * 1000, 1)], quat: [fix(qx, 5), fix(-qz, 5), fix(qy, 5), fix(qw, 5)] };
}

/** Запись в осях модели → position и quaternion узла three.js. */
export function toThree({ at, quat }) {
  return { position: [at[0] / 1000, at[2] / 1000, -at[1] / 1000 + 0], quaternion: [quat[0], quat[2], -quat[1] + 0, quat[3]] };
}

/** Чем запись отличается от положения в модели: d — сдвиг, мм; turn — поворот вокруг вертикали, градусы
 *  (против часовой, если смотреть сверху), или null — предмет наклонён, одним углом не описать. */
export function offset(move, base) {
  const [x, y, z, w] = turnFrom(move, base);
  return { d: move.at.map((v, i) => Math.round(v - base.at[i]) + 0), turn: Math.hypot(x, y) > 1e-3 ? null : fix((Math.atan2(z, w) * 360) / Math.PI, 1) };
}

/** Запись из положения в модели, сдвига d (мм) и поворота turn (градусы вокруг вертикали). */
export function pose(base, d, turn = 0) {
  const half = (turn * Math.PI) / 360;
  return { at: base.at.map((v, i) => fix(v + d[i], 1)), quat: mul([0, 0, Math.sin(half), Math.cos(half)], base.quat).map((v) => fix(v, 5)) };
}

/** Подпись строки «Перемещено»: «320 мм · 15°». */
export function caption(move, base) {
  const { d, turn } = offset(move, base), far = Math.round(Math.hypot(...d));
  const angle = turn === null ? "наклон" : turn ? `${String(turn).replace("-", "−").replace(".", ",")}°` : "";
  return [far ? `${far} мм` : "", angle].filter(Boolean).join(" · ");
}

const numbers = (list, n) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
const valid = (move) => numbers(move?.at, 3) && numbers(move?.quat, 4) && Math.abs(Math.hypot(...move.quat) - 1) < 1e-3;
/** Запись совпала с положением в модели: до 0,5 мм и 0,05°. Поворот делится на длины записей: в пяти знаках она не ровно 1. */
export const same = (move, base) => move.at.every((v, i) => Math.abs(v - base.at[i]) <= 0.5)
  && 1 - turnFrom(move, base)[3] / (Math.hypot(...move.quat) * Math.hypot(...base.quat)) < 1e-7;

/** Предмет с таким замком двигается? Встроенное (fixed) — когда замок снят; коробка и несущее — никогда. */
export const movable = (lock, unlocked = false) => !lock || (lock === "fixed" && unlocked);

/** Предмет заперт — не двигается и не удаляется? Коробка и несущее — всегда. У остальных решает свой замок пользователя
 *  (override: true — заперт, false — отперт); без него встроенное заперто, пока его не сдвинули (moved: запись в moves). */
export const locked = (lock, override, moved = false) => !movable(lock, true) || (override ?? (lock === "fixed" && !moved));

/** Записи из чекпоинта, ссылки или файла → только годные: предмет есть (base — положения корней связок в модели),
 *  не заперт намертво и стоит не там, где в модели. Свой замок не спрашивается: он про действия, а не про загрузку. */
export function clean(moves, base, objects) {
  const out = {};
  for (const [id, move] of Object.entries(moves ?? {})) {
    if (id in base && valid(move) && movable(objects[id]?.lock, true) && !same(move, base[id])) out[id] = { at: [...move.at], quat: [...move.quat] };
  }
  return out;
}

/** Удалённые предметы из чекпоинта, ссылки или файла → только годные: корни связок модели (base), не коробка; без
 *  повторов, по алфавиту. Предмет, которого в модели уже нет, и так удалён — запись просто уходит. */
export const cleanRemoved = (removed, base, objects) =>
  [...new Set(Array.isArray(removed) ? removed : [])].filter((id) => typeof id === "string" && id in base && movable(objects[id]?.lock, true)).sort();

/** Почему предмет не двигается — строка для карточки; пусто — свободен. */
export function lockNote({ kind, lock, bearing, outer }) {
  if (lock === "bearing") {
    if (kind !== "wall") return kind === "floor" || kind === "ceiling" ? "Перекрытие — не двигается" : "Несущая конструкция — не двигается";
    if (bearing) return `Несущая конструкция${bearing < 1 ? ` на ${Math.round(bearing * 100)} % длины` : ""} — не переносится`;
    return "Наружная стена квартиры — не переносится";
  }
  if (lock === "shell") return kind === "wall" ? "Перегородка: переносится правкой модели, не на сайте" : "Часть коробки: меняется правкой модели, не на сайте";
  return lock === "fixed" ? "Встроено: сначала снять замок" : "";
}

/** Предмет целиком — корень связки: parents — { id детали: id корпуса }, как в сцене Blender. */
export function rootOf(id, parents) {
  while (parents[id]) id = parents[id];
  return id;
}
