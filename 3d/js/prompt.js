// Промпт для нейросети к кадрам съёмки (shoot.js): шаблон docs/blender/render/photoreal.md и блок «Материалы» из отделки
// комнаты на сайте — по-русски и по-английски. Без three.js и DOM: tests/web/prompt.test.mjs.
// Английские названия предметов собираются из их id (living-dining-chair-6-frame → dining chair frame): подписи в модели
// только русские.
import { itemOf } from "./groups.js";
import { BRANDS, tone } from "./library.js";
import { roomOf } from "./looks.js";
import { caption as tiling } from "./tiles.js";

// Коробка комнаты — словом по типу, в этом порядке; остальное — по подписи предмета.
const BOX = {
  wall: ["стены", "walls"], ceiling: ["потолок", "ceiling"], floor: ["пол", "floor"], skirting: ["плинтус", "skirting boards"],
  reveal: ["откосы", "reveals"], sill: ["подоконник", "window sill"], threshold: ["порог", "threshold"], lintel: ["перемычка", "lintel"],
};
// Детали шкафа — именем шкафа и словом детали.
const PART = { front: ["фасады", "fronts"], plinth: ["цоколь", "plinth"], handle: ["ручки", "handles"] };
// Не в списке: швы — служебная подложка, картины и растения шаблон и так велит сохранить как есть.
const SKIP = new Set(["seams", "art", "plant"]);
const TONES = { Белый: "white", Чёрный: "black", Серый: "grey", Коричневый: "brown", Бежевый: "beige", Розовый: "pink", Красный: "red",
                Оранжевый: "orange", Жёлтый: "yellow", Зеленый: "green", Синий: "blue", Фиолетовый: "purple" };
// Рисунки проекта (pipeline/textures.py, описания функций там же): что это за материал и какого размера.
const DRAWN = {
  "tile-large": ["крупноформатная плитка 1200×600 мм, длинной стороной горизонтально", "large-format tiles 1200×600 mm, long side horizontal"],
  "tile-relief": ["узкая вертикальная рельефная плитка 75×400 мм", "narrow vertical relief tiles 75×400 mm"],
  "tile-dark": ["тёмная плитка под камень 100×200 мм, вертикально, со сдвигом через столбец", "dark stone-look tiles 100×200 mm, vertical, every other column offset"],
  "tile-octagon": ["восьмиугольная плитка 150 мм с квадратными вставками в углах, светлая затирка", "150 mm octagonal tiles with small square corner inserts, light grout"],
  "tile-concrete": ["крупная плитка под бетон 600×600 мм", "concrete-look tiles 600×600 mm"],
  "mosaic-peach": ["мозаика 50 мм, персиковые квадраты парами по диагонали", "50 mm mosaic, peach squares in diagonal pairs"],
  "tile-decor": ["узкая вертикальная плитка 75×600 мм со сдвигом рядов, вставки терракотовые и серо-синие", "narrow vertical tiles 75×600 mm in offset rows, terracotta and grey-blue inserts"],
  "tile-pink": ["вертикальная плитка ручной формовки 65×200 мм, у каждой плитки свой тон", "handmade vertical tiles 65×200 mm, every tile a slightly different shade"],
  "tile-graphite": ["тёмная глазурованная плитка 65×245 мм стопкой, затирка светлее плитки", "dark glazed tiles 65×245 mm in stack bond, grout lighter than the tiles"],
  "tile-zellige": ["плитка зеллиж ручной формовки стопкой, три ряда на высоту фартука, часть плиток со сливочной глазурью", "handmade zellige tiles in stack bond, three rows over the backsplash height, some tiles with creamy glaze"],
  terrazzo: ["терраццо: светлая основа, мелкая крошка двух размеров темнее основы", "terrazzo: light base with fine chips of two sizes, darker than the base"],
  marble: ["мрамор с серыми прожилками", "marble with grey veining"],
  oak: ["дуб, шпон «в книжку», волокна горизонтально", "oak veneer, book-matched, horizontal grain"],
  parquet: ["паркет ёлочкой, планка 500×100 мм", "herringbone parquet, 500×100 mm planks"],
  "parquet-coventry": ["кварцвинил Damy Floor «Ковентри» ёлочкой, планка 620×124 мм, серые и тёплые доски вперемешку", "Damy Floor \"Coventry\" quartz vinyl in herringbone, 620×124 mm planks, grey and warm boards mixed"],
  "door-entrance": ["рисунок полотна входной двери", "entrance door panel design"],
  "mural-bed": ["роспись на стене", "hand-painted wall mural"],
};
// Раскладка рисунка библиотеки по началу имени (pipeline/textures.py --library).
const LAYOUT = { parquet: ["ёлочкой, планка 620×124 мм", "herringbone, 620×124 mm planks"], deck: ["доской 1220×180 мм вразбежку", "planks 1220×180 mm, staggered"] };

