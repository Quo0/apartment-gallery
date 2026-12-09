// Библиотека материалов редактора: что можно положить на поверхность. Без three.js и DOM — tests/web/library.test.mjs.
// Источники: «Квартира» — материалы проекта (базовый набор и наборы из data/apartment.json); Egger — web/3d/egger.json
// (pipeline/egger.py) с рисунками из сканов плит (pipeline/textures.py --library); AGT — web/3d/agt.json (pipeline/agt.py:
// мебельные панели и МДФ-Лам, рисунок — из образца-квадрата, образец ставит и шероховатость); «Декор» — декоративные панели
// на стену, рисунки decor-… из data/apartment.json (pipeline/textures.py --decor); KERAMA MARAZZI — web/3d/kerama.json
// (pipeline/kerama.py: выборка плитки по цветам, рисунок — сетка из лиц плитки, образец ставит и шероховатость);
// КЕРАМОТЕКА (Italon, 41zero42, Atlas Concorde Russia) — web/3d/keramoteka.json (pipeline/keramoteka.py: фоновые плитки
// трёх брендов, рисунок — сетка из лица, как у Kerama Marazzi); 3Dplitka — web/3d/dplitka.json (pipeline/dplitka.py:
// пять коллекций Equipe / Kerlife / Creto / Vives, рисунок — как у Keramoteka); стеклоблоки —
// web/3d/glassblocks.json (pipeline/glassblock.py: рисунок — лицо одного блока, образец ставит только рисунок); RAL и NCS — web/3d/palettes.json
// (pipeline/palettes.py); «Свои» — материалы пользователя из фото (own.js, хранилище браузера). Образец → свойства для edits.recolor: образец с рисунком ставит рисунок и цвет, образец-цвет
// меняет только цвет — рисунок поверхности остаётся, поэтому ёлочка красится в любой цвет. Профиль 3D-покрытия AGT и
// панель «Декора» ставят только рисунок: цвет поверхности остаётся.
import { norm, stems } from "./edits.js";
import { DEFAULT, NONE } from "./looks.js";

export const TABS = [["all", "Все"], ["floors", "Полы"], ["walls", "Стены"], ["tiles", "Плитка"], ["furniture", "Мебель"], ["stone", "Камень"], ["art", "Картины"]]; // «Все» — первой и по умолчанию
export const SOURCES = [["home", "Квартира"], ["own", "Свои"], ["egger", "Egger"], ["agt", "AGT"], ["kerama", "Kerama Marazzi"], ["keramoteka", "Keramoteka"], ["dplitka", "3Dplitka"], ["glassblock", "Стеклоблоки"], ["decor", "Декор"], ["ral", "RAL"], ["ncs", "NCS"]];
export const LAYOUTS = [["parquet", "Ёлочка"], ["deck", "Палуба"], ["board", "Плита"]];
export const TONES = ["Белый", "Серый", "Бежевый", "Жёлтый", "Оранжевый", "Розовый", "Красный", "Фиолетовый", "Синий", "Зеленый", "Коричневый", "Чёрный"];
const PROPS = Object.keys(DEFAULT);
const ART = /^(painting|photo|print|poster|mural)-/;
const PICTURE = "Рисунок"; // группа «Квартиры»: материалы с рисунком
// Тип поверхности → вкладка. Чего здесь нет (техника, сантехника, стекло…) — открывается на «Все».
const KIND_TAB = {
  floor: "floors", threshold: "floors", skirting: "floors", rug: "floors",
  wall: "walls", ceiling: "walls", reveal: "walls", structure: "walls", panel: "walls", lintel: "walls", sill: "walls", back: "walls",
  front: "furniture", furniture: "furniture", plinth: "furniture", shelves: "furniture", handle: "furniture", leaf: "furniture",
  door: "furniture", trim: "furniture", frame: "furniture", art: "art", glassblock: "tiles", joints: "tiles",
};

/** Вкладка по рисунку: картина, пол, плитка, камень, дерево; null — рисунок о назначении не говорит. */
function patternTab(pattern) {
  if (!pattern) return null;
  if (ART.test(pattern)) return "art";
  if (/^(parquet|deck)/.test(pattern)) return "floors";
  if (/^(tile|mosaic|powder|glass)/.test(pattern)) return "tiles";    // powder — однотонный керамогранит ванной, glass — стеклоблок
  if (/^(marble|terrazzo|stone|tundra)/.test(pattern)) return "stone"; // tundra — камень ванной
  if (/^(oak|wood|door)/.test(pattern)) return "furniture";
  return null;
}

