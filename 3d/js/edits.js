// Правки отделки на сайте, без three.js. Правки — слой в формате набора ({ materials, assign }) поверх отделки
// каждой комнаты; выгруженный набор кладётся в model/variants/ и применяется в Blender paint.apply_variant.
// table — текущая раскраска из looks.paintedRooms: id объекта → { material, свойства…, pattern, scope }.
import { DEFAULT, NONE, PLACE, patterns, roomOf } from "./looks.js";

const PROPS = Object.keys(DEFAULT);
const SKIP = new Set(["в", "во", "на", "у", "за", "с", "со", "под", "над", "и", "к", "из", "от", "для", "по"]);

// --- поиск поверхностей: порт pipeline/lookup.py ---

export const norm = (text) => (text.toLowerCase().replaceAll("ё", "е").match(/[a-zа-я0-9]+/g) ?? []).join(" ");
/** Основы слов: у длинных срезаем окончание до двух букв, предлоги выкидываем. */
export const stems = (text) => norm(text).split(" ").filter((w) => w && !SKIP.has(w)).map((w) => (w.length < 5 ? w : w.slice(0, Math.max(4, w.length - 2))));

/** Id поверхностей по словам: каждое слово должно начинать слово подписи или алиаса. Фраза, совпавшая с алиасом
 *  целиком, даёт только такие объекты («стена у ванны» — одна стена). room — комната или подзона, точное значение. */
export function find(objects, text, room) {
  const hits = [], exact = [], wanted = stems(text), phrase = norm(text);
  if (wanted.length === 0) return [];
  for (const id of Object.keys(objects).sort()) {
    const object = objects[id];
    if (room && object.room !== room) continue;
    const words = norm([object.label.split(" — ").slice(1).join(" — ") || object.label, ...object.aliases].join(" ")).split(" ");
    if (!wanted.every((stem) => words.some((word) => word.startsWith(stem)))) continue;
    if (object.aliases.some((alias) => norm(alias) === phrase)) exact.push(id);
    hits.push(id);
  }
  return exact.length ? exact : hits;
}

// --- правки ---

/** Имя копии материала для одной комнаты: mat-floor-parquet → mat-hall-floor-parquet. */
export function roomMaterial(name, room, data) {
  const rooms = [...data.rooms.map((r) => r.id), ...Object.keys(data.zones)].join("|");
  return `mat-${room}-${name.replace(/^mat-/, "").replace(new RegExp(`^(${rooms})-`), "")}`;
}

const usersOf = (table, material) => Object.keys(table).filter((id) => table[id].material === material);

/** Кто покрасится: поверхности ids (одна или список) в области scope — по записи { material, ids, room? } на материал:
 *    "object" — сами поверхности;
 *    "room"   — все носители их материалов в их комнатах (вышли все носители — одна запись без room, иначе по комнате);
 *    "all"    — все носители материала. */
export function targets(table, data, ids, scope) {
  const picked = [].concat(ids), out = [];
  for (const material of new Set(picked.map((id) => table[id].material))) {
    const users = usersOf(table, material), mine = picked.filter((id) => table[id].material === material);
    if (scope === "object") out.push({ material, ids: mine });
    else if (scope === "all") out.push({ material, ids: users });
    else {
      const rooms = new Set(mine.map((id) => roomOf(id, data)));
      const near = users.filter((id) => rooms.has(roomOf(id, data)));
      if (near.length === users.length) out.push({ material, ids: users });
      else for (const room of rooms) out.push({ material, ids: near.filter((id) => roomOf(id, data) === room), room });
    }
  }
  return out;
}

/** Общее начало id по дефисам: kitchen-tall-front-1, kitchen-tall-door → kitchen-tall. */
function prefix(ids) {
  const parts = ids.map((id) => id.split("-")), head = [];
  for (let i = 0; parts.every((p) => i < p.length && p[i] === parts[0][i]); i++) head.push(parts[0][i]);
  return head.join("-");
}

/** Имя новой копии, которого не носит никто в раскраске и нет среди правок: иначе копия слилась бы с чужим материалом. */
function fresh(name, table, edits) {
  const taken = new Set([...Object.values(table).map((entry) => entry.material), ...Object.keys(edits.materials)]);
  let out = name;
  for (let n = 2; taken.has(out); n++) out = `${name}-${n}`;
  return out;
}

/** Покрасить поверхности ids (одна или список): вернуть новый слой правок. changes — { color?, roughness?, pattern?,
 *  pin?, shift? } или все свойства другого материала (пипетка); чего в changes нет, у каждого материала остаётся своё.
 *  pin и shift — где лежит рисунок (placement.js): с другим рисунком они ставятся заново. scope — область
 *  (targets); по каждому материалу выделения:
 *    охвачены все его носители — правка материала на месте;
 *    "room" — копия mat-<комната>-… для комнаты;
 *    иначе — одна копия на всех покрашенных вместе: mat-<id> у одной поверхности (как paint.recolor),
 *    mat-<общее начало id>-set у нескольких. */