const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const number = (value, lang) => String(Math.round(value * 100) / 100).replace(".", lang === "ru" ? "," : ".");
/** Подпись без комнаты и номеров: «Кухня — нижние шкафы, фасад 2» → «нижние шкафы, фасад». */
const plain = (label) => label.replace(/^.*? — /, "").replace(/\s\d+\b/g, "").trim();
/** Слова id без комнаты, сторон и номеров: living-dining-chair-6-frame → dining chair frame. Кухня — своим словом. */
const words = (id, room) => id.split("-").filter((part, i) => !(i === 0 && part === room) && !/^([nsew]|[a-z]{0,2}\d+)$/.test(part)).join(" ");

/** Кто носит материал: по-русски и по-английски. */
function nameOf(id, data) {
  const object = data.objects[id];
  if (BOX[object.kind]) return BOX[object.kind];
  const item = itemOf(id, data.objects), room = data.zones[object.room] ? null : object.room; // «kitchen» в имени остаётся: кухня — часть гостиной
  if (PART[object.kind] && item !== id) {
    const [ru, en] = PART[object.kind];
    return [`${plain(data.objects[item].label).split(",")[0]} — ${ru}`, `${words(item, room)} ${en}`];
  }
  return [plain(object.label), words(id, room)];
}

/** sRGB #rrggbb → CIELAB: ближайший цвет палитры — по ΔE, как видит глаз. */
function lab(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const xyz = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883];
  const [x, y, z] = xyz.map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** Подпись образца библиотеки в промпте: «Egger H1181 «Дуб Галифакс табак»», «RAL 9010 «Чисто-белый»», «NCS S 1005-Y20R». */
function named(entry, lang) {
  const brand = BRANDS[entry.source], title = entry.title && (lang === "ru" || brand) ? ` «${entry.title}»` : "";
  return `${brand ? `${brand} ` : ""}${entry.code ?? ""}${title}`.trim();
}