/** Вкладка, на которой лента открывается для поверхности: пол — «Полы» при любом рисунке, иначе по рисунку
 *  (плиточная стена — «Плитка», столешница с мрамором — «Камень»), иначе по типу поверхности. */
export function tabFor(kind, pattern) {
  const byPattern = patternTab(pattern);
  if (kind === "art" || byPattern === "art") return "art";
  if (KIND_TAB[kind] === "floors") return "floors";
  return byPattern ?? KIND_TAB[kind] ?? "all";
}

/** Тон цвета — одна из 12 групп, как в фильтре «Цвет» каталога Egger: по светлоте, насыщенности и оттенку. */
export function tone(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : (((max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60) + 360) % 360;
  if ((l > 0.9 && s < 0.6) || (l > 0.8 && s < 0.15)) return "Белый";
  if (l < 0.13 || (l < 0.2 && s < 0.25)) return "Чёрный";
  if (s < 0.12) return "Серый";
  if (h >= 15 && h < 50 && (l < 0.38 || (s < 0.45 && l < 0.55))) return "Коричневый";
  if (h >= 20 && h < 65 && s < 0.6 && l >= 0.55) return "Бежевый";
  if (h < 12 || h >= 345) return l > 0.72 ? "Розовый" : "Красный";
  if (h < 40) return "Оранжевый";
  if (h < 70) return "Жёлтый";
  if (h < 170) return "Зеленый";
  if (h < 255) return "Синий";
  if (h < 290) return "Фиолетовый";
  return "Розовый";
}

const round = (value) => (typeof value === "number" ? Math.round(value * 1000) / 1000 : value);

/** Поле цены образца из записи каталога: { price: { value, currency, unit?, from?, date } } или {} — цены нет. Цена — поле
 *  записи каталога (pipeline/catalog.py, offer и price); дата — своя у цены или дата каталога: цены стареют. */
export function priced(record, catalog) {
  const price = record?.price;
  if (!(price?.value > 0)) return {};
  const date = price.date ?? catalog?.date;
  return { price: { ...price, currency: price.currency ?? "RUB", ...(date ? { date } : {}) } };
}

const CURRENCY = { RUB: "₽", EUR: "€", USD: "$" };

/** Цена словами: «2 390 ₽/м²», «от 150 ₽/шт»; null — цены нет. */
export function priceText(price) {
  if (!(price?.value > 0)) return null;
  const value = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(price.value);
  return `${price.from ? "от " : ""}${value} ${CURRENCY[price.currency] ?? price.currency ?? "₽"}${price.unit ? `/${price.unit}` : ""}`;
}

/** Все образцы библиотеки. data — data/apartment.json, egger — web/3d/egger.json, palettes — web/3d/palettes.json,
 *  agt — web/3d/agt.json, kerama — web/3d/kerama.json, glass — web/3d/glassblocks.json (каталоги могут быть null), own — свои материалы (own.js). Образец: { id, source, title, code?,
 *  note?, link?, price?, color, props, pattern?, layouts?, size?, uses, group, raw? }; raw — запись каталога как есть (details); link — откуда взят цвет или декор: страница
 *  декора Egger, AGT или плитки KERAMA MARAZZI, строка таблицы RAL, таблица NCS; size — формат плитки, мм; price — цена из
 *  каталога ({ value, currency, unit?, from?, date }, priceText — словами), date — дата каталога, если у цены своей нет. */
export function buildLibrary(data, egger, palettes, agt, kerama, own = [], glass = null, keramoteka = null, dplitka = null) {
  const out = [];
  const users = {}; // материал модели → id объектов
  for (const [id, object] of Object.entries(data.objects)) (users[object.material] ??= []).push(id);
  const kinds = (ids) => [...new Set(ids.map((id) => data.objects[id].kind))];

  // «Квартира»: материалы базового набора и наборов, одинаковые — один образец.
  const seen = new Set();
  const home = (props, pattern, title, ids, raw) => {
    if (!ids.length) return;
    pattern = pattern === NONE ? null : (pattern ?? null);
    const look = Object.fromEntries(PROPS.map((key) => [key, props[key] ?? DEFAULT[key]]));
    const key = JSON.stringify([...PROPS.map((k) => round(look[k])), pattern]);
    if (seen.has(key)) return;
    seen.add(key);
    const tabs = new Set(kinds(ids).map((kind) => (pattern && ART.test(pattern)) || kind === "art" ? "art" : KIND_TAB[kind]).filter(Boolean));
    if (patternTab(pattern)) tabs.add(patternTab(pattern));
    out.push({ id: `home:${out.length}`, source: "home", title, color: look.color, pattern, raw,
               props: pattern ? { ...look, pattern } : look, uses: [...tabs], group: pattern ? PICTURE : tone(look.color) });
  };
  const label = (id) => data.objects[id].label;
  for (const [name, props] of Object.entries(data.base.materials)) home(props, data.base.patterns[name], users[name]?.[0] && label(users[name][0]), users[name] ?? [], { material: name, variant: "отделка дизайнера" });
  for (const variant of Object.values(data.variants ?? {})) {
    for (const [name, props] of Object.entries(variant.materials ?? {})) {
      const ids = [...(users[name] ?? []), ...Object.keys(variant.assign ?? {}).filter((id) => variant.assign[id] === name && data.objects[id])];
      home(props, props.pattern ?? data.base.patterns[name], variant.label || name, ids, { material: name, variant: variant.label || null });
    }
  }

  // «Свои»: фото пользователя — рисунок (тон) и цвет; блеск — если задан; вкладки — выбранные, без выбора — все, кроме картин.
  for (const r of own) {
    if (!data.patterns[r.id]) continue;
    out.push({ id: `own:${r.id}`, source: "own", title: r.title, raw: { size: r.size, note: r.note }, ...(r.note ? { note: r.note } : {}), ...(r.link ? { link: r.link } : {}), color: r.color,
               props: r.roughness == null ? { color: r.color } : { color: r.color, roughness: r.roughness }, layouts: { board: r.id },
               uses: r.tabs?.length ? [...r.tabs] : TABS.map(([id]) => id).filter((id) => id !== "art" && id !== "all"), group: "Свои" });
  }

  // Egger: однотонные — цвета; дерево и камень — образцы с рисунком из скана плиты, если он есть на сайте.
  for (const decor of egger?.decors ?? []) {
    const common = { id: `egger:${decor.code}`, source: "egger", code: decor.code, title: decor.name, color: decor.color, link: decor.url, raw: decor, ...priced(decor, egger) };
    if (decor.kind === "uni") {
      const note = [decor.ral && `RAL ${decor.ral}`, decor.ncs && `NCS ${decor.ncs}`].filter(Boolean).join(" · ");
      out.push({ ...common, note, props: { color: decor.color }, uses: ["walls", "furniture"], group: decor.tone ?? tone(decor.color) });
    } else {
      const layouts = decor.kind === "wood" ? { parquet: `parquet-${decor.id}`, deck: `deck-${decor.id}`, board: `wood-${decor.id}` } : { board: `stone-${decor.id}` };
      if (!data.patterns[layouts.board]) continue;
      out.push({ ...common, note: decor.group, props: { color: decor.color }, layouts, aliases: decor.aliases ?? [],
                 uses: decor.kind === "wood" ? ["floors", "furniture"] : ["stone", "tiles"], group: decor.group });
    }
  }

  // AGT: однотонные — цвет и шероховатость (глянец, матовый), с рисунком — ещё и рисунок из образца; группа — коллекция.
  for (const decor of agt?.decors ?? []) {
    const pattern = decor.kind === "uni" ? null : `${{ wood: "wood-", stone: "stone-" }[decor.kind] ?? ""}${decor.id}`;
    if (pattern && !data.patterns[pattern]) continue;
    out.push({ id: `agt:${decor.code}`, source: "agt", code: decor.code, title: decor.name, color: decor.color, link: decor.url, raw: decor, ...priced(decor, agt),
               note: `${decor.collection} · ${decor.finish}`, props: { color: decor.color, roughness: decor.roughness },
               ...(pattern ? { layouts: { board: pattern } } : {}), uses: decor.kind === "stone" ? [...decor.uses, "stone"] : decor.uses,
               group: decor.collection });
  }
  // Профили 3D-покрытий AGT: только рельеф ламелей, цвет поверхности остаётся — его выбирают отдельно (декор AGT, RAL, NCS).
  for (const profile of agt?.profiles ?? []) {
    const pattern = `relief-${profile.id}`;
    if (!data.patterns[pattern]) continue;
    out.push({ id: `agt:${profile.code}`, source: "agt", code: profile.code, title: profile.name, color: "#d8d4cc", link: profile.url, raw: profile, ...priced(profile, agt),
               note: "3D-покрытие · цвет остаётся", props: {}, layouts: { board: pattern }, uses: ["walls"], group: "3D-покрытия" });
  }
  // KERAMA MARAZZI: плитка — рисунок (сетка из лиц со швом), цвет и шероховатость (глянцевая, матовая); группа — цвет
  // каталога, приведённый к тонам ленты. Вкладки — «Плитка» и по назначению со страницы плитки: стена, пол.
  for (const tile of kerama?.tiles ?? []) {
    const pattern = `tile-${tile.id}`;
    if (!data.patterns[pattern]) continue;
    const format = tile.size.map((mm) => String(mm / 10).replace(".", ",")).join("×");
    out.push({ id: `kerama:${tile.code}`, source: "kerama", code: tile.code, title: tile.name, color: tile.color, link: tile.url, raw: tile, ...priced(tile, kerama),
               note: `${format} см · ${tile.surface.toLowerCase()}`, props: { color: tile.color, roughness: tile.roughness },
               layouts: { board: pattern }, size: tile.size, uses: ["tiles", ...tile.uses], group: tile.group });
  }
  // КЕРАМОТЕКА (Italon, 41zero42, Atlas Concorde Russia): как Kerama Marazzi — рисунок (сетка из лица со швом), цвет,
  // шероховатость из поверхности в названии; группы — коллекции, как у AGT (бренд — в подписи под образцом).
  for (const tile of keramoteka?.tiles ?? []) {
    const pattern = `tile-${tile.id}`;
    if (!data.patterns[pattern]) continue;
    const format = tile.size.map((mm) => String(mm / 10).replace(".", ",")).join("×");
    out.push({ id: `keramoteka:${tile.code}`, source: "keramoteka", code: tile.code, title: tile.name, color: tile.color, link: tile.url, raw: tile, ...priced(tile, keramoteka),
               note: [tile.brand, format + " см", tile.surface].filter(Boolean).join(" · "),
               props: { color: tile.color, roughness: tile.roughness },
               layouts: { board: pattern }, size: tile.size, uses: ["tiles", ...tile.uses], group: tile.series });
  }
  // 3DPLITKA: пять коллекций (Equipe Bauhome, Kerlife Hydraulic, Creto Cray, Vives Alameda / Pop Tile) — как
  // Keramoteka: рисунок (сетка из лица со швом), цвет, шероховатость («Отражение поверхности» карточки, иначе
  // оценка по материалу); группы — коллекции, фабрика — в подписи.
  for (const tile of dplitka?.tiles ?? []) {
    const pattern = `tile-${tile.id}`;
    if (!data.patterns[pattern]) continue;
    const format = tile.size.map((mm) => String(mm / 10).replace(".", ",")).join("×");
    out.push({ id: `dplitka:${tile.code}`, source: "dplitka", code: tile.code, title: tile.name, color: tile.color, link: tile.url, raw: tile, ...priced(tile, dplitka),
               note: [tile.brand, format + " см", tile.surface || tile.material.toLowerCase()].filter(Boolean).join(" · "),
               props: { color: tile.color, roughness: tile.roughness },
               layouts: { board: pattern }, size: tile.size, uses: ["tiles", ...tile.uses], group: tile.series });
  }
  // Стеклоблоки (бесцветные, mosklinker.ru; лица — кадры Seves): только рисунок — лицо одного блока, цвет стекла остаётся
  // у поверхности, бесцветный блок им тонируется. У кладки модели своя развёртка на каждый блок: лицо — ровно одна картинка.
  for (const block of glass?.blocks ?? []) {
    if (!data.patterns[block.id] || out.some((entry) => entry.id === `glassblock:${block.id}`)) continue;   // один кадр у двух товаров — один образец
    out.push({ id: `glassblock:${block.id}`, source: "glassblock", title: block.name, color: "#c9cdcb", link: block.url, raw: block, ...priced(block, glass),
               note: [block.pattern, block.frosted && "матовый", block.type !== "Стандартный" && block.type].filter(Boolean).join(" · ").toLowerCase(),
               props: {}, layouts: { board: block.id }, size: block.face, uses: ["tiles"], group: block.group });
  }
  // «Декор»: декоративные панели на стену — тоже только рисунок, панель в цвет стены. Подпись и группа — из index.json рисунков.
  // Панель встаёт по центру поверхности (pin: решение пользователя 2026-12-03): узкая часть стены держит вставки посередине.
  for (const [pattern, meta] of Object.entries(data.patterns)) {
    if (!pattern.startsWith("decor-")) continue;
    out.push({ id: `decor:${pattern}`, source: "decor", title: meta.title ?? pattern, color: "#d8d4cc", note: "панель в цвет стены", raw: { size: meta.size },
               props: { pin: "center" }, layouts: { board: pattern }, uses: ["walls"], group: meta.group });
  }

  // Палитры красок: только цвет.
  for (const [code, name, color] of palettes?.ral?.colors ?? []) {
    out.push({ id: `ral:${code}`, source: "ral", code: `RAL ${code}`, title: name, color, props: { color }, uses: ["walls", "furniture"], group: tone(color),
               link: palettes.ral.link?.replace("{code}", code) });
  }
  for (const [code, color] of palettes?.ncs?.colors ?? []) {
    out.push({ id: `ncs:${code}`, source: "ncs", code: `NCS S ${code}`, title: "", note: "приближение для экрана", color, props: { color }, uses: ["walls", "furniture"], group: tone(color),
               link: palettes.ncs.link });
  }
  return out;
}

/** Рисунок образца на вкладке: у дерева на полу — выбранная раскладка, в остальных местах — плита. */
export function patternOf(entry, tab, layout = "parquet") {
  if (!entry.layouts) return entry.pattern ?? null;
  return (tab === "floors" ? entry.layouts[layout] : null) ?? entry.layouts.board;
}

/** Что образец кладёт на поверхность: свойства для edits.recolor. Образец с рисунком ставит и место рисунка заново —
 *  привязку из своих свойств (у «Декора» — по центру) и без сдвига, даже если рисунок тот же, что уже лежит. */
export function propsOf(entry, tab, layout) {
  const pattern = patternOf(entry, tab, layout);
  return pattern ? { pin: null, shift: null, ...entry.props, pattern } : entry.props;
}

/** Образцы вкладки, источника, группы и поиска. «Все» — всё, кроме картин. Поиск — по коду, названию и группе. */
export function select(entries, { tab = "all", source = "", group = "", text = "" } = {}) {
  // Слова — по основе («виченцы» найдёт «Виченца»), коды с цифрами — целиком: «H3157» не должен найти H3152.
  const wanted = norm(text).split(" ").filter(Boolean).flatMap((word) => (/\d/.test(word) ? [word] : stems(word)));
  return entries.filter((entry) => {
    if (tab === "all" ? entry.uses.includes("art") && entry.uses.length === 1 : !entry.uses.includes(tab)) return false;
    if (source && entry.source !== source) return false;
    if (group && entry.group !== group) return false;
    if (!wanted.length) return true;
    const words = norm([entry.code, ...(entry.aliases ?? []), entry.title, entry.group, entry.note].filter(Boolean).join(" ")).split(" ");
    return wanted.every((stem) => words.some((word) => word.startsWith(stem)));
  });
}

/** Группы образцов по порядку: тона — как в фильтре Egger, остальные — по числу образцов. */
export function groups(entries) {
  const count = new Map();
  for (const { group } of entries) count.set(group, (count.get(group) ?? 0) + 1);
  const rank = (name) => (name === PICTURE ? -1 : TONES.includes(name) ? TONES.indexOf(name) : 100);
  return [...count].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).map(([name]) => name);
}