export function recolor(edits, table, data, ids, scope, changes) {
  const next = { materials: { ...edits.materials }, assign: { ...edits.assign } };
  for (const { material, ids: mine, room } of targets(table, data, ids, scope)) {
    const current = table[mine[0]], props = {};
    for (const key of PROPS) props[key] = changes[key] ?? current[key];
    // Без рисунка (null в раскраске) — записываем явно: иначе набор вернул бы базовый рисунок материала.
    props.pattern = changes.pattern ?? current.pattern ?? NONE;
    // Привязка и сдвиг рисунка: из правки, иначе прежние; рисунок сменился — заново. «Как есть» и нулевой сдвиг не пишутся.
    // Без рисунка привязывать нечего: правка только места такой материал не трогает вовсе (в выделении рядом с рисунком).
    const swapped = changes.pattern != null && changes.pattern !== (current.pattern ?? NONE), bare = props.pattern === NONE;
    if (bare && Object.keys(changes).every((key) => PLACE.includes(key))) continue;
    for (const key of bare ? [] : PLACE) {
      const value = key in changes ? changes[key] : swapped ? null : current[key];
      if (value != null && !(key === "shift" && !value[0] && !value[1])) props[key] = value;
    }
    const target = mine.length === usersOf(table, material).length ? material
      : room ? roomMaterial(material, room, data)
      : fresh(mine.length === 1 ? `mat-${mine[0]}` : `mat-${[prefix(mine), "set"].filter(Boolean).join("-")}`, table, next);
    next.materials[target] = props;
    if (target !== material) for (const id of mine) next.assign[id] = target;
  }
  return next;
}

/** «Как было»: снять с поверхностей ids (одна или список) верхнюю правку, от которой зависит их вид — по разу на материал.
 *  Правка снимается целиком — со всех поверхностей, что красились вместе: копия материала уходит вместе со своими
 *  назначениями, правка материала на месте — у всех, кто его носит. Красили и так, и так — первый вызов снимает копию,
 *  второй — правку самого материала. */
export function revert(edits, table, ids) {
  let next = edits;
  for (const [name, id] of new Map([].concat(ids).map((id) => [table[id].material, id]))) {
    const { [name]: dropped, ...materials } = next.materials;
    const copy = next.assign[id] === name;
    next = { materials, assign: copy ? Object.fromEntries(Object.entries(next.assign).filter(([, material]) => material !== name)) : next.assign };
  }
  return next;
}

/** Правки списком: по группе на правленый материал — { material, ids — кто его носит }. */
export function overrides(edits, table) {
  return [...new Set([...Object.keys(edits.materials), ...Object.values(edits.assign)])]
    .map((material) => ({ material, ids: usersOf(table, material) }))
    .filter((group) => group.ids.length);
}

// --- выгрузка ---

const signature = (entry) => JSON.stringify([...PROPS.map((key) => (typeof entry[key] === "number" ? Math.round(entry[key] * 1000) / 1000 : entry[key])), entry.pattern,
                                             ...PLACE.map((key) => entry[key] ?? null)]);

/** Вся раскраска сайта одним набором для Blender: чем она отличается от отделки дизайнера (как paint.changes).
 *  На сайте комнаты независимы, в Blender материал один на имя: где одноимённый материал в комнатах разный,
 *  большинство объектов оставляет имя, остальные получают копию mat-<комната>-…. */
export function exportVariant(table, data, name, label = "") {
  const byName = {};
  for (const [id, entry] of Object.entries(table)) ((byName[entry.material] ??= {})[signature(entry)] ??= []).push(id);
  const look = { materials: {}, assign: {} };
  const wanted = {}; // имя материала → рисунок, который должен получиться
  for (const [material, groups] of Object.entries(byName)) {
    const ordered = Object.values(groups).sort((a, b) => b.length - a.length);
    ordered.forEach((ids, index) => {
      let target = material;
      if (index > 0) {
        target = roomMaterial(material, roomOf(ids[0], data), data);
        for (let n = 2; target in look.materials; n++) target = `${roomMaterial(material, roomOf(ids[0], data), data)}-${n}`;
      }
      const entry = table[ids[0]];
      look.materials[target] = Object.fromEntries([...PROPS.map((key) => [key, entry[key]]), ...PLACE.filter((key) => entry[key] != null).map((key) => [key, entry[key]])]);
      wanted[target] = entry.pattern;
      for (const id of ids) look.assign[id] = target;
    });
  }
  // Рисунок пишем только там, где без поля вышел бы другой: как gen_pattern в Blender.
  const derived = patterns(look, data);
  for (const [material, pattern] of Object.entries(wanted)) if ((pattern ?? null) !== derived[material]) look.materials[material].pattern = pattern ?? NONE;

  const base = data.base.materials;
  const same = (a, b) => b && a.color === b.color && PROPS.every((key) => key === "color" || Math.abs(a[key] - b[key]) < 0.002) && !a.pattern
    && PLACE.every((key) => String(a[key] ?? "") === String(b[key] ?? ""));
  const materials = {}, assign = {};
  for (const material of Object.keys(look.materials).sort()) if (!same(look.materials[material], base[material])) materials[material] = look.materials[material];
  for (const id of Object.keys(look.assign).sort()) if (look.assign[id] !== data.objects[id].material) assign[id] = look.assign[id];
  // Разрезы стен (splits.js) — только тех, чья секция есть в наборе: без них id секций в модели не найти.
  const splits = Object.fromEntries(Object.entries(data.splits ?? {}).filter(([wall]) => Object.values(data.parts[wall]).some((id) => id in assign)));
  return { name, label, base: false, over: data.base.name, saved: new Date().toISOString().slice(0, 10),
           note: `Выгружено с 3D-сайта (модель от ${data.build.date}).`, materials, assign, ...(Object.keys(splits).length ? { splits } : {}) };
}