/** Галочки промпта в окне кадров (shoot.js): group "text" — части текста, "materials" — подробности блока «Материалы». */
export const OPTIONS = [
  { id: "template", group: "text", label: "Развёрнутое пояснение", hint: "Что это за кадр, «Строго сохрани» списком и «Улучши только» — свет, фактура, мелкие детали (шаблон photoreal.md). Без галочки — одна строка: «Сделай фотореализм… ракурс, геометрию, предметы и цвета оставь как есть, формат 16:9»" },
  { id: "geometry", group: "text", label: "Держать геометрию", hint: "Отдельный блок: стены, углы, проёмы, мебель, стыки и швы фасадов — там же, где на кадре; пропорции не менять, перспективу не исправлять, за краем не дорисовывать" },
  { id: "strict", group: "text", label: "Не добавлять предметы", hint: "Строка «Не добавляй, не убирай и не двигай предметы…». Снять — нейросеть сможет добавить декор, растения, посуду" },
  { id: "materials", group: "text", label: "Блок «Материалы»", hint: "Отделка комнаты списком: что за материал, рисунок, цвет, блеск — подробности в колонке «Материалы»" },
  { id: "known", group: "materials", label: "Только узнаваемые", hint: "Только строки, где есть что назвать: декор каталога, рисунок (ёлочка, плитка, мрамор), стекло, металл, свечение. Простые цвета пропущены: их нейросеть видит на кадре, а каждая лишняя строка — повод перерисовать" },
  { id: "catalog", group: "materials", label: "Каталог: код и название", hint: "Материал из ленты «Материалы» — его кодом и названием: Egger H1181 «Дуб Галифакс табак», AGT 3051, RAL 9010, NCS S 1005-B. Код однозначно называет материал" },
  { id: "pattern", group: "materials", label: "Рисунок и размеры", hint: "Что это за материал и какого размера: ёлочка с планкой 620×124 мм, плитка 65×245 стопкой, мрамор с прожилками, терраццо, шпон дуба" },
  { id: "tone", group: "materials", label: "Цвет словом", hint: "Бежевый, белый, серый — слова нейросеть понимает лучше кодов. Слово грубое (терракота бывает «красной»), точный цвет — в коде" },
  { id: "hex", group: "materials", label: "Код цвета #hex", hint: "Точный цвет поверхности, как в модели: держит оттенок, когда слово грубое; строки длиннее" },
  { id: "gloss", group: "materials", label: "Блеск: мат, глянец", hint: "Мат, полуглянец или глянец — по шероховатости материала. Металл, стекло и свечение пишутся всегда" },
  { id: "links", group: "materials", label: "Ссылки на источник", hint: "Страница декора Egger или AGT, строка таблицы RAL. Нейросеть, которая рисует картинку, ссылки не открывает — материал и так назван кодом; ссылки нужны чату, который ищет в сети, и тебе самому" },
  { id: "near", group: "materials", label: "Ближайшие RAL и NCS (≈)", hint: "Цвету не из каталога — ближайшие RAL и NCS. Это приближение: нейросеть может взять оттенок каталога вместо своего, точный цвет даёт #hex" },
  { id: "rough", group: "materials", label: "Шероховатость числом", hint: "0 — зеркало, 1 — мел. На картинку числа почти не влияют: хватает слов «мат» и «глянец»" },
  { id: "all", group: "materials", label: "Все предметы в строке", hint: "Без галочки — до восьми имён в строке и «и др.»: промпт короче, а цвет и так один" },
];
/** Наборы галочек (решение пользователя 2026-12-04: «короткий» и «подробный» — наборы, галочки видны всегда). Короткий —
 *  по умолчанию: «раньше просто кидал фотку и говорил „сделай фотореализм“ — было круче»; длинный текст даёт нейросети
 *  поводы перерисовать кадр, поэтому из материалов — только то, чего на кадре не видно: каталог, рисунок, стекло, металл. */
export const PRESETS = [
  { id: "short", label: "Короткий", on: ["materials", "known", "catalog", "pattern", "tone", "gloss"],
    hint: "«Сделай фотореализм», ничего не менять, формат 16:9 и только узнаваемые материалы: декор каталога, рисунок, стекло, металл. У нейросети меньше поводов перерисовать кадр — геометрия держится лучше" },
  { id: "full", label: "Подробный", on: ["template", "geometry", "strict", "materials", "catalog", "pattern", "tone", "hex", "gloss"],
    hint: "Развёрнутый шаблон, блок «Геометрия», запрет новых предметов, все материалы комнаты с #hex: когда нейросеть путает материалы и цвета. Длинный промпт она чаще перерисовывает" },
];
/** Галочки набора: { id: true | false }. */
export function preset(id) {
  const { on } = PRESETS.find((p) => p.id === id);
  return Object.fromEntries(OPTIONS.map((o) => [o.id, on.includes(o.id)]));
}
/** Какой набор совпал с галочками: id или null — свой. */
export const presetOf = (options) => PRESETS.find(({ on }) => OPTIONS.every(({ id }) => Boolean(options[id]) === on.includes(id)))?.id ?? null;
/** Галочки по умолчанию — короткий набор. */
export const defaults = () => preset("short");