/** Источники, у которых есть образцы на вкладке. */
export function sources(entries, tab) {
  const present = new Set(select(entries, { tab }).map((entry) => entry.source));
  return SOURCES.filter(([id]) => present.has(id));
}

/** Образец, которым покрашена поверхность: декор Egger по рисунку библиотеки, иначе цвет из Egger и палитр; null — не нашёлся. */
export function describe(entries, look) {
  if (!look) return null;
  return (look.pattern && entries.find((entry) => entry.layouts && Object.values(entry.layouts).includes(look.pattern)))
    || entries.find((entry) => entry.source !== "home" && !entry.layouts && entry.color === look.color) || null;
}

const USES = { walls: "стены", floors: "полы", furniture: "мебель", tiles: "плитка", stone: "камень", art: "картины" };
const cm = (size) => `${size.map((mm) => String(mm / 10).replace(".", ",")).join("×")} см`;
const KINDS = { uni: "однотонный", wood: "дерево", stone: "камень", material: "материал" };

/** Что образец кладёт на поверхность — словами, для карточки. */
export function puts(entry) {
  const drawn = Boolean(entry.layouts || entry.pattern), colored = "color" in entry.props;
  return drawn && colored ? "рисунок и цвет" : drawn ? "только рисунок — цвет поверхности остаётся" : "цвет — рисунок поверхности остаётся";
}

