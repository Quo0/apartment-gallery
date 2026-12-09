// Отделка без three.js: те же правила, что у pipeline/paint.py, поэтому сайт красит как Blender.
// Отделка (look) = { materials: имя → свойства, assign: id объекта → имя материала } — формат файла набора в model/variants/.
// data — содержимое data/apartment.json. Сверка с Blender: npm run test:web (эталон пишет pipeline/test_export_web.py).

export const DEFAULT = { color: "#cccccc", roughness: 0.5, metallic: 0, transmission: 0, emission: 0, alpha: 1 };
const PROPS = Object.keys(DEFAULT);
export const NONE = "none"; // рисунок снят явно
export const PLACE = ["pin", "shift", "turn"]; // где и как лежит рисунок: привязка к краю или центру, сдвиг в мм, поворот четвертями оборота (placement.js)
export const LAYOUT = "layout"; // раскладка плитки (tiles.js): есть — рисунок строится из неё, pattern, pin и shift не действуют; turn — поворот рисунка в ячейке (layout.face)

/** Отделка дизайнера: свойства из базового набора, назначения из модели (paint.baseline). */
export function baseLook(data) {
  const assign = {};
  for (const [id, object] of Object.entries(data.objects)) assign[id] = object.material;
  return { materials: structuredClone(data.base.materials), assign };
}

/** Набор поверх отделки, на месте (paint._apply). Объекты, которых в модели уже нет, пропускаются. */
export function apply(look, variant, data) {
  for (const [name, props] of Object.entries(variant.materials ?? {})) {
    const material = (look.materials[name] ??= { ...DEFAULT });
    for (const key of PROPS) if (key in props) material[key] = props[key];
    // Свой рисунок у материала — только если набор задал не тот, что в базовом; иначе рисунок базовый.
    if (props.pattern && props.pattern !== data.base.patterns[name]) material.pattern = props.pattern;
    else delete material.pattern;
    // Привязка, сдвиг и поворот рисунка — тоже целиком из набора: нет поля — нет привязки (paint._apply: gen_pin,
    // gen_shift, gen_turn). Пусто и ноль — то же, что нет поля.
    for (const key of PLACE) {
      if (props[key]) material[key] = props[key];
      else delete material[key];
    }
    // Раскладка плитки — так же: нет поля — нет раскладки (paint._apply: gen_layout).
    if (props[LAYOUT]) material[LAYOUT] = props[LAYOUT];
    else delete material[LAYOUT];
  }
  for (const [id, name] of Object.entries(variant.assign ?? {})) {
    if (!(id in data.objects)) continue;
    look.materials[name] ??= { ...DEFAULT };
    look.assign[id] = name;
  }
  return look;
}

/** Отделка дизайнера + стек наборов (имена из data.variants или сами наборы), слева направо. */
export function stacked(data, stack) {
  const look = baseLook(data);
  for (const item of stack) apply(look, typeof item === "string" ? data.variants[item] : item, data);
  return look;
}

/** Рисунок каждого материала отделки (paint._refresh): свой из набора, иначе базовый; у материала не из базового
 *  набора — рисунок материала, которым его объекты покрашены в модели, если он у всех один.
 *  Рисунок "none" — снят явно («Без рисунка»): такой картинки нет, и в Blender узлы не ставятся. */
export function patterns(look, data) {
  const base = data.base.patterns;
  const inherited = {};
  for (const [id, name] of Object.entries(look.assign)) {
    if (!(name in base)) (inherited[name] ??= new Set()).add(base[data.objects[id].material] ?? null);
  }
  const out = {};
  for (const [name, material] of Object.entries(look.materials)) {
    const own = inherited[name];
    const pattern = material.pattern ?? (name in base ? base[name] : own?.size === 1 ? [...own][0] : null) ?? null;
    out[name] = pattern === NONE ? null : pattern;
  }
  return out;
}

/** Комната, отделкой которой красится объект: подзона (кухня) идёт со своей комнатой. */
export const roomOf = (id, data) => data.zones[data.objects[id].room] ?? data.objects[id].room;

/** Отделка по комнатам: объект красится отделкой своей комнаты (looks: комната → отделка), остальные — fallback.
 *  На сайте комнаты независимы: общий материал (паркет) в разных комнатах может быть разным.
 *  scope в ответе — номер отделки: одноимённые материалы разных отделок — разные материалы. */
export function paintedRooms(looks, fallback, data) {
  const tables = new Map();
  const table = (look) => {
    if (!tables.has(look)) tables.set(look, { scope: tables.size, painted: painted(look, data) });
    return tables.get(look);
  };
  const out = {};
  for (const id of Object.keys(data.objects)) {
    const { scope, painted: own } = table(looks[roomOf(id, data)] ?? fallback);
    out[id] = { ...own[id], scope };
  }
  return out;
}

/** Чем покрашен каждый объект: id → { material, свойства…, pattern }. */
export function painted(look, data) {
  const pattern = patterns(look, data);
  const out = {};
  for (const [id, name] of Object.entries(look.assign)) {
    const { pattern: _own, ...props } = look.materials[name];
    out[id] = { material: name, ...props, pattern: pattern[name] };
  }
  return out;
}