/** Чем библиотека описывает отделку: образец по рисунку (декор Egger, AGT, «Декор») и образец по цвету (однотонный
 *  Egger и AGT, RAL, NCS) — library.describe, только оба сразу; цвету не из каталогов — ближайшие RAL и NCS (если нужны). */
function catalog(entry, library, near, approx) {
  const color = entry.color.toLowerCase();
  const drawn = entry.pattern ? library.find((e) => e.layouts && Object.values(e.layouts).includes(entry.pattern)) : null;
  const exact = library.find((e) => e.source !== "home" && !e.layouts && e.color.toLowerCase() === color);
  const nearest = (source) => {
    const target = lab(color);
    let best = null, least = Infinity;
    for (const e of library) {
      if (e.source !== source) continue;
      const [l, a, b] = near.get(e.color) ?? near.set(e.color, lab(e.color.toLowerCase())).get(e.color);
      const d = (l - target[0]) ** 2 + (a - target[1]) ** 2 + (b - target[2]) ** 2;
      if (d < least) [best, least] = [e, d];
    }
    return best;
  };
  return { drawn, exact, near: exact || !approx ? [] : ["ral", "ncs"].map(nearest).filter(Boolean) };
}

/** Описание отделки поверхности на языке lang по галочкам o: материал и рисунок, цвет, блеск, ссылки.
 *  → { text, known }: known — есть что назвать сверх цвета и блеска (каталог, рисунок, стекло, металл, свечение). */