/** Данные образца для карточки ленты: [[подпись, значение], …] по источнику — из записи каталога (raw), только непустое.
 *  Цена и ссылка — отдельно (priceText, link). */
export function details(entry) {
  const r = entry.raw ?? {}, rows = [];
  const add = (label, value) => value != null && value !== "" && value !== false && rows.push([label, String(value)]);
  const uses = (list) => list?.map((use) => USES[use]).filter(Boolean).join(", ");
  switch (entry.source) {
    case "kerama":
    case "keramoteka":
    case "dplitka":
      add("Бренд", r.brand ?? (entry.source === "kerama" ? "KERAMA MARAZZI" : null));
      add("Коллекция", r.series);
      add("Артикул", r.code);
      add("Формат", r.size && cm(r.size));
      add("Толщина", r.thickness && `${r.thickness} мм`);
      add("Материал", r.material);
      add("Поверхность", r.surface);
      add("Рельеф", r.relief);
      add("Рисунок", r.pattern);
      add("Вариативность", r.variability);
      add("Назначение", uses(r.uses));
      break;
    case "egger":
      add("Код", r.code);
      add("Группа", r.group);
      add("Вид", KINDS[r.kind]);
      add("RAL", r.ral);
      add("NCS", r.ncs);
      add("Структуры", r.textures?.join(", "));
      break;
    case "agt":
      add("Код", r.code);
      add("Коллекция", r.collection ?? (r.width ? "3D-покрытия" : null));
      add("Вид", KINDS[r.kind]);
      add("Поверхность", r.finish === r.surface ? r.finish : [r.surface, r.finish].filter(Boolean).join(", "));
      add("Ширина ламели", r.width && `${r.width} мм`);
      add("Размер", r.size);
      add("Толщина", r.thickness?.replace(/\s*mm$/, " мм"));
      add("Назначение", uses(r.uses));
      break;
    case "glassblock":
      add("Размер", r.size && cm(r.size));
      add("Узор", r.pattern);
      add("Матовый", r.frosted && "да");
      add("Тип", r.type);
      break;
    case "ral":
    case "ncs":
      add("Код", entry.code);
      add("Название", entry.title);
      break;
    case "decor":
      add("Размер рисунка", r.size && cm(r.size));
      break;
    case "home":
      add("Материал", r.material);
      add("Откуда", r.variant);
      break;
    case "own":
      add("Описание", r.note);
      add("Фото на поверхности", r.size && cm(r.size));
      break;
  }
  if (entry.props.roughness != null) add("Шероховатость", String(round(entry.props.roughness)).replace(".", ","));
  if ("color" in entry.props) add("Цвет", entry.color);
  add("Кладёт", puts(entry));
  return rows;
}

/** Подпись образца: «Egger H3157 Дуб Виченца», «AGT 397 Дуб Нэчурал Тач», «Kerama Marazzi 5185 Граньяно красный глянцевый»,
 *  «RAL 7016 Антрацитово-серый». */
export const caption = (entry) => [BRANDS[entry.source], entry.code, entry.title].filter(Boolean).join(" ");
export const BRANDS = { egger: "Egger", agt: "AGT", kerama: "Kerama Marazzi", keramoteka: "Keramoteka", dplitka: "3Dplitka" };