function describe(entry, library, near, lang, o) {
  const ru = lang === "ru", parts = [], links = [];
  const color = entry.color.toLowerCase(), glass = entry.alpha < 1 || entry.transmission > 0, glow = entry.emission > 0;
  const found = glass || glow ? { near: [] } : catalog(entry, library, near, o.near);
  const drawn = o.pattern ? found.drawn : null, exact = o.catalog ? found.exact : null;
  const relief = drawn?.layouts.board?.startsWith("relief-");
  // материал и рисунок
  if (drawn) {
    const layout = LAYOUT[entry.pattern.split("-")[0]]?.[ru ? 0 : 1], board = drawn.layouts.board ?? "";
    if (drawn.source === "own") { // свой материал: название и описание пользователя (описание — как написано, и в английском)
      const note = drawn.note ? ` — ${drawn.note}` : "";
      parts.push(ru ? `свой материал «${drawn.title}»${note}, рисунок по фото` : `custom material "${drawn.title}"${note}, pattern from a photo`);
    } else if (drawn.source === "decor") {
      const title = o.catalog ? (ru ? ` «${drawn.title}» (${drawn.group.toLowerCase()})` : ` "${drawn.title}" (${drawn.group})`) : "";
      parts.push(ru ? `декоративная панель${title}, в цвет стены` : `decorative wall panel${title}, painted in the wall colour`);
    } else if (relief) parts.push(`${ru ? "3D-панели" : "3D wall panels"}${o.catalog ? ` AGT ${drawn.code}` : ""}: ${drawn.title}`);
    else {
      const format = drawn.size && `${drawn.size.map((mm) => number(mm / 10, lang)).join("×")} ${ru ? "см" : "cm"}`;
      const what = format ? (ru ? `плитка ${format}` : `${format} tiles`)
        : board.startsWith("wood-") ? (ru ? "декор дерева" : "wood decor") : board.startsWith("stone-") ? (ru ? "декор камня" : "stone decor") : (ru ? "декор с рисунком" : "patterned decor");
      const name = o.catalog ? `${named(drawn, lang)}${ru && drawn.source === "egger" && drawn.group ? ` (${drawn.group.toLowerCase()})` : ""} — ` : "";
      parts.push(`${name}${what}${layout ? `, ${layout}` : ""}`);
    }
    if (o.catalog && drawn.link) links.push(drawn.link);
  } else if (o.pattern && entry.pattern && DRAWN[entry.pattern]) parts.push(DRAWN[entry.pattern][ru ? 0 : 1]);
  if (o.pattern && entry.layout) parts.push(tiling(entry.layout, lang)); // раскладка плитки: размер, шов, схема
  // цвет: словом и кодом; из каталога — его подписью; у декора — «цвет декора» или «тонирован»
  const shade = o.tone && !glass && !glow ? tone(color) : null;
  const tail = [shade && (ru ? shade.toLowerCase() : TONES[shade] ?? shade), o.hex && color].filter(Boolean).join(" ");
  if (exact) {
    const extra = ["egger", "agt"].includes(exact.source) && exact.note ? ` (${exact.note})` : "";
    parts.push(`${ru ? "цвет" : "colour"} ${named(exact, lang)}${extra}${tail ? `, ${tail}` : ""}`);
    if (exact.link) links.push(exact.link);
  } else if (drawn && drawn.source !== "decor" && !relief && drawn.color.toLowerCase() === color) { // у панелей цвет свой, не декора
    if (tail) parts.push(`${ru ? "цвет декора" : "decor colour"} ${tail}`);
  } else {
    const approx = found.near.map((e) => `≈ ${named(e, lang)}`).join(", ");
    const text = [tail, approx && (tail ? `(${approx})` : approx)].filter(Boolean).join(" ");
    const tinted = drawn && drawn.source !== "decor" && !relief; // декор со своим цветом, перекрашенный; панели и так в цвет стены
    if (text) parts.push(`${tinted ? (ru ? "тонирован в " : "tinted ") : ""}${text}`);
  }
  // блеск: металл, стекло и свечение — всегда, это сам материал
  if (glass) parts.push(ru ? `стекло, прозрачность ${Math.round((1 - entry.alpha * (1 - 0.85 * entry.transmission)) * 100)} %` : `glass, ${Math.round((1 - entry.alpha * (1 - 0.85 * entry.transmission)) * 100)}% transparent`);
  else if (glow) parts.push(ru ? "светится" : "emits light");
  else {
    const gloss = o.gloss ? (entry.roughness < 0.2 ? ["глянец", "gloss"] : entry.roughness < 0.45 ? ["полуглянец", "satin"] : ["мат", "matte"])[ru ? 0 : 1] : "";
    const rough = o.rough ? `${ru ? "шероховатость" : "roughness"} ${number(entry.roughness, lang)}` : "";
    const metal = entry.metallic > 0.5 ? (ru ? "металл" : "metal") : "";
    const text = [metal, gloss && rough ? `${gloss} (${rough})` : gloss || rough].filter(Boolean).join(", ");
    if (text) parts.push(text);
  }
  if (o.links && links.length) parts.push(`${ru ? "источник" : "source"}: ${links.join(", ")}`);
  const known = Boolean(drawn || exact || glass || glow || entry.metallic > 0.5 || (o.pattern && (DRAWN[entry.pattern] || entry.layout)));
  return { text: parts.join("; "), known };
}

/** Строки блока «Материалы» комнаты: поверхности с одинаковой отделкой — одной строкой.
 *  room — комната модели (кухня — в гостиной); table — painter.table; library — образцы библиотеки (library.buildLibrary):
 *  по ним материал назван кодом, названием и ссылкой на источник; options — галочки (OPTIONS). */
export function materials({ room, table, data, library = [], options = defaults() }) {
  const o = { ...defaults(), ...options }, groups = new Map(), near = new Map(); // near — кеш CIELAB цветов палитр
  for (const [id, entry] of Object.entries(table)) {
    const object = data.objects[id];
    if (!object || SKIP.has(object.kind) || roomOf(id, data) !== room) continue;
    const described = describe(entry, library, near, "ru", o), ru = described.text, en = describe(entry, library, near, "en", o).text;
    if (!ru || (o.known && !described.known)) continue; // все подробности сняты или назвать нечего
    const key = `${ru}|${en}`;
    if (!groups.has(key)) groups.set(key, { ru, en, names: [], rank: Infinity, order: groups.size });
    const group = groups.get(key), rank = Object.keys(BOX).indexOf(object.kind) >>> 0; // не коробка — в конец (−1 >>> 0 — самое большое)
    group.names.push({ name: nameOf(id, data), rank });
    group.rank = Math.min(group.rank, rank);
  }
  // Имена — через «;»: в подписях свои запятые («остров, фасады, корпус»). Коробка — первой и в строке: «стены; фасады…».
  const cap = o.all ? Infinity : 8;
  const list = (names, lang, more) => {
    const unique = [...new Set(names.map(({ name }) => name[lang]))];
    return unique.slice(0, cap).join("; ") + (unique.length > cap ? ` ${more}` : "");
  };
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ ru, en, names }) => {
    names.sort((a, b) => a.rank - b.rank); // сортировка устойчивая: дальше — по порядку в модели
    return { ru: `${list(names, 0, "и др.")} — ${ru}`, en: `${list(names, 1, "etc.")} — ${en}` };
  });
}

const TEXT = {
  ru: {
    // без развёрнутого пояснения; «формат 16:9» — ответ 4:3 сжимал кадр
    short: (outside) => `Сделай фотореализм: из этого кадра — фотореалистичную ${outside ? "фотографию архитектурного макета" : "фотографию интерьера"}. Ракурс, геометрию, предметы и цвета оставь как есть, формат 16:9.`,
    head: (outside) => `Это кадр из веб-просмотра 3D-модели моей квартиры${outside ? ": вид сверху на макет без потолков" : ""}. Свет в нём упрощён, у мебели острые рёбра, материалы — ровная заливка. Сделай из него фотореалистичную ${outside ? "фотографию архитектурного макета" : "интерьерную фотографию"}.`,
    keep: "Строго сохрани:",
    keeps: (sun) => ["ракурс, перспективу и кадрирование;", "геометрию комнаты, размеры, форму и положение всех предметов;",
                     `цвета всех поверхностей и рисунок на картинах${sun ? ";" : "."}`, ...(sun ? ["направление солнечного света."] : [])],
    shape: "Геометрия — главное. Кадр — точная схема квартиры: результат должен совпасть с ним по всем контурам, меняется только вид поверхностей (свет, фактура).",
    shapes: ["не двигай стены, углы, проёмы, окна и двери, не меняй высоту потолка;", "сохрани пропорции, толщину и размеры всей мебели и ширину проходов;",
             "стыки стен, пола и потолка, края мебели и фасадов, швы между фасадами — ровно там же, где на кадре;",
             "не исправляй перспективу и не выпрямляй вертикали: широкоугольный объектив оставь как есть;",
             "ничего не обрезай и не дорисовывай за краями кадра;", "сохрани формат кадра 16:9 (1920×1080): не обрезай его до 4:3 или 3:2 и не растягивай;",
             "сомневаешься в детали — оставь её как на кадре."],
    still: "Не добавляй, не убирай и не двигай предметы. Никакого нового декора, растений, посуды, техники, людей и надписей.",
    better: "Улучши только:",
    betters: ["свет: естественный дневной, мягкие тени, отражённый свет, блики на глянце, отражения в стекле и зеркалах;",
              "материалы: настоящая фактура вместо ровной заливки;", "мелкие детали: скруглённые кромки мебели, швы, стыки, складки ткани;",
              "качество снимка: широкоугольный объектив, резкость по всему кадру, без шума."],
    list: (o) => `Материалы (цвет — как на кадре${[o.catalog && "код каталога — что это за материал", o.hex && "#код — точный цвет", o.near && "≈ — ближайший цвет каталога"].filter(Boolean).map((t) => `; ${t}`).join("")}):`,
  },
  en: {
    short: (outside) => `Make it photorealistic: turn this frame into a photorealistic ${outside ? "photograph of an architectural model" : "interior photograph"}. Keep the camera angle, geometry, objects and colours exactly as they are, 16:9 format.`,
    head: (outside) => `This is a frame from a web viewer of a 3D model of my apartment${outside ? ": a top-down view of the model without ceilings" : ""}. Its lighting is simplified, furniture edges are sharp and materials are flat colours. Turn it into a photorealistic ${outside ? "photograph of an architectural model" : "interior photograph"}.`,
    keep: "Strictly keep:",
    keeps: (sun) => ["the camera angle, perspective and framing;", "the room geometry, sizes, shape and position of every object;",
                     `the colours of all surfaces and the artwork in the pictures${sun ? ";" : "."}`, ...(sun ? ["the direction of the sunlight."] : [])],
    shape: "Geometry comes first. Treat the frame as an exact structural blueprint of the apartment: the result must line up with it edge for edge; only the look of the surfaces (light, texture) may change.",
    shapes: ["do not move walls, corners, openings, windows or doors, and keep the ceiling height;", "keep the proportions, thickness and size of all furniture and the width of passages;",
             "keep the joints between walls, floor and ceiling, the edges of furniture and fronts and the gaps between fronts exactly where they are in the frame;",
             "do not correct the perspective or straighten verticals: keep the wide-angle lens as it is;",
             "do not crop the frame or extend anything beyond its edges;", "keep the 16:9 frame format (1920×1080): do not crop it to 4:3 or 3:2 and do not stretch it;",
             "when unsure about a detail, leave it as it is in the frame."],
    still: "Do not add, remove or move anything. No new decor, plants, dishes, appliances, people or text.",
    better: "Improve only:",
    betters: ["light: natural daylight, soft shadows, bounced light, highlights on gloss, reflections in glass and mirrors;",
              "materials: real texture instead of flat colour;", "small details: rounded furniture edges, joints, seams, fabric folds;",
              "photo quality: wide-angle lens, sharp across the frame, no noise."],
    list: (o) => `Materials (colour as in the frame${[o.catalog && "catalogue code identifies the product", o.hex && "#code is the exact colour", o.near && "≈ is the closest catalogue colour"].filter(Boolean).map((t) => `; ${t}`).join("")}):`,
  },
};

/** Промпт на языке lang ("ru" | "en"). lines — materials(); outside — вид снаружи («Макет»): без блока «Материалы»;
 *  sun — в кадре дневной свет с солнцем; options — галочки (OPTIONS). */
export function promptText({ lang, lines = [], outside = false, sun = true, options = defaults() }) {
  const t = TEXT[lang], o = { ...defaults(), ...options }, items = (list) => list.map((line) => `- ${line}`).join("\n");
  const parts = o.template ? [t.head(outside), `${t.keep}\n${items(t.keeps(sun))}`] : [t.short(outside)];
  if (o.geometry) parts.push(`${t.shape}\n${items(t.shapes)}`);
  if (o.strict) parts.push(t.still);
  if (o.template) parts.push(`${t.better}\n${items(t.betters)}`);
  if (!outside && o.materials && lines.length) parts.push(`${t.list(o)}\n${items(lines.map((line) => sentence(line[lang])))}`);
  return `${parts.join("\n\n")}\n`;
}

/** Оба промпта комнаты: room — комната модели или null (вид снаружи); options — галочки (OPTIONS, наборы — PRESETS). */
export function prompts({ room, table, data, library = [], sun = true, options = defaults() }) {
  const o = { ...defaults(), ...options }, lines = room && o.materials ? materials({ room, table, data, library, options: o }) : [];
  return { ru: promptText({ lang: "ru", lines, outside: !room, sun, options: o }), en: promptText({ lang: "en", lines, outside: !room, sun, options: o }) };
}
