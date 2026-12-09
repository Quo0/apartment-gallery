// Окно «Раскладка»: плитка и доска на стенах и полах — чертёж поверхностей, подрезка, варианты, смета. Счёт — tiles.js.
// Вкладки формы — «Плитка» и «Пол» (доска: ламинат, паркет, кварцвинил; поле kind раскладки): разные форматы и смета,
// движок один. Схемы — шов в шов, вразбежку, ёлочка; любая — под углом (поле angle).
// В окне — листы: стена или пол (целиком, даже если открыта секция). Стену и пол режут прямо на листе (разрезы —
// splits.js, те же, что в режиме «Разделить»): части листа — будущие секции, у каждой своя раскладка. Всё в окне —
// черновик: «Применить» режет поверхности (editor.splitWall) и кладёт раскладки свойством материала layout на каждую
// часть (правка редактора: копия mat-<id>) одной записью отмены; закрытие без «Применить» ничего не меняет.
// Лист пола — в осях пола, как лист стены в осях стены: юго-западный угол габарита — ноль, вправо — восток, вверх —
// север (splits.measureFloor). У пола линия годится, только если в каждой части остался пол (splits.hollow).
// Разрезы — в полосе под инструментами (#tlCutBar): настройки выбранного инструмента разреза и линии листа плашками с
// числом и ✕. Инструменты: «│» и «┆» — вертикальный разрез на всю высоту и только в части под курсором; «─» и «┄» —
// отметка через все части («от и до») и только в части под курсором. Отрезки одной высоты в соседних частях — одна
// линия: её тянут целиком, с Ctrl — один отрезок (splits.drag, levelOf).
// Линии пола идут и под углом, у каждой линии наклон свой (splits[пол].lean). В полосе у инструмента разреза — угол
// следующей линии: ось плана, стена пола (кнопка, наведение подсвечивает стену на чертеже) или «свой угол» числом; уже
// поставленные линии он не трогает. Готовой линии угол правят в её плашке или Ctrl+колесом над ней.
// Окно — в два шага (степпер). Шаг 1 — раскладка и линии. Шаг 2 «По плиткам»: какие части разрезать ещё и по
// сетке плитки, чтобы каждая плитка стала отдельной поверхностью (tilecut.js; записи — splits[стена].tiles): часть
// отмечают кликом на чертеже или галочкой в списке. Ничего не отмечено — поверхности режутся только по линиям.
// История правок — своя, отдельная от истории сцены (history.js): шаг — изменились линии, раскладки частей или отметки
// «по плитке»; кнопки на полосе инструментов, Ctrl+Z и Ctrl+Shift+Z. Живёт, пока окно открыто.
import * as THREE from "three";
import { recolor } from "./edits.js";
import { History } from "./history.js";
import { roomOf } from "./looks.js";
import { addCut, addHeight, addLevel, bounds, clean, covered, crossed, cutWall, degOf, drag, extent, hollow, homeOf, levelOf, marksOf, measureFloor, measureWall, meet, moveCut, moveHeight, removeCut, removeHeight, sectionIds, sectionLabel, segment, sever, shape, shared, side, snap, spanAt, spanOf, spot, stripAt, through, tiltOf, turn, wallOf } from "./splits.js";
import { WARN, cutTiles, sameGrid, snapshot } from "./tilecut.js";
import { ANCHORS, BONDS, FORMATS, PLANKS, turnOf, anchor, caption, carry, count, estimate, fit, floorRegion, jointAdvice, outline, pool, remainder, steps, tidy, variants, wallRegion, within, without, wrap } from "./tiles.js";

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (value) => (Math.round(value * 10) / 10).toLocaleString("ru-RU", { maximumFractionDigits: 1 });
const fix = (value) => Math.round(value * 10) / 10;
const cm = (tile) => tile.map((side) => String(fix(side / 10)).replace(".", ",")).join("×");
const SURFACES = new Set(["wall", "floor", "ceiling", "skirting", "fixture"]); // это не предметы: силуэтом не рисуются
const KINDS = new Set(["wall", "floor"]); // на чём раскладывают
const STORE = "apartment-3d-tiles"; // запас и штук в коробке — общие на объекты
const BOND_WORDS = { stack: "Шов в шов", brick: "Вразбежку", "brick-v": "Вразбежку ↕", herringbone: "Ёлочка" };
const KIND_WORDS = { tile: "Плитка", plank: "Пол: доска" };
const ANGLES = [0, 45, -45, 90]; // углы укладки кнопками, градусы против часовой
const ANCHOR_WORDS = { left: "целая слева", right: "целая справа", bottom: "целая снизу", top: "целая сверху", center: "плитка по центру", joint: "шов по центру" };
const JOINTS = [1.5, 2, 2.5, 3, 4]; // швы кнопками в подсказке
const JOINT_HELP = "Крупный керамогранит с ровной кромкой (ректификат) — 1,5–2 мм, на полу до 3. Обычная керамика и кабанчик — 2–3 мм. "
  + "Плитка ручной формовки — 3–5 мм: широкий шов прячет разброс размеров. Чем шире шов, тем заметнее сетка и тем больше затирки.";
const REACH = 0.1; // м: предмет ближе к стене — стоит у неё
const GAP = 300; // мм между листами на чертеже
const GRIP = 6; // точек экрана: ближе к готовому разрезу курсор его берёт
const CROWD = 1000; // плиток-поверхностей на всё окно: от стольких — предупреждение (каждая — отдельный меш сцены)
const STEP_HELP = { 2: "Клик по части стены или пола — резать её по плитке или нет. Каждая плитка отмеченной части станет отдельной поверхностью: её выделяют и красят саму по себе" };
// Слова листа: у стены место — от левого края и от пола, у пола — от западного и от южного края его габарита.
const SHEET_WORDS = {
  wall: { s: "от левого края", z: "от пола", partial: "не на всю высоту", ends: ["пол", "верх"], mark: "отметка", unmark: "Убрать отметку: части над ней и под ней сольются", whole: "вся стена",
          near: "Слишком близко к полу, потолку или соседней отметке.",
          empty: "Стена целая. Инструменты с ножницами над чертежом (│, ┆, ─ и ┄) делят её на части — у каждой своя плитка: снизу крупный формат, сверху кабанчик." },
  floor: { s: "от западного края", z: "от южного края", partial: "не на всю глубину", ends: ["южный край", "северный край"], mark: "линия ─", unmark: "Убрать линию: части по обе стороны сольются", whole: "весь пол",
           near: "Слишком близко к краю пола или к соседней линии.",
           empty: "Пол целый. Инструменты с ножницами над чертежом делят его на части: │ и ┆ — линией с севера на юг, ─ и ┄ — с запада на восток. У каждой части своя плитка или доска." },
};
const SIDES = { w: "западной", e: "восточной", s: "южной", n: "северной" }; // у какой стены взят наклон линий пола
const degrees = (deg) => `${String(Math.round(deg * 10) / 10).replace(".", ",").replace("-", "−")}°`;
const LEAN_HELP = "Как пойдёт следующая линия: по оси плана, вдоль стены комнаты или под своим углом. У каждой линии наклон свой — уже поставленные не меняются";
const LEAN_BAD = "С таким наклоном линия не встаёт: сошлась бы с соседней, или часть осталась бы без пола. Наклон прежний.";
/** Причина отказа, когда линии одного направления пересеклись бы (splits.crossed): какие именно — по их числам в плашках.
 *  Коротко: подсказка над чертежом — одна строка. «В пределах пола» — в его габарите: там линии и сравниваются. */
const CROSS = (pair) => `Линии ${pair.axis === "s" ? "│" : "─"} на ${num(pair.a)} и ${num(pair.b)} мм пересеклись бы в пределах пола — так нельзя: сдвинь линию или возьми другой угол.`;
const LINE_TILT = "Наклон этой линии, градусы: плюс — против часовой стрелки; линия поворачивается вокруг своей середины. То же — Ctrl+колесо над линией на чертеже";
const wordsOf = (sheet) => SHEET_WORDS[sheet.kind === "floor" ? "floor" : "wall"];
const BARE = "Так часть пола осталась бы без пола."; // линия пола негодна: splits.hollow
const TOOLS = { pick: "Выбор", "cut-v": "│", "cut-p": "┆", "cut-w": "─", "cut-h": "┄", rule: "Линейка" }; // у разрезов — ножницы и линия: сплошная — от и до, пунктир — только в части под курсором; слова — в подсказке
const TOOL_HELP = { pick: "Выбор: клик — выбрать часть, Shift+клик — добавить; протяжка двигает сетку; разрез можно тянуть",
  "cut-v": "Резать │ — вертикальный разрез: клик по стене делит её на левую и правую части; на полу это линия с севера на юг", "cut-p": "Резать ┆ — такой же разрез, но только в части под курсором: от отметки до отметки, остальные части остаются целыми",
  "cut-w": "Резать ─ — отметка по высоте от и до, через все части: клик делит на нижнюю и верхнюю каждую (на полу — линия с запада на восток через весь пол)",
  "cut-h": "Резать ┄ — такая же отметка, но только в части под курсором: от разреза до разреза, остальные части остаются целыми; отметок может быть несколько",
  rule: "Линейка: клик — первая точка, клик — вторая. Липнет к углам и краям стены, плитки и разрезов; от края до края меряет поперёк. Shift — без прилипания, Del — убрать последнюю" };
const LEGEND = [["whole", "целая", 1], ["cut", "резаная", 1], ["thin", "узкая полоска", 1], ["mark", "режется по плитке", 2], ["whole", "не режется", 2], ["grout", "шов"], ["plain", "без раскладки"], ["on", "выбрана", 1],
  ["cutline", "разрез"], ["above", "выше потолка"], ["item", "предмет у поверхности"], ["skip", "не класть"], ["corner", "угол стены"]]; // третье — шаг окна, на котором строка видна (нет — на обоих)
const WALL_KEYS = new Set(["above", "corner"]); // строки легенды только про стену: в окне из одних полов их нет

const icon = (name, cls = "") => `<svg class="i${cls && ` ${cls}`}" aria-hidden="true"><use href="../icons.svg#i-${name}"/></svg>`;
const TOOL_ICONS = { pick: icon("mouse-pointer-2"), "cut-v": icon("scissors"), "cut-p": icon("scissors"), "cut-w": icon("scissors", "tl-rot"), "cut-h": icon("scissors", "tl-rot"), rule: icon("ruler") };
const OWN_HELP = "Свой угол следующей линии, градусы: плюс — против часовой стрелки на чертеже, от −45 до 45. Ctrl+колесо над чертежом меняет его на лету, с Shift — по 0,1°; над готовой линией — поворачивает её";
const OWN_SPIN = "Свой угол — для следующей линии: Ctrl+колесо над чертежом меняет его на лету, с Shift — по 0,1°. Над готовой линией Ctrl+колесо поворачивает её одну";
const KIND_ICONS = { tile: "grid-3x3", plank: "rows-3" };
const OPEN = { tile: true, bond: true, money: true }; // группы, раскрытые по умолчанию: с чего начинают и ради чего открывают окно
/** Сворачиваемая группа формы: в заголовке иконка, название и краткое значение (его видно и в свёрнутом виде). */
const group = (key, glyph, title, body) => `<details class="tl-group" data-group="${key}"><summary>${icon("chevron-right", "tl-chev")}${icon(glyph, "tl-glyph")}<b data-title>${title}</b><span class="n" data-sum></span></summary><div class="tl-in">${body}</div></details>`;

const HTML = `
  <div class="tl-body">
    <div class="tl-side">
      <div class="tl-top">
        <div class="tl-title"><b>Раскладка</b><span class="sum" id="tlSum"></span>
          <button class="btn" data-tl="drop" data-on="1" title="Снять раскладку с выбранных частей: после «Применить» вернётся рисунок материала">Снять</button></div>
        <div class="tl-steps" role="tablist" aria-label="Шаги окна">
          <button role="tab" data-tl="step" data-step="1" title="Плитка, схема, начало; линии, которыми стену или пол режут на части"><i>1</i>Раскладка</button>
          <button role="tab" data-tl="step" data-step="2" title="Какие части стен и полов разрезать ещё и по плитке: каждая плитка станет отдельной поверхностью"><i>2</i>По плиткам</button>
        </div>
        <div class="tl-out" id="tlWho" data-on="1"></div>
        <div class="seg tl-kind" data-on="1" role="radiogroup" aria-label="Что раскладываем">${Object.entries(KIND_WORDS).map(([kind, word]) => `<label title="${kind === "plank" ? "Доска: ламинат, паркет, кварцвинил — прямо, под углом, ёлочкой" : "Плитка и керамогранит на стене или полу"}"><input type="radio" name="tlKind" value="${kind}">${icon(KIND_ICONS[kind])}${word}</label>`).join("")}</div>
      </div>
      <div class="tl-form" data-on="1">
        ${group("tile", "grid-3x3", `<span id="tlKindHead">Плитка</span>`, `
          <div class="lib-chips" id="tlFormats"></div>
          <div class="tl-row">
            <label title="Размер по ширине поверхности, мм"><span id="tlWWord">ширина</span><input type="number" id="tlW" min="5" max="5000" step="1"></label>
            <label title="Размер по высоте поверхности, мм"><span id="tlHWord">высота</span><input type="number" id="tlH" min="5" max="5000" step="1"></label>
            <label title="Шов, мм. ${JOINT_HELP}"><span id="tlJWord">шов</span><input type="number" id="tlJ" min="0" max="30" step="0.5"></label>
            <button class="btn" data-tl="turn" title="Повернуть плитку: поменять ширину и высоту">Повернуть</button>
          </div>
          <div class="tl-fit" id="tlFit"></div>
          <div class="tl-fit" id="tlJoint"></div>
          <div class="tl-row">
            <label class="opt"><input type="checkbox" class="check" id="tlGroutOn"><span>свой цвет шва</span></label>
            <input type="color" id="tlGrout" aria-label="Цвет шва">
          </div>`)}
        ${group("bond", "brick-wall", "Схема", `
          <div class="tl-row">
            <div class="seg" role="radiogroup" aria-label="Схема раскладки">${BONDS.map((bond) => `<label><input type="radio" name="tlBond" value="${bond}">${BOND_WORDS[bond]}</label>`).join("")}</div>
            <label title="На какую долю шага сдвинут каждый второй ряд">сдвиг<select id="tlRun"><option value="0.5">1/2</option><option value="0.3333">1/3</option><option value="0.25">1/4</option></select></label>
          </div>
          <div class="tl-row tl-fit">
            <span title="Угол укладки: сетка поворачивается вокруг начала раскладки, против часовой стрелки">угол</span><span id="tlAngles"></span>
            <label title="Свой угол, градусы: от −90 до 90">свой<input type="number" id="tlA" min="-90" max="90" step="1">°</label>
          </div>`)}
        ${group("origin", "crosshair", "Начало", `
          <div class="tl-row">
            <label>по ширине<select id="tlAx">${ANCHORS.x.map((how) => `<option value="${how}">${ANCHOR_WORDS[how]}</option>`).join("")}<option value="">своё</option></select></label>
            <label title="От начала части до угла опорной плитки, мм">→<input type="number" id="tlX" step="1"></label>
          </div>
          <div class="tl-row">
            <label>по высоте<select id="tlAy">${ANCHORS.y.map((how) => `<option value="${how}">${ANCHOR_WORDS[how]}</option>`).join("")}<option value="">своё</option></select></label>
            <label title="От начала части до угла опорной плитки, мм">↑<input type="number" id="tlY" step="1"></label>
          </div>
          <div class="tl-row"><button class="btn" data-tl="carry" title="Сетка идёт через угол: на каждой следующей выбранной стене (слева направо по чертежу) плитка продолжается с того места, где кончилась на предыдущей">Вести через угол</button></div>
          <div class="sum">Сетку можно тянуть мышью по чертежу; с Shift — без прилипания. Привязку «целая слева», «по центру» каждая выбранная часть считает по своей ширине.</div>`)}
        ${group("variants", "sparkles", "Варианты", `<div class="sum" id="tlVarNote"></div><div class="tl-vars" id="tlVars"></div>`)}
        ${group("money", "calculator", "Смета", `
          <div class="tl-row">
            <label title="Запас на бой и подбор, %">запас, %<input type="number" id="tlReserve" min="0" max="100" step="1"></label>
            <label id="tlBoxLabel" title="Плиток в коробке; 0 — не считать коробки">в коробке<input type="number" id="tlBox" min="0" max="500" step="1"></label>
            <label id="tlPackLabel" title="Площадь доски в упаковке, м²; 0 — не считать упаковки">в упаковке, м²<input type="number" id="tlPack" min="0" max="20" step="0.01"></label>
          </div>
          <div class="tl-out" id="tlMoney"></div>`)}
        ${group("items", "box", "Предметы у поверхности", `<div id="tlItems"></div>`)}
      </div>
      <div class="tl-form tl-step2" data-on="2">
        <div class="tl-out">Линии шага 1 режут стену или пол на части. Здесь часть можно разрезать ещё мельче — <b>по плитке</b>: каждая плитка (с половиной шва вокруг) станет отдельной поверхностью. Её выделяют кликом в 3D и красят саму по себе: другим цветом или образцом из «Материалов».</div>
        <label class="opt"><input type="checkbox" class="check" id="tlByTile"><span>Делить части по плитке</span></label>
        <div class="sum" id="tlTileNote"></div>
        <div id="tlTileList"></div>
        <div class="tl-out" id="tlTileSum"></div>
      </div>
    </div>
    <div class="tl-view">
      <div class="tl-bar">
        <button class="btn btn-icon btn-quiet" data-tl="undo" aria-label="Отменить" title="Отменить — Ctrl+Z" disabled>${icon("undo-2")}</button>
        <button class="btn btn-icon btn-quiet" data-tl="redo" aria-label="Вернуть" title="Вернуть — Ctrl+Shift+Z" disabled>${icon("redo-2")}</button>
        <div class="seg" data-on="1" role="radiogroup" aria-label="Инструмент чертежа">${Object.entries(TOOLS).map(([tool, word]) => `<label title="${TOOL_HELP[tool]}"><input type="radio" name="tlTool" value="${tool}">${TOOL_ICONS[tool]}${word}</label>`).join("")}</div>
        <button class="btn" data-tl="all" data-on="1" title="Выбрать все части на чертеже">Все</button>
        <button class="btn" data-tl="unrule" title="Убрать все линейки с чертежа" hidden>Стереть линейки</button>
        <button class="btn" data-tl="tileall" data-on="2" title="Отметить все части, которые можно резать по плитке">Отметить все</button>
        <button class="btn" data-tl="tilenone" data-on="2" title="Не резать по плитке ни одну часть">Снять все</button>
        <span class="sh-grow"></span>
        <button class="btn" data-tl="back" title="К раскладке и линиям — шаг 1">${icon("chevron-left")}Назад</button>
        <button class="btn btn-primary" data-tl="next" title="Шаг 2: какие части разрезать ещё и по плитке — чтобы красить отдельные плитки">Далее${icon("chevron-right")}</button>
        <button class="btn btn-primary" data-tl="apply" title="Разрезать стены и полы и положить раскладки в 3D одной командой; отмена — Ctrl+Z">Применить</button>
        <button class="btn btn-icon btn-quiet" data-tl="close" aria-label="Закрыть" title="Закрыть без изменений — Esc">${icon("x")}</button>
      </div>
      <div class="tl-cutbar" id="tlCutBar" hidden>
        <div class="tl-lean" id="tlLeanRow" hidden></div>
        <div class="tl-cuts" id="tlCutRow" hidden><span class="tl-cutnote" id="tlCutNote"></span><span class="tl-pills" id="tlCuts"></span>
          <button class="btn" data-tl="uncut" title="Убрать все линии этого листа: поверхность снова целая (до «Применить» — только на чертеже)">Убрать все</button></div>
        <div class="sum" id="tlCutWhy" hidden></div>
      </div>
      <div class="tl-paper"><svg id="tlSvg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Чертёж раскладки"></svg><div class="tl-hint" id="tlHint"></div></div>
      <div class="tl-legend" id="tlLegend">${LEGEND.map(([key, word, step]) => `<span${step ? ` data-on="${step}"` : ""}${WALL_KEYS.has(key) ? " data-wall" : ""}><i class="tl-key tl-key-${key}"></i>${word}</span>`).join("")}</div>
      <div class="tl-out" id="tlStats" data-on="1"></div>
    </div>
  </div>`;

export class Tiler {
  /** app: { data, meshes, editor, painter, mover, nav, toast, catalogTile(id) → { title, size } | null }. */
  constructor(app) {
    Object.assign(this, app);
    this.root = $("#tiles");
    this.root.innerHTML = HTML;
    this.svg = $("#tlSvg");
    this.options = { reserve: 10, perBox: 0, packArea: 0, ...JSON.parse(localStorage.getItem(STORE) ?? "{}") };
    // группы формы: раскрытые — из хранилища (нет записи — по умолчанию); пользователь свернул или раскрыл — запомнить
    for (const el of this.root.querySelectorAll(".tl-group")) el.open = (this.options.open ?? OPEN)[el.dataset.group] ?? false;
    this.root.addEventListener("toggle", (event) => { // toggle не всплывает — ловим на перехвате
      const key = event.target.dataset?.group;
      if (!key || Boolean((this.options.open ?? OPEN)[key]) === event.target.open) return;
      this.options = { ...this.options, open: { ...(this.options.open ?? OPEN), [key]: event.target.open } };
      localStorage.setItem(STORE, JSON.stringify(this.options));
    }, true);
    this.sheets = []; // листы: стены и полы
    this.drafts = new Map(); // id части → раскладка; false — снять; нет записи — не трогать
    this.active = []; // id выбранных частей, главная — последняя
    this.step = 1; // шаг окна: 1 — раскладка и линии, 2 — что резать по плитке
    this.tiled = new Set(); // id частей, отмеченных под разрез по плитке (шаг 2)
    this.byTile = false; // переключатель шага 2 «делить части по плитке»: выключен — отметки не действуют
    this.tool = "pick";
    this.list = [];
    this.rulers = []; // линейки чертежа: { a, b } — точки в мм чертежа; живут, пока окно открыто
    // История окна: в подпись состояния входит то, что считается правкой, — линии листов, раскладки частей, отметки
    // «по плитке»; выбор, заготовка и цвета частей хранятся при состоянии и возвращаются с ним, но шагом не становятся.
    this.history = new History({ label: (before, after) => this.stepLabel(before, after),
      sign: (state) => JSON.stringify([state.splits, [...state.drafts].sort(([a], [b]) => (a < b ? -1 : 1)), [...state.tiled].sort(), state.byTile]) });
    this.streak = null; // ключ серии правок: цифры в одном поле, щелчки колеса над одной линией — один шаг истории
    this.lit = { hover: null, focus: null }; // линия листа главной части, чья плашка под курсором или в фокусе: «v:0», «h:1:0»
    this.root.addEventListener("click", (event) => this.click(event));
    this.root.addEventListener("input", (event) => this.input(event));
    this.root.addEventListener("change", (event) => this.input(event));
    this.root.addEventListener("pointerover", (event) => { // кнопка наклона под курсором — её стены на чертеже; плашка линии — сама линия
      if (!this.open) return;
      this.leanHint(event.target.closest?.("[data-tlean]"));
      this.lineHint("hover", event.target.closest?.("[data-line]"));
    });
    this.root.addEventListener("pointerleave", () => this.open && this.lineHint("hover", null));
    this.root.addEventListener("focusin", (event) => this.open && this.lineHint("focus", event.target.closest?.("[data-line]"))); // в плашке печатают — её линия остаётся подсвеченной
    this.root.addEventListener("focusout", () => this.open && this.lineHint("focus", null));
    this.svg.addEventListener("pointerdown", (event) => this.press(event));
    this.svg.addEventListener("pointermove", (event) => this.hover(event));
    this.svg.addEventListener("pointerleave", () => this.hover(null));
    this.svg.addEventListener("wheel", (event) => this.zoom(event), { passive: false });
    // Ctrl+колесо над чертежом и полосой разрезов — свой угол линий (spin); на перехвате: масштаб чертежа его не видит
    this.root.querySelector(".tl-view").addEventListener("wheel", (event) => event.ctrlKey && this.spin(event) && event.stopPropagation(), { capture: true, passive: false });
    this.svg.addEventListener("dblclick", () => ((this.box = null), this.draw()));
    // Esc: из поля ввода — выйти, из разреза — к выбору, иначе закрыть окно. Перехват: редактор смотрит modal и выделение не снимает.
    window.addEventListener("keydown", (event) => {
      const typing = event.target.closest?.("#tiles input:not([type=radio]), #tiles select");
      // Ctrl+Z, Ctrl+Shift+Z (Ctrl+Y) — история окна, и из поля ввода тоже: число в поле — такая же правка окна. По
      // event.code: в русской раскладке это Я и Н.
      if (this.open && (event.ctrlKey || event.metaKey) && !event.altKey && (event.code === "KeyZ" || event.code === "KeyY")) {
        event.preventDefault();
        event.stopPropagation();
        if (this.pull || this.held) return; // линию или сетку тянут — сначала отпустить
        return event.code === "KeyY" || event.shiftKey ? this.redo() : this.undo();
      }
      if (this.open && this.tool === "rule" && !typing && (event.code === "Delete" || event.code === "Backspace") && this.rulers.length) { // последняя линейка
        event.preventDefault();
        this.rulers.pop();
        return this.draw();
      }
      if (!this.open || event.code !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (typing) event.target.blur();
      else if (this.tool === "rule" && this.rule) (this.rule = null, this.showAim()); // начатая линейка — не ставить
      else if (this.tool !== "pick") this.setTool("pick");
      else if (this.step === 2) this.setStep(1);
      else this.show(null);
    }, true);
    new ResizeObserver(() => this.open && this.draw()).observe(this.svg);
  }

  get open() {
    return !this.root.hidden;
  }

  /** Все части всех листов. */
  get parts() {
    return this.sheets.flatMap((sheet) => sheet.parts);
  }

  /** Выбранные части по порядку чертежа. */
  get actives() {
    return this.parts.filter((part) => this.active.includes(part.id));
  }

  /** Главная часть — последняя выбранная: её показывает форма. */
  get main() {
    return this.parts.find((part) => part.id === this.active.at(-1)) ?? null;
  }

  // Главная часть коротко — для консоли и scripts/check-site.mjs.
  get id() { return this.main?.id ?? null; }
  get layout() { return (this.main && this.drafts.get(this.main.id)) || null; }
  get region() { return this.main?.region ?? null; }
  get stats() { return this.main?.stats ?? null; }
  get items() { return this.main?.items ?? []; }

  /** Поверхности части в сцене: она сама или плитки, на которые её разрезали (data.tiles). */
  leavesOf(id) {
    return this.data.tiles[id] ?? [id];
  }

  /** Вид части в сцене — строка раскраски: у разрезанной по плитке — самый частый материал её плиток. */
  rowOf(id) {
    const table = this.painter.table, leaves = this.leavesOf(id).filter((leaf) => table[leaf]), votes = new Map();
    for (const leaf of leaves) votes.set(table[leaf].material, (votes.get(table[leaf].material) ?? 0) + 1);
    const usual = [...votes].reduce((best, vote) => (vote[1] > best[1] ? vote : best), [null, 0])[0];
    return table[leaves.find((leaf) => table[leaf].material === usual)] ?? null;
  }

  /** Можно ли открыть окно: всё названное — стены и полы с мешем. */
  can(ids) {
    const list = [].concat(ids ?? []);
    return list.length > 0 && list.every((id) => KINDS.has(this.data.objects[id]?.kind) && this.meshes.has(id));
  }

  /** Комната: потолок от чистового пола (мм), габариты предметов по корням связок, центр пола. */
  around(room) {
    if (!this.rooms.has(room)) {
      const boxes = new Map(), floor = new THREE.Box3();
      let ceiling = Infinity;
      for (const [other, item] of this.meshes) {
        const what = this.data.objects[other];
        if (!what || roomOf(other, this.data) !== room || !(item.layers.mask & 1)) continue; // скрытое и удалённое — не в счёт
        if (what.kind === "ceiling") ceiling = Math.min(ceiling, new THREE.Box3().setFromObject(item).min.y * 1000);
        if (what.kind === "floor") floor.union(new THREE.Box3().setFromObject(item));
        if (SURFACES.has(what.kind) || what.lock === "shell" || what.lock === "bearing") continue;
        const root = this.mover?.unit(other)[0] ?? other, box = new THREE.Box3().setFromObject(item);
        if (!box.isEmpty()) boxes.set(root, (boxes.get(root) ?? new THREE.Box3()).union(box));
      }
      this.rooms.set(room, { ceiling, boxes, centre: floor.isEmpty() ? null : floor.getCenter(new THREE.Vector3()) });
    }
    return this.rooms.get(room);
  }

  /** Лист поверхности id (стена модели — целиком, со всеми секциями): область, предметы у неё, черновик разреза. null — пути у стены нет. */
  sheetOf(id) {
    // Поверхности стены в сцене — секции и плитки секций, разрезанных по плитке (data.leaves): у всех одно начало меша.
    const ids = this.data.leaves[id] ?? [id], mesh = this.meshes.get(ids[0]), object = this.editor.source.objects[id] ?? this.data.objects[id];
    const room = roomOf(ids[0], this.data), { ceiling, boxes } = this.around(room), at = mesh.getWorldPosition(new THREE.Vector3());
    const label = (root) => this.data.objects[root]?.label ?? root, items = [], box = new THREE.Box3();
    for (const leaf of ids) box.union(new THREE.Box3().setFromObject(this.meshes.get(leaf)));
    const sheet = { id, kind: object.kind, label: object.label, room, parts: [], split: null, marks: [], mid: box.getCenter(new THREE.Vector3()) };
    const arrays = () => ({ position: mesh.geometry.attributes.position.array, normal: mesh.geometry.attributes.normal?.array, index: mesh.geometry.index?.array ?? null });
    // Поверхность модели без отделённых фрагментов — по геометрии из glb (как режет сцена): у разрезанной первый меш —
    // лишь одна её часть; иначе — по мешу как есть, без разрезов.
    const whole = id in this.editor.source.objects && !this.editor.splits[id]?.pieces, path = whole ? this.editor.measure(id) : null, geometry = path?.geometry ?? arrays();
    // Черновик разреза — только линии; записи разреза по плитке (tiles) — отметками частей (this.tiled), с ними лист и откроется.
    const { tiles: marks = [], ...lines } = (path && this.editor.splits[id]) || {}, split = Object.keys(lines).length ? lines : null;
    if (object.kind === "floor") { // лист пола — в его осях: юго-западный угол габарита — ноль (как режет сцена)
      const floor = path ?? measureFloor(geometry);
      if (!floor) return null;
      const [x0, y0] = floor.facets[0].min, region = floorRegion(geometry, [-x0 * 1000, -y0 * 1000, 0]);
      for (const [root, box] of boxes) if (box.min.y < at.y + 0.05) items.push({ id: root, label: label(root), rect: [(box.min.x - at.x - x0) * 1000, (-(box.max.z - at.z) - y0) * 1000, (box.max.x - at.x - x0) * 1000, (-(box.min.z - at.z) - y0) * 1000] });
      return Object.assign(sheet, { fixed: path ? "" : "Этот пол не режется.", wall: floor, angle: [0, 0], own: [false, false], geometry, top: floor.top, region, above: null, size: [floor.length, floor.top], shift: [0, 0], height: floor.top, split, marks,
                                    items: items.filter((item) => overlaps(item.rect, region.bounds)) }); // angle — угол следующей линии: «│» и «─»
    }
    const wall = path ?? (geometry.normal && measureWall(geometry, at.y));
    if (!wall) return null;
    const top = Math.min(wall.top, ceiling), region = wallRegion(geometry, wall, top);
    if (!region.tris.length) return null;
    const above = wall.top > top + 1 ? within(wallRegion(geometry, wall), [-Infinity, top, Infinity, Infinity]) : null;
    for (const [root, box] of boxes) for (const facet of wall.facets) {
      const corners = [[box.min.x, box.min.z], [box.min.x, box.max.z], [box.max.x, box.min.z], [box.max.x, box.max.z]].map(([x, z]) => [x - at.x, z - at.z]);
      const ts = corners.map(([x, z]) => (x - facet.a[0]) * facet.dir[0] + (z - facet.a[1]) * facet.dir[1]), ds = corners.map(([x, z]) => x * facet.n[0] + z * facet.n[1] - facet.d);
      const t0 = Math.max(0, Math.min(...ts)), t1 = Math.min(facet.len / 1000, Math.max(...ts));
      if (Math.min(...ds) > REACH || Math.max(...ds) < -0.05 || t1 - t0 < 0.01) continue; // далеко от грани, за ней или мимо
      const rect = [facet.s0 + t0 * 1000, Math.max(box.min.y * 1000, region.bounds[1]), facet.s0 + t1 * 1000, Math.min(box.max.y * 1000, region.bounds[3])];
      if (rect[3] - rect[1] > 10) items.push({ id: root, label: label(root), rect });
    }
    const fixed = path ? "" : this.editor.splits[id]?.pieces || !(id in this.editor.source.objects) ? "От этой стены отделены фрагменты — она не режется." : "Эта стена не режется.";
    return Object.assign(sheet, { fixed, wall, geometry, top, region, above, size: [wall.length, top], shift: [0, 0], height: wall.top, split, marks, items });
  }

  /** Размеры листа для геометрии линий: наклонная линия пола поворачивается вокруг середины его габарита. */
  sizeOf(sheet) {
    return { length: sheet.wall.length, top: sheet.wall.top };
  }

  /** Угол следующей линии пола: направление k (0 — «│», 1 — «─») — deg градусов (0 — по оси плана). Готовые линии он
   *  не трогает: у каждой наклон свой. */
  tilt(sheet, k, deg) {
    sheet.angle[k] = degOf(deg);
    this.cuts();
  }

  /** Курсор на кнопке наклона (el; null — ушёл с неё): стены этого наклона подсвечены на листе главной части. */
  leanHint(el) {
    const layer = $("#tlLean"), sheet = this.main?.sheet;
    if (!layer) return;
    if (!el || !sheet?.wall.flat) return void layer.replaceChildren();
    const [k, deg] = el.dataset.tlean.split(":").map(Number), wall = sheet.wall.leans[k ? "z" : "s"].find((item) => item.deg === deg);
    layer.innerHTML = (wall?.edges ?? []).map(([x0, z0, x1, z1]) => {
      const a = spot(sheet.wall, x0, z0), b = spot(sheet.wall, x1, z1);
      return `<line class="tl-leanwall" x1="${a[0] + sheet.dx}" y1="${a[1] + sheet.dy}" x2="${b[0] + sheet.dx}" y2="${b[1] + sheet.dy}"/>`;
    }).join("");
  }

  /** Части листа — заново по его разрезу. Часть — будущая секция: id и область те же, что получит сцена (splits.cutWall).
   *  Черновики раскладок и выбор переходят новым частям: та же секция — своё, иначе от части, в которую попала середина;
   *  сетка при этом остаётся на месте (начало пересчитано под новый левый край). У части: has(точка) — точка в ней,
   *  mid — точка внутри (у пола с наклонными линиями часть — четырёхугольник между линиями). */
  recut(sheet) {
    const old = sheet.parts, table = this.painter.table, cut = !sheet.fixed && sheet.split, [b0, b1, b2, b3] = sheet.region.bounds;
    let parts;
    if (!cut) parts = [{ id: sheet.id, key: "", cell: null, region: sheet.region, label: sheet.label, mid: [(b0 + b2) / 2, (b1 + b3) / 2], has: ([s, z]) => s >= b0 && s <= b2 && z >= b1 && z <= b3 }];
    else {
      const flat = sheet.kind === "floor", ids = sectionIds(sheet.id, sheet.split, this.editor.source.objects), size = this.sizeOf(sheet), form = shape(sheet.split, size), bent = flat && Boolean(sheet.split.lean);
      const sections = flat ? null : new Map(cutWall(sheet.geometry, sheet.wall, sheet.split).map((section) => [section.key, section]));
      parts = form.cells.map((cell) => {
        const part = { id: ids[cell.key], key: cell.key, cell, region: null, label: sectionLabel(sheet.label, cell.key, flat), mid: form.mid(cell), has: (at) => form.has(cell, at) };
        let region;
        if (bent) { // пол с наклонными линиями: область режется самими линиями
          const sides = bounds(sheet.split, size, cell), tris = [];
          for (const tri of sheet.region.tris) {
            let poly = tri;
            for (const { far, sign } of sides) if (poly.length >= 3) poly = sever(poly, far, sign);
            if (poly.length >= 3) tris.push(poly);
          }
          region = within({ ...sheet.region, tris }, [-Infinity, -Infinity, Infinity, Infinity]);
        } else region = within(sheet.region, [cell.s0, cell.z0, cell.s1, cell.z1]);
        if (!region.bounds) return part; // секция целиком в проёме или выше потолка
        if (flat) { // начало части пола — юго-западный угол её габарита: от него сцена положит раскладку (placement.layoutOrigin)
          part.region = { ...region, base: [region.bounds[0], region.bounds[1]] };
          return part;
        }
        // Начало секции — левый край её главной грани: считается по её геометрии, как это сделает сцена.
        const section = sections.get(cell.key), own = section?.position.length ? measureWall(section, sheet.wall.lift) : null, self = own && wallRegion(section, own, sheet.top);
        part.region = { ...region, base: [self?.tris.length ? fix(self.base[0] + region.bounds[0] - self.bounds[0]) : region.bounds[0], 0] };
        return part;
      });
    }
    const keys = (list) => list.map((part) => part.id).join(), same = keys(old) === keys(parts), drafts = new Map(), active = [], tiled = [];
    for (const part of parts) {
      part.sheet = sheet;
      part.rect = part.cell ? [part.cell.s0, part.cell.z0, part.cell.s1, Math.min(part.cell.z1, sheet.top)] : sheet.region.bounds; // пределы числами: у наклонных линий — их места
      part.items = part.region ? sheet.items.filter((item) => overlaps(item.rect, part.region.bounds)) : [];
      const from = same ? old.find((was) => was.id === part.id) : old.find((was) => was.region && was.has(part.mid));
      part.color = from?.color ?? this.rowOf(part.id)?.color ?? table[(this.data.leaves[sheet.id] ?? [sheet.id])[0]]?.color ?? "#cccccc";
      if (!from?.region || !part.region) continue;
      if (this.tiled.has(from.id)) tiled.push(part.id);
      const draft = this.drafts.get(from.id);
      if (draft) drafts.set(part.id, wrap({ ...draft, origin: [0, 1].map((k) => fix(from.region.base[k] + draft.origin[k] - part.region.base[k])) }));
      else if (draft === false) drafts.set(part.id, false);
      if (this.active.includes(from.id)) active.push(part.id);
    }
    const main = this.active.at(-1), gone = new Set(old.map((part) => part.id));
    for (const id of gone) (this.drafts.delete(id), this.tiled.delete(id));
    for (const [id, draft] of drafts) this.drafts.set(id, draft);
    for (const id of tiled) this.tiled.add(id);
    // выбор: части других листов остаются, части этого — их наследники; главная остаётся главной, если она с этого листа
    const rest = this.active.filter((id) => !gone.has(id));
    this.active = gone.has(main) ? [...rest, ...active] : [...active, ...rest];
    sheet.parts = parts;
  }

  /** Листы по порядку обхода: комнаты как выбраны, в комнате стены по часовой стрелке (слева направо, если стоять внутри), полы — в конце. */
  order(sheets) {
    const rooms = [...new Set(sheets.map((sheet) => sheet.room))];
    const angle = (sheet) => {
      const walls = sheets.filter((other) => other.room === sheet.room && other.kind === "wall");
      const centre = this.around(sheet.room).centre ?? walls.reduce((sum, other) => sum.add(other.mid), new THREE.Vector3()).divideScalar(walls.length || 1);
      return Math.atan2(sheet.mid.x - centre.x, -(sheet.mid.z - centre.z));
    };
    const rank = (sheet) => [rooms.indexOf(sheet.room), sheet.kind === "floor" ? 1 : 0, sheet.kind === "floor" ? 0 : angle(sheet)];
    return sheets.map((sheet) => ({ sheet, rank: rank(sheet) })).sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2]).map((item) => item.sheet);
  }

  /** Места листов на чертеже: в ряд слева направо, низ — на одной линии. */
  arrange() {
    let x = 0;
    for (const sheet of this.sheets) {
      Object.assign(sheet, { x0: x, dx: x + sheet.shift[0], dy: sheet.shift[1] });
      x += sheet.size[0] + GAP;
    }
    this.extent = [x - GAP, Math.max(...this.sheets.map((sheet) => sheet.height))];
  }

  /** Открыть окно на поверхностях ids (id или список; секция открывает свою стену целиком); null — закрыть без изменений. */
  show(ids) {
    this.editor.dropTrial(); // примерка образца из ленты — не отделка: окно считает по правкам
    const list = ids == null ? [] : [].concat(ids).filter((id) => this.can(id)), sheets = [];
    this.rooms = new Map();
    for (const id of list) {
      const wall = wallOf(id, this.data.parts) ?? id;
      if (sheets.some((sheet) => sheet.id === wall)) continue;
      const sheet = this.sheetOf(wall);
      if (sheet) sheets.push(sheet);
    }
    if (ids != null && !sheets.length) this.toast?.("Раскладка — для стены или пола; у этой стены пути нет");
    this.root.hidden = !sheets.length;
    if (this.nav) this.nav.frozen = sheets.length > 0; // клавиши ходьбы под окном молчат
    clearTimeout(this.timer);
    this.sheets = [];
    this.drafts = new Map();
    this.active = [];
    this.tiled = new Set();
    Object.assign(this, { step: 1, byTile: false, streak: null, held: false, lit: { hover: null, focus: null } });
    clearTimeout(this.lull);
    this.history.reset(null); // исходное состояние — то, с которым окно откроется (первый refresh)
    this.histUi();
    if (!sheets.length) return;
    this.sheets = this.order(sheets);
    for (const sheet of this.sheets) this.recut(sheet);
    Object.assign(this, { box: null, list: [], aim: null, rulers: [], rule: null, probe: null });
    this.arrange();
    for (const part of this.parts) {
      const row = part.region && this.rowOf(part.id), layout = row?.layout && tidy(row.layout);
      if (layout) this.drafts.set(part.id, (({ face: _face, ...plain }) => plain)(layout)); // рисунок в ячейке (face) — у плитки, не у части
    }
    // Части, уже разрезанные по плитке, — отмечены: запись лежит в части, в которую попала её точка.
    for (const sheet of this.sheets) for (const item of sheet.marks) {
      const part = sheet.parts.find((other) => other.region && (!other.cell || other.has(item.at)));
      if (part) this.tiled.add(part.id);
    }
    this.byTile = this.tiled.size > 0;
    // Выбраны названные поверхности (плитка называет свою часть); стена названа целиком, а она разрезана, — все её части. Главная — последняя названная.
    list.splice(0, list.length, ...list.map((id) => homeOf(id) ?? id));
    const named = (part) => list.includes(part.id) || list.includes(part.sheet.id), last = list.at(-1);
    const picked = this.parts.filter((part) => part.region && named(part));
    this.active = (picked.length ? picked : this.parts.filter((part) => part.region).slice(0, 1)).map((part) => part.id);
    const main = picked.find((part) => part.id === last) ?? picked.find((part) => part.sheet.id === last);
    if (main) this.active = [...this.active.filter((id) => id !== main.id), main.id];
    const own = this.catalogTile?.(this.leavesOf(this.main.id)[0]), wall = this.main.sheet.kind === "wall", drawn = this.rowOf(this.main.id)?.pattern ?? "";
    this.formats = [...(own ? [{ id: "own", title: own.title, tile: own.size, bond: "stack" }] : []), ...FORMATS];
    // пол с рисунком паркета или палубы открывается на вкладке «Пол»: ёлочка либо доска вразбежку
    const plank = !wall && /^(parquet|deck)/.test(drawn) ? PLANKS.find((format) => (format.bond === "herringbone") === drawn.startsWith("parquet")) : null;
    this.template = this.layout ?? (plank ? tidy({ ...plank, kind: "plank", joint: 1 }) : tidy({ tile: own?.size ?? (wall ? [600, 1200] : [600, 600]), joint: 2, bond: "stack" }));
    this.lay(); // окно открывается с раскладкой на выбранном: лучшая привязка той же плиткой
    this.setTool("pick");
    this.refresh(true);
  }

  /** Область части для счёта: без предметов, за которыми плитку не кладут. */
  area(part = this.main, layout = this.drafts.get(part.id)) {
    const skipped = part.items.filter((item) => layout?.skip?.includes(item.id)).map((item) => item.rect);
    return skipped.length ? without(part.region, skipped) : part.region;
  }

  /** Заготовка раскладки для части без неё: плитка, шов и схема последней правленой. */
  blank() {
    const { tile, joint, bond, run, grout, kind, angle } = this.template;
    return tidy({ tile, joint, bond, run, grout, kind, angle });
  }

  /** Лучшая привязка раскладки на части; how — { x?, y? }: привязки, взятые у главной (ряды на одной высоте). */
  bestFor(part, layout, how = {}) {
    const best = variants(layout, this.area(part, layout), { turn: false })[0];
    const origin = [how.x ? anchor(best.layout, part.region, 0, how.x) : best.layout.origin[0], how.y ? anchor(best.layout, part.region, 1, how.y) : best.layout.origin[1]];
    return { ...best, layout: wrap({ ...best.layout, origin }) };
  }

  /** Положить заготовку на выбранные части без раскладки: главная — первой, остальные стены берут её начало по высоте
   *  (плитка та же — ряды на одной высоте), по ширине каждая привязывается сама. */
  lay() {
    const main = this.main;
    if (main && !this.drafts.get(main.id)) this.drafts.set(main.id, this.bestFor(main, this.blank()).layout);
    const lead = main && this.drafts.get(main.id);
    for (const part of this.actives) {
      if (this.drafts.get(part.id)) continue;
      const found = this.bestFor(part, this.blank()).layout, level = lead && main.sheet.kind === "wall" && part.sheet.kind === "wall" && found.tile[1] === lead.tile[1] && found.joint === lead.joint;
      this.drafts.set(part.id, level ? wrap({ ...found, origin: [found.origin[0], lead.origin[1]] }) : found);
    }
  }

  /** Сменить раскладку выбранных частей: patch — поля; пересчитать и перерисовать. again — пересчитать варианты (плитка, шов, схема). */
  set(patch, again = true) {
    for (const part of this.actives) {
      const next = tidy({ ...(this.drafts.get(part.id) || this.bestFor(part, this.blank()).layout), ...patch });
      if (next) this.drafts.set(part.id, wrap(next));
    }
    this.keep();
    this.refresh(again);
  }

  /** Другая плитка или схема: начало — лучшая привязка для неё. Главная выбирает привязку по высоте, остальные стены берут ту же — ряды совпадают. */
  best(patch) {
    const main = this.main, lead = main && tidy({ ...(this.drafts.get(main.id) || this.blank()), ...patch });
    if (!lead) return;
    const found = this.bestFor(main, lead);
    this.drafts.set(main.id, found.layout);
    for (const part of this.actives) {
      if (part === main) continue;
      const next = tidy({ ...(this.drafts.get(part.id) || this.blank()), ...patch });
      if (next) this.drafts.set(part.id, this.bestFor(part, next, part.sheet.kind === "wall" && main.sheet.kind === "wall" ? { y: found.y } : {}).layout);
    }
    this.keep();
    this.refresh(true);
  }

  /** Запомнить раскладку главной как заготовку для следующих частей. */
  keep() {
    if (this.layout) this.template = this.layout;
  }

  /** Выбрать часть id; add — добавить к выбранным или убрать из них. */
  pick(id, add = false) {
    if (!add) this.active = [id];
    else if (this.active.includes(id)) this.active = this.active.length > 1 ? this.active.filter((other) => other !== id) : this.active;
    else this.active = [...this.active, id];
    this.keep();
    this.refresh(true);
  }

  /** Части, которые можно резать по плитке: части стен и полов, что режутся линиями, с раскладкой в черновике. С частью — годна ли она. */
  cuttable(part) {
    const able = (other) => Boolean(other.region && !other.sheet.fixed && this.drafts.get(other.id));
    return part ? able(part) : this.parts.filter(able);
  }

  /** Точка внутри части (мм вдоль пути, мм от пола) — середина её ячейки: по ней запись разреза по плитке находит свою секцию. */
  middle(part) {
    return part.mid.map(fix);
  }

  /** Сколько плиток даст разрез части по плитке — тем же резчиком, что режет сцена (до верха стены, а не до потолка):
   *  { count, refused — причина отказа или null }. Помнится, пока те же пределы части и та же раскладка. */
  tally(part) {
    const layout = this.drafts.get(part.id), key = JSON.stringify([part.rect, part.sheet.split?.lean ?? 0, layout && snapshot(layout, [0, 0])]);
    if (part.tally?.key !== key) {
      const found = cutTiles(part.sheet.geometry, part.sheet.wall, { ...part.sheet.split, tiles: [snapshot(layout, this.middle(part))] })[part.key];
      part.tally = { key, count: found?.tiles?.length ?? found?.count ?? 0, refused: found?.refused ?? null };
    }
    return part.tally;
  }

  /** Отметить часть под разрез по плитке (on — да или нет; не задано — наоборот). Отметка включает и переключатель шага. */
  mark(id, on = !(this.byTile && this.tiled.has(id))) {
    const part = this.parts.find((other) => other.id === id);
    if (!part || !this.cuttable(part)) return this.say("У этой части нет раскладки — по плитке её не разрезать.");
    if (on && this.tally(part).refused) return (this.say(`${part.label}: ${this.tally(part).refused}`), this.stepUi());
    if (on) (this.tiled.add(id), (this.byTile = true));
    else this.tiled.delete(id);
    this.refresh(false);
    this.say(`${part.label}: ${on ? `режется по плитке · ${plates(this.tally(part).count)}` : "по плитке не режется"} · клик — ${on ? "не резать" : "резать"}`);
  }

  /** Перейти на шаг окна: 1 — раскладка и линии, 2 — что резать по плитке (есть ли что — cuttable). */
  setStep(step) {
    if (step === 2 && !this.cuttable().length) return this.say("Резать по плитке нечего: положи раскладку на часть стены или пола.");
    this.step = step;
    this.setTool("pick");
    this.say(STEP_HELP[step] ?? TOOL_HELP.pick);
    this.refresh(false);
  }

  /** Шаг окна на экране: что видно на каком шаге, кнопки «Далее», «Назад», «Применить» и список частей шага 2. */
  stepUi() {
    const able = this.cuttable(), second = this.step === 2;
    for (const el of this.root.querySelectorAll("[data-on]")) el.hidden = Number(el.dataset.on) !== this.step;
    for (const el of this.root.querySelectorAll("[data-wall]")) el.hidden = !this.sheets.some((sheet) => sheet.kind === "wall");
    for (const tab of this.root.querySelectorAll("[data-tl=step]")) {
      const on = Number(tab.dataset.step) === this.step;
      tab.classList.toggle("on", on);
      tab.setAttribute("aria-selected", String(on));
      if (tab.dataset.step === "2") tab.disabled = !able.length;
    }
    $("[data-tl=next]").hidden = second || !able.length; // резать по плитке нечего — второй шаг не нужен
    $("[data-tl=apply]").hidden = !second && able.length > 0;
    $("[data-tl=back]").hidden = !second;
    if (!second) return;
    const marked = able.filter((part) => this.byTile && this.tiled.has(part.id) && !this.tally(part).refused);
    $("#tlByTile").checked = this.byTile;
    $("#tlTileNote").textContent = this.byTile ? "Отметь части кликом на чертеже или галочкой здесь." : "Выключено: стены и полы режутся только по линиям. Клик по части на чертеже включит.";
    // строка на часть: название стены — заголовком над её частями, у части — «низ», «часть 2, верх» или «вся стена»
    $("#tlTileList").innerHTML = this.sheets.map((sheet) => {
      const rows = able.filter((part) => part.sheet === sheet).map((part) => {
        const tally = this.tally(part), on = this.byTile && this.tiled.has(part.id) && !tally.refused;
        return `<label class="opt tl-tile${tally.refused ? " tl-refused" : ""}" title="${esc(tally.refused ?? "Резать эту часть по плитке")}"><input type="checkbox" class="check" data-tile="${esc(part.id)}"${on ? " checked" : ""}${tally.refused ? " disabled" : ""}>`
          + `<span>${esc(part.label === sheet.label ? wordsOf(sheet).whole : part.label.slice(sheet.label.length + 2))}</span>`
          + `<small class="${tally.refused ? "tl-bad" : tally.count > WARN ? "tl-warn" : ""}">${tally.refused ? esc(tally.refused) : plates(tally.count)}</small></label>`;
      }).join("");
      return rows && `<div class="tl-tile-head">${esc(sheet.label)}</div>${rows}`;
    }).join("");
    const total = marked.reduce((sum, part) => sum + this.tally(part).count, 0), heavy = marked.some((part) => this.tally(part).count > WARN) || total > CROWD;
    $("#tlTileSum").innerHTML = !marked.length ? `<span class="sum">Ничего не отмечено — после «Применить» разрез будет только по линиям.</span>`
      : `Частей по плитке: <b>${marked.length}</b> · станет поверхностей: <b>${total}</b>`
        + (heavy ? `<br><span class="tl-warn">Плиток много: каждая — отдельная поверхность сцены, на слабой видеокарте 3D станет медленнее. Мозаику лучше резать небольшой частью — обведи её линиями на шаге 1.</span>` : "");
  }

  setTool(tool) {
    this.tool = tool;
    this.aim = this.rule = this.probe = null;
    for (const radio of this.root.querySelectorAll("input[name=tlTool]")) radio.checked = radio.value === tool;
    this.svg.style.cursor = tool === "pick" ? "" : "crosshair";
    this.say(TOOL_HELP[tool]);
    $("#tlAim")?.replaceChildren();
    if (this.main) this.cuts(); // в полосе под инструментами — настройки выбранного инструмента разреза
  }

  say(text) {
    Object.assign($("#tlHint"), { textContent: text, title: text });
  }

  /** Краткое значение в заголовке группы key: видно и когда группа свёрнута. */
  sum(key, text) {
    this.root.querySelector(`[data-group=${key}] [data-sum]`).textContent = text;
  }

  /** Поля формы — из раскладки главной части (нет раскладки — из заготовки). */
  fill() {
    const main = this.main, layout = this.layout, shown = layout ?? this.blank(), { tile, joint, bond, run, grout } = shown, [x0, y0, x1, y1] = main.region.bounds;
    const typed = document.activeElement?.closest?.("#tiles input[type=number]")?.id, kind = shown.kind ?? "tile", angle = shown.angle ?? 0, turned = turnOf(shown) !== 0;
    for (const radio of this.root.querySelectorAll("input[name=tlKind]")) radio.checked = radio.value === kind;
    $("#tlKindHead").textContent = kind === "plank" ? "Доска" : "Плитка";
    this.root.querySelector("[data-group=tile] .tl-glyph use").setAttribute("href", `../icons.svg#i-${KIND_ICONS[kind]}`);
    this.sum("tile", layout ? `${cm(tile)} см, ${kind === "plank" ? "фаска" : "шов"} ${num(joint)}` : "нет");
    this.sum("bond", `${BOND_WORDS[bond].toLowerCase()}, ${angle ? `${num(angle)}°` : "прямо"}`);
    $("#tlBoxLabel").hidden = kind === "plank";
    $("#tlWWord").textContent = kind === "plank" ? "длина" : "ширина"; // доска лежит длинной стороной вдоль x
    $("#tlHWord").textContent = kind === "plank" ? "ширина" : "высота";
    $("#tlJWord").textContent = kind === "plank" ? "фаска" : "шов";
    $("#tlPackLabel").hidden = kind !== "plank";
    $("#tlAngles").innerHTML = ANGLES.map((value) => `<button class="chip${value === angle ? " on" : ""}" data-angle="${value}">${value ? `${value}°` : "прямо"}</button>`).join(" ");
    for (const [key, value] of [["tlW", tile[0]], ["tlH", tile[1]], ["tlJ", joint], ["tlA", angle], ["tlX", shown.origin[0]], ["tlY", shown.origin[1]], ["tlReserve", this.options.reserve], ["tlBox", this.options.perBox], ["tlPack", this.options.packArea]]) {
      if (key !== typed) $(`#${key}`).value = value;
    }
    for (const radio of this.root.querySelectorAll("input[name=tlBond]")) radio.checked = radio.value === bond;
    Object.assign($("#tlRun"), { value: String(run ?? 0.5), disabled: bond === "stack" || bond === "herringbone" });
    $("#tlGroutOn").checked = Boolean(grout);
    Object.assign($("#tlGrout"), { value: grout ?? "#9a958c", disabled: !grout });
    const parts = this.parts.filter((part) => part.region), actives = this.actives, sheet = main.sheet;
    $("#tlSum").textContent = this.sheets.length === 1 && parts.length === 1 ? `${main.label} · ${num(x1 - x0)} × ${num(y1 - y0)} мм` : `поверхностей ${this.sheets.length} · частей ${parts.length}`;
    $("#tlWho").innerHTML = `<b>${esc(main.label)}</b> · ${num(x1 - x0)} × ${num(y1 - y0)} мм`
      + (sheet.above ? ` <span class="sum">до потолка ${num(sheet.top)}; стена идёт до плиты, ${num(sheet.height)}</span>` : "")
      + (actives.length > 1 ? `<br>выбрано частей: ${actives.length} — правки формы идут во все` : "")
      + (layout ? "" : `<br><span class="tl-warn">раскладки нет</span> <button class="btn" data-tl="lay" title="Положить плитку из формы на выбранные части без раскладки">Положить</button>`);
    $("[data-tl=drop]").disabled = !actives.some((part) => this.drafts.get(part.id));
    $("[data-tl=carry]").disabled = actives.filter((part) => part.sheet.kind === "wall" && this.drafts.get(part.id)).length < 2;
    $("#tlFormats").innerHTML = (kind === "plank" ? PLANKS : this.formats).map((format) => `<button data-format="${format.id}" class="${layout && format.tile[0] === tile[0] && format.tile[1] === tile[1] && format.bond === bond ? "on" : ""}">${esc(format.title)}</button>`).join("");
    // привязка: какая из готовых даёт это начало
    const { size } = steps(shown), same = (a, b, step) => { const d = (((a - b) % step) + step) % step; return d < 0.06 || step - d < 0.06; };
    $("#tlAx").value = (layout && ANCHORS.x.find((how) => same(anchor(shown, main.region, 0, how), shown.origin[0], size[0]))) || "";
    $("#tlAy").value = (layout && ANCHORS.y.find((how) => same(anchor(shown, main.region, 1, how), shown.origin[1], size[1]))) || "";
    const held = [$("#tlAx").value, $("#tlAy").value];
    this.sum("origin", !layout ? "" : held[0] || held[1] ? held.map((how, k) => (how ? ANCHOR_WORDS[how] : `${k ? "↑" : "→"} ${num(shown.origin[k])}`)).join(", ") : `→ ${num(shown.origin[0])}, ↑ ${num(shown.origin[1])}`);
    // «сколько подойдёт»: целых и остаток в длину, стороны без подрезки — у сетки по осям; под углом и ёлочкой счёта «в длину» нет
    $("#tlFit").innerHTML = turned ? "" : [["в ширину", x1 - x0, 0], ["в высоту", y1 - y0, 1]].map(([word, length, k]) => {
      const rest = remainder(length, tile[k], joint);
      const near = fit(length, joint, { min: tile[k] * 0.6, max: tile[k] * 1.6 }).sort((a, b) => Math.abs(a.side - tile[k]) - Math.abs(b.side - tile[k])).slice(0, 5).sort((a, b) => b.side - a.side); // пять ближайших
      return `<div>${word} ${num(length)}: ${rest.count} цел.${rest.rest ? ` + ${num(rest.rest)}` : ", без подрезки"}`
        + `${near.length ? ` · ровно: ${near.map((f) => `<button class="chip" data-fit="${k}:${f.side}" title="${f.count} шт. без подрезки">${num(f.side)}</button>`).join(" ")}` : ""}</div>`;
    }).join("");
    // шов: обычный для формата, ходовые крестики, где он съел целую плитку
    const tip = jointAdvice(shown, [x1 - x0, y1 - y0]), chip = (value) => `<button class="chip${value === joint ? " on" : ""}" data-joint="${value}">${num(value)}</button>`;
    const notes = [
      tip.wide ? "шире обычного для такого формата: сетка швов заметнее" : tip.narrow ? "уже обычного: нужна плитка с ровной кромкой" : "",
      tip.spacers ? `крестиков на ${num(joint)} мм не выпускают — ближайшие ${tip.spacers.map(num).join(" и ")}` : "",
      ...(turned ? [] : tip.fits).map((f) => `${f.count} целых ${f.k ? "в высоту" : "в ширину"} — при шве до ${chip(f.joint)}`),
    ].filter(Boolean);
    $("#tlJoint").innerHTML = kind === "plank" ? `<div>фаска — стык досок: в 3D без неё швов не видно</div>` : `<div title="${esc(JOINT_HELP)}">шов: обычно ${num(tip.usual[0])}–${num(tip.usual[1])} мм · ${JOINTS.map(chip).join(" ")}</div>`
      + (notes.length ? `<div class="${tip.wide || tip.fits.length ? "tl-warn" : ""}">${notes.join(" · ")}</div>` : "");
    // предметы у выбранных частей
    const once = [...new Map(actives.flatMap((part) => part.items).map((item) => [item.id, item])).values()];
    const unlaid = once.filter((item) => layout?.skip?.includes(item.id)).length;
    this.root.querySelector("[data-group=items]").hidden = !once.length;
    this.sum("items", `${once.length}${unlaid ? ` · не класть: ${unlaid}` : ""}`);
    $("#tlItems").innerHTML = once.map((item) => `<label class="opt" title="Плитку за предметом не класть и не считать"><input type="checkbox" class="check" data-skip="${esc(item.id)}"${layout?.skip?.includes(item.id) ? " checked" : ""}><span>не класть за: ${esc(item.label)}</span></label>`).join("");
    this.cuts();
  }

  /** Полоса разрезов под инструментами — про лист главной части. Строка инструмента (выбран инструмент разреза, лист —
   *  пол): угол следующей линии — ось плана, стена или «свой угол» (leanRow). Строка линий (у листа есть линии): плашка
   *  на линию — знак, число, у пола ещё наклон этой линии, ✕; число правит один отрезок, общая отметка слитых частей —
   *  одной плашкой. Лист не режется, а инструмент разреза выбран — причина. Показать нечего — полосы нет. */
  cuts() {
    const bar = $("#tlCutBar"), sheet = this.main?.sheet, cutting = this.tool.startsWith("cut");
    if (!sheet || this.step !== 1) return void (bar.hidden = true);
    const split = sheet.split, list = split?.cuts ?? [], words = wordsOf(sheet), flat = Boolean(sheet.wall.flat);
    const lean = cutting && !sheet.fixed ? this.leanRow(sheet, this.tool === "cut-v" || this.tool === "cut-p" ? 0 : 1) : "", why = cutting ? sheet.fixed : "";
    const angle = (axis, value, name) => (flat ? `<input type="number" class="tl-tilt" data-ta="${name}" value="${tiltOf(split, axis, value)}" min="-45" max="45" step="0.5" title="${LINE_TILT}" aria-label="${LINE_TILT}">°` : "");
    // name — имя линии: «v:номер разреза» или «h:полоса:номер отметки»; по нему плашку находят поля, ✕ и подсветка на чертеже
    const pill = (name, text, value, hint, title, turn) => `<span class="tl-pill" data-line="${name}" title="${esc(hint)}"><span>${esc(text)}</span><input type="number" data-tc="${name}" value="${value}" step="10" min="0" aria-label="${esc(hint)}">${turn}`
      + `<button class="btn btn-icon btn-quiet" data-tcdel="${name}" title="${title}" aria-label="Убрать">✕</button></span>`;
    const pills = sheet.fixed ? "" : list.map((s, i) => {
      const partial = split.spans?.[i + 1] ? ` (${words.partial}: ${spanOf(split, i).map((z, k) => (z == null ? words.ends[k] : num(z))).join(" – ")})` : "";
      return pill(`v:${i}`, `${partial ? "┆" : "│"}${i + 1}`, s, `разрез ${i + 1}${partial}: мм ${words.s}`, "Убрать разрез: части сольются, раскладка — от более широкой", angle("s", s, `v:${i}`));
    }).join("") + Object.keys(split?.heights ?? {}).flatMap((strip) => marksOf(split, strip).map((z, n, marks) => (shared(split, strip, z) ? "" // общая отметка слитых частей — одной плашкой
      : pill(`h:${strip}:${n}`, `─${list.length ? ` ч.${strip}` : ""}${marks.length > 1 ? ` №${n + 1}` : ""}`, z, `${list.length ? `часть ${strip}, ` : ""}${words.mark} ${n + 1}: мм ${words.z}`, words.unmark, angle("z", z, `h:${strip}:${n}`))))).join("");
    Object.assign($("#tlLeanRow"), { innerHTML: lean, hidden: !lean });
    $("#tlCuts").innerHTML = pills;
    $("#tlCutRow").hidden = !pills;
    $("#tlCutNote").textContent = this.sheets.length > 1 ? `${sheet.label}:` : "линии:";
    Object.assign($("#tlCutWhy"), { textContent: why, hidden: !why });
    bar.hidden = !(lean || pills || why);
    this.lit.focus = document.activeElement?.closest?.("#tlCuts [data-line]")?.dataset.line ?? null; // плашки новые: фокус из прежней ушёл без события
    this.showLit();
  }

  /** Строка «угол следующей линии» для направления k (0 — «│», 1 — «─»): «осей плана», по кнопке на стену со своим
   *  наклоном и «свой угол» — галочка с полем градусов. Галочка стоит, когда угол не ноль и не совпал ни с одной стеной,
   *  либо её поставил пользователь (sheet.own). Не пол — пусто. */
  leanRow(sheet, k) {
    if (!sheet.wall.flat) return "";
    const walls = sheet.wall.leans[k ? "z" : "s"], now = sheet.angle[k], own = this.owns(sheet, k);
    const chip = (deg, text, title) => `<button class="chip" data-tlean="${k}:${deg}" aria-pressed="${deg === now}" title="${title}">${text}</button>`;
    return `<span title="${LEAN_HELP}">линия ${k ? "─" : "│"} вдоль</span>${chip(0, "осей плана", "Следующая линия пойдёт по оси плана")}`
      + walls.map((wall) => chip(wall.deg, `${SIDES[wall.side]} стены ${degrees(wall.deg)}`, "Следующая линия пойдёт параллельно этой стене — она подсвечена на чертеже, пока курсор на кнопке")).join("")
      + `<label class="opt tl-own" title="${OWN_HELP}"><input type="checkbox" class="check" data-tlown="${k}"${own ? " checked" : ""}><span>свой угол</span></label>`
      + (own ? `<span class="tl-deg"><input type="number" data-tldeg="${k}" value="${now}" min="-45" max="45" step="0.5" aria-label="${OWN_HELP}" title="${OWN_HELP}">°</span>` : "");
  }

  /** Стоит ли у направления k галочка «свой угол»: её поставил пользователь, либо угол не ноль и не совпал ни с одной стеной. */
  owns(sheet, k) {
    const now = sheet.angle[k];
    return Boolean(sheet.own[k]) || (now !== 0 && !sheet.wall.leans[k ? "z" : "s"].some((wall) => wall.deg === now));
  }

  /** Галочка «свой угол» направления k: включили — поле градусов с нынешним углом; выключили при своём угле —
   *  следующая линия снова пойдёт по оси плана. */
  own(sheet, k, on) {
    const now = sheet.angle[k], known = now === 0 || sheet.wall.leans[k ? "z" : "s"].some((wall) => wall.deg === now);
    sheet.own[k] = on;
    if (!on && !known) sheet.angle[k] = 0;
    this.cuts();
    if (on) this.say(OWN_SPIN);
  }

  /** Готовой линии — другой наклон: grab — { cut } или { strip, n, solo? }. Линия поворачивается вокруг своей середины;
   *  встать так не может (сошлась бы с соседней, часть без пола) — наклон прежний. Вернуть, получилось ли. */
  lean(sheet, grab, deg) {
    const turned = turn(sheet.split, grab, deg);
    if (turned && this.valid(sheet, turned)) return (this.putSplit(sheet, turned), true);
    this.say((turned && this.cross(sheet, turned)) ?? LEAN_BAD);
    this.cuts();
    return false;
  }

  /** Ctrl+колесо: шаг 0,5°, с Shift — 0,1°, вверх — против часовой. Курсор у готовой линии пола — поворачивается она
   *  одна (lean). Иначе, при инструменте разреза и галочке «свой угол», меняется угол следующей линии — прицел под
   *  курсором сразу под новым углом. Вернуть true, если колесо взято: иначе оно, как обычно, масштабирует чертёж. */
  spin(event) {
    if (this.step !== 1 || this.pull) return false;
    const over = Boolean(event.target.closest?.("#tlSvg")), found = over ? this.hit(this.point(event)) : null, grab = found?.sheet.wall.flat ? this.nearCut(found) : null; // до перерисовки: она заменит узлы чертежа
    const step = event.shiftKey ? 0.1 : 0.5, up = (event.deltaY || event.deltaX) < 0, next = (deg) => Math.max(-45, Math.min(45, Math.round((deg + (up ? step : -step)) * 10) / 10));
    if (grab) {
      event.preventDefault(); // иначе Ctrl+колесо масштабирует страницу
      const split = found.sheet.split, now = grab.cut !== undefined ? tiltOf(split, "s", split.cuts[grab.cut]) : tiltOf(split, "z", marksOf(split, grab.strip)[grab.n]);
      const key = `spin:${found.sheet.id}:${JSON.stringify(grab)}`;
      if (this.streak !== key) this.calm();
      clearTimeout(this.lull);
      this.streak = key; // щелчки колеса над одной линией подряд — один шаг истории
      this.lull = setTimeout(() => this.calm(), 800);
      this.lean(found.sheet, grab, next(now));
      return true;
    }
    const sheet = this.main?.sheet, k = this.tool === "cut-v" || this.tool === "cut-p" ? 0 : 1;
    if (!this.tool.startsWith("cut") || !sheet?.wall.flat || sheet.fixed || !this.owns(sheet, k)) return false;
    event.preventDefault();
    sheet.own[k] = true; // галочка остаётся и на угле, совпавшем со стеной или нулём
    this.tilt(sheet, k, next(sheet.angle[k]));
    if (over) this.hover(event); // линия будущего разреза под курсором — уже под новым углом
    return true;
  }

  /** Состояние окна для истории: линии листов, раскладки частей, отметки «по плитке» — это правки; при них — выбор,
   *  заготовка следующей раскладки и цвета частей (у слитой части цвет — от той, что была выбрана). Разрезы и раскладки
   *  в окне не меняются на месте — всякая правка кладёт новый объект, поэтому состояние хранит их как есть. */
  state() {
    return { splits: this.sheets.map((sheet) => sheet.split), drafts: new Map(this.drafts), tiled: new Set(this.tiled), byTile: this.byTile,
             active: [...this.active], template: this.template, colors: new Map(this.parts.map((part) => [part.id, part.color])) };
  }

  /** Запомнить состояние после действия (зовёт refresh): изменились линии, раскладки или отметки — шаг истории. Пока
   *  линию или сетку тянут мышью, шагов нет: один — когда отпустили. */
  note() {
    if (!this.open || this.pull || this.held) return;
    this.history.note(this.state(), this.streak);
    this.histUi();
  }

  /** Серия правок кончилась (вышли из поля, другое действие): следующая правка — новый шаг. */
  calm() {
    clearTimeout(this.lull);
    this.streak = null;
    this.history.stop();
  }

  /** Кнопки «Отменить» и «Вернуть»: есть ли шаг и что он отменит или вернёт — в подсказке. */
  histUi() {
    const { back, forth } = this.history;
    Object.assign($("[data-tl=undo]"), { disabled: back === null, title: `Отменить${back ? `: ${back}` : ""} — Ctrl+Z` });
    Object.assign($("[data-tl=redo]"), { disabled: forth === null, title: `Вернуть${forth ? `: ${forth}` : ""} — Ctrl+Shift+Z` });
  }

  /** Что сделал шаг истории — словами, по разнице состояний: линии листа, раскладка частей или отметки «по плитке». */
  stepLabel(before, after) {
    const text = (value) => JSON.stringify(value ?? null), where = (sheet) => (this.sheets.length > 1 ? ` · ${sheet.label}` : "");
    const n = this.sheets.findIndex((_, i) => text(before.splits[i]) !== text(after.splits[i]));
    if (n >= 0) {
      const lines = (split) => (split?.cuts?.length ?? 0) + Object.values(split?.heights ?? {}).reduce((sum, list) => sum + [].concat(list).length, 0);
      const was = before.splits[n], now = after.splits[n], more = lines(now) - lines(was), plain = (split) => text({ ...split, lean: undefined });
      return (more > 0 ? "линия добавлена" : more < 0 ? (more === -1 ? "линия убрана" : "линии убраны") : plain(was) === plain(now) ? "линия повёрнута" : "линия сдвинута") + where(this.sheets[n]);
    }
    const ids = [...new Set([...before.drafts.keys(), ...after.drafts.keys()])].filter((id) => text(before.drafts.get(id)) !== text(after.drafts.get(id)));
    if (ids.length) {
      const id = ids.find((other) => after.drafts.get(other)), now = id && after.drafts.get(id), was = id && before.drafts.get(id);
      if (!now) return "раскладка снята";
      return was && text({ ...was, origin: 0 }) === text({ ...now, origin: 0 }) ? "сетка сдвинута" : `раскладка: ${caption(now)}`;
    }
    return "разрез по плитке";
  }

  /** Вернуть состояние из истории: линии листов — и части по ним заново, затем раскладки, отметки, выбор и цвета частей
   *  ровно как были (recut раздал бы их по наследству от нынешних частей). */
  restore(state) {
    this.sheets.forEach((sheet, i) => {
      if (sheet.split === state.splits[i]) return;
      sheet.split = state.splits[i];
      this.recut(sheet);
    });
    Object.assign(this, { drafts: new Map(state.drafts), tiled: new Set(state.tiled), byTile: state.byTile, template: state.template, aim: null });
    for (const part of this.parts) part.color = state.colors.get(part.id) ?? part.color;
    const here = new Set(this.parts.filter((part) => part.region).map((part) => part.id));
    this.active = state.active.filter((id) => here.has(id));
    if (this.step === 2 && !this.cuttable().length) this.step = 1; // резать по плитке стало нечего — шаг 2 пуст
    this.refresh(true);
  }

  /** Шаг истории назад (forth — вперёд). Недописанное в поле сначала становится правкой: форма не трогает поле, в
   *  котором печатают, — без этого оно осталось бы с прежним числом. */
  travel(forth) {
    document.activeElement?.closest?.("#tiles input, #tiles select")?.blur();
    this.calm();
    const step = forth ? this.history.redo() : this.history.undo();
    if (!step) return this.say(forth ? "Возвращать нечего." : "Отменять нечего: окно — как открылось.");
    this.restore(step.state);
    this.say(`${forth ? "Возвращено" : "Отменено"}: ${step.label}${forth ? "" : " · Ctrl+Shift+Z — вернуть"}`);
  }

  undo() { this.travel(false); }
  redo() { this.travel(true); }

  /** Плашка линии под курсором или в фокусе (how — "hover" | "focus"; el — плашка или null): её линия подсвечена на
   *  чертеже. В фокусе — пока в плашке печатают; курсор на другой плашке главнее. */
  lineHint(how, el) {
    const name = el?.dataset.line ?? null;
    if (this.lit[how] === name) return;
    this.lit[how] = name;
    this.showLit();
  }

  /** Подсветка линии из списка на чертеже: отрезок, который правит её плашка (у отметки — на частях, что держат её
   *  вместе). Линии с таким именем уже нет (убрали, отменили) — подсветки нет. */
  showLit() {
    const layer = $("#tlGlow"), sheet = this.main?.sheet, name = this.lit.hover ?? this.lit.focus;
    if (!layer) return;
    const [dir, a, b] = (name ?? "").split(":"), split = sheet?.split, on = name && split && this.step === 1 && !sheet.fixed;
    const grab = !on ? null : dir === "v" ? (Number(a) < (split.cuts ?? []).length ? { cut: Number(a) } : null) : marksOf(split, a)[Number(b)] !== undefined ? { strip: Number(a), n: Number(b), solo: true } : null;
    if (!grab) return void layer.replaceChildren();
    const [[x1, y1], [x2, y2]] = segment(split, { length: sheet.wall.length, top: sheet.top }, grab);
    layer.innerHTML = `<line class="tl-glow" x1="${x1 + sheet.dx}" y1="${y1 + sheet.dy}" x2="${x2 + sheet.dx}" y2="${y2 + sheet.dy}"/>`;
  }

  /** Пересчитать и показать: счёт частей, смета, чертёж; again — и варианты (с задержкой: у мелкой плитки это доли секунды). */
  refresh(again) {
    for (const part of this.parts) {
      const layout = part.region && this.drafts.get(part.id), key = layout ? JSON.stringify(layout) : "";
      if (part.counted !== key) Object.assign(part, { counted: key, stats: layout ? count(layout, this.area(part, layout)) : null });
    }
    if (!this.main) this.active = this.parts.filter((part) => part.region).slice(0, 1).map((part) => part.id); // выбранная часть исчезла (ушла в проём)
    this.fill();
    this.stepUi();
    this.draw();
    this.note();
    const main = this.main, layout = this.layout, stats = main.stats;
    if (stats) {
      const { edges: e, whole, cut, thin, least } = stats;
      $("#tlStats").innerHTML = `<b>${esc(caption(layout))}</b> · целых ${whole}, резаных ${cut}${thin ? `, <span class="tl-bad">узких полосок ${thin}</span>` : ""}`
        + `${least == null ? "" : ` · самый маленький кусок ${num(least)} мм`}` + (stats.turn ? "" : `<br>у краёв: слева ${num(e.left ?? 0)}, справа ${num(e.right ?? 0)}, снизу ${num(e.bottom ?? 0)}, сверху ${num(e.top ?? 0)} мм`)
        + ((main.sheet.wall?.corners.length ?? 0) > 2 ? `<br><span class="sum">Стена с углами: чертёж и счёт — по развёртке; в 3D сетка точна на главной грани, на остальных сдвинута.</span>` : "");
    } else $("#tlStats").innerHTML = `<span class="sum">${esc(main.label)}: раскладки нет — выбери формат слева или нажми «Положить».</span>`;
    // смета: все части с раскладкой, строка на плитку; обрезки идут в дело между поверхностями
    const groups = pool(this.parts.filter((part) => part.stats).map((part) => ({ layout: this.drafts.get(part.id), stats: part.stats })));
    $("#tlMoney").innerHTML = groups.map((group) => {
      const plank = group.kind === "plank", money = estimate(group.stats, group.layout, { ...this.options, perBox: plank ? 0 : this.options.perBox });
      const packs = plank && this.options.packArea > 0 ? Math.ceil(money.bought / this.options.packArea - 1e-9) : 0;
      return `<div><b>${plank ? "доска" : "плитка"} ${cm(group.tile)} см</b>${group.parts > 1 ? ` · частей ${group.parts}` : ""}: ${plank ? "досок" : "плиток"} ${money.need}; с обрезками в дело — ${money.thrifty}<br><b>купить: ${money.buy} шт.</b>, ${num(money.bought)} м²`
        + `${money.boxes ? ` — ${money.boxes} кор. (${money.boxed} шт.)` : ""}${packs ? ` — ${packs} уп. (${num(packs * this.options.packArea)} м²)` : ""}; под ${plank ? "доской" : "плиткой"} ${num(money.laid)} м², в отход ${num(money.waste)} %</div>`;
    }).join("") || `<span class="sum">Раскладок нет.</span>`;
    this.sum("money", groups.length ? `купить ${groups.map((group) => estimate(group.stats, group.layout, this.options).buy).join(" + ")} шт.` : "");
    if (!again) return this.markVariant();
    clearTimeout(this.timer);
    if (!layout) {
      this.list = [];
      this.sum("variants", "");
      $("#tlVarNote").textContent = "";
      $("#tlVars").innerHTML = "";
      return;
    }
    $("#tlVarNote").textContent = "считаю…";
    this.sum("variants", "…");
    this.timer = setTimeout(() => {
      if (!this.open || !this.layout) return;
      this.list = variants(this.layout, this.area()).slice(0, 12);
      $("#tlVarNote").textContent = this.active.length > 1 ? "для главной части; клик ставит всем выбранным" : "лучшие — сверху";
      this.sum("variants", String(this.list.length));
      $("#tlVars").innerHTML = `<div class="tl-var tl-var-head"><span>привязка</span><span title="Кусок у левого и правого края, мм">← / →</span><span title="Кусок у нижнего и верхнего края, мм">↓ / ↑</span><span title="Целых">цел.</span><span title="Резаных">рез.</span><span title="Узких полосок">узк.</span></div>`
        + this.list.map((v, i) => { const s = v.stats.edges; return `<button class="tl-var" data-var="${i}"><span>${esc(v.label)}</span><span>${num(s.left ?? 0)} / ${num(s.right ?? 0)}</span><span>${num(s.bottom ?? 0)} / ${num(s.top ?? 0)}</span><span>${v.stats.whole}</span><span>${v.stats.cut}</span><span class="${v.stats.thin ? "tl-bad" : ""}">${v.stats.thin}</span></button>`; }).join("");
      this.markVariant();
    }, 120);
  }

  markVariant() {
    const key = (layout) => JSON.stringify([layout.tile, layout.bond, layout.origin]), now = this.layout && key(this.layout);
    for (const row of this.root.querySelectorAll("[data-var]")) row.classList.toggle("on", Boolean(this.list[row.dataset.var]) && key(this.list[row.dataset.var].layout) === now);
  }

  /** Видимая часть чертежа, мм: [x, y, ширина, высота], y — вверх. Под листами — место для подписей. */
  get view() {
    const [w, h] = this.extent, pad = Math.max(w, h) * 0.04 + 40;
    return this.box ?? [-pad, -pad * 3, w + pad * 2, h + pad * 4];
  }

  /** Миллиметров в точке экрана. */
  get scale() {
    const [, , vw, vh] = this.view, rect = this.svg.getBoundingClientRect();
    return Math.max(vw / Math.max(rect.width, 1), vh / Math.max(rect.height, 1));
  }

  /** Чертёж: листы в ряд; у части — шов и плитки (целая, резаная, узкая) или ровный цвет; контуры, разрезы с числами,
   *  зона выше потолка штриховкой, углы пути, силуэты предметов, подписи листов. */
  draw() {
    const [vx, vy, vw, vh] = this.view;
    this.svg.setAttribute("viewBox", `${vx} ${-(vy + vh)} ${vw} ${vh}`);
    const mm = this.scale, font = 12 * mm, main = this.main, many = this.parts.filter((part) => part.region).length > 1, pick = this.step === 2;
    const path = (tris, dx, dy) => tris.map(([a, b, c]) => `M${a[0] + dx} ${a[1] + dy}L${b[0] + dx} ${b[1] + dy}L${c[0] + dx} ${c[1] + dy}Z`).join("");
    const line = (cls, x1, y1, x2, y2, title = "") => `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${title && `<title>${title}</title>`}</line>`;
    const text = (cls, x, y, words, anchor = "start") => `<text class="${cls}" x="${x}" y="${-y}" font-size="${font}" text-anchor="${anchor}">${esc(words)}</text>`;
    let defs = `<pattern id="tlHatch" patternUnits="userSpaceOnUse" width="${7 * mm}" height="${7 * mm}" patternTransform="rotate(45)"><line class="tl-hatch" x1="0" y1="0" x2="0" y2="${7 * mm}" stroke-width="${mm}"/></pattern>`;
    let body = "", words = "", marks = "", k = 0;
    // плашка на отмеченной части (шаг 2): скруглённый фон под подписью; ширина — по числу знаков
    const badge = (x, y, label) => { const w = label.length * font * 0.58 + font * 1.4, h = font * 1.8;
      return `<rect class="tl-badge" x="${x - w / 2}" y="${-y - font * 0.35 - h / 2}" width="${w}" height="${h}" rx="${h / 2}"/>${text("tl-badge-text", x, y, label, "middle")}`; };
    this.svg.classList.toggle("tl-pick", pick); // шаг 2 — про части: подрезка тоном не выделяется, отмеченное — жёлтым
    const segs = []; // к чему липнет линейка: края частей, куски плитки, разрезы, потолок — отрезки в мм чертежа
    this.sheets.forEach((sheet, n) => {
      const { dx, dy } = sheet, skipped = new Set(sheet.parts.flatMap((part) => (this.drafts.get(part.id) || {}).skip ?? []));
      for (const part of sheet.parts) {
        if (!part.region) continue;
        const layout = this.drafts.get(part.id), region = layout ? this.area(part, layout) : part.region, d = path(region.tris, dx, dy), on = this.active.includes(part.id);
        let inner = `<path class="tl-plain" style="fill:${part.color}" d="${d}"/>`;
        if (layout && part.stats) {
          const grout = layout.grout ?? `color-mix(in srgb, ${part.color} 60%, #000)`, turn = part.stats.turn; // под углом плитки посчитаны в осях сетки: на чертёж — поворотом
          const tiles = (turn ? `<g transform="rotate(${turn.angle} ${turn.at[0] + dx} ${turn.at[1] + dy})">` : "") + part.stats.tiles.map((t) => `<rect class="${t.whole ? "" : t.thin ? "tl-thin" : "tl-cut"}" x="${t.x + dx}" y="${t.y + dy}" width="${t.w}" height="${t.h}"><title>${t.whole ? "целая" : `${t.thin ? "узкая полоска" : "резаная"} ${num(t.size[0])} × ${num(t.size[1])} мм`}</title></rect>`).join("") + (turn ? "</g>" : "");
          defs += `<clipPath id="tlClip${++k}"><path d="${d}"/></clipPath>`;
          inner = `<g clip-path="url(#tlClip${k})" style="--tl-tile:${part.color}"><path class="tl-grout" style="fill:${grout};stroke:${grout}" d="${d}"/><g class="tl-tiles">${tiles}</g></g>`;
        }
        const rim = outline(region.tris), edge = rim.map(([a, b]) => `M${a[0] + dx} ${a[1] + dy}L${b[0] + dx} ${b[1] + dy}`).join("");
        for (const [a, b] of rim) segs.push([a[0] + dx, a[1] + dy, b[0] + dx, b[1] + dy]);
        if (layout && part.stats && !part.stats.turn) for (const { box: [x0, y0, x1, y1] } of part.stats.tiles) {
          segs.push([x0 + dx, y0 + dy, x1 + dx, y0 + dy], [x0 + dx, y1 + dy, x1 + dx, y1 + dy], [x0 + dx, y0 + dy, x0 + dx, y1 + dy], [x1 + dx, y0 + dy, x1 + dx, y1 + dy]);
        }
        // шаг 2: часть, отмеченная под разрез по плитке, — под жёлтой вуалью, с рамкой внутрь (соседей не задевает) и
        // плашкой «сколько плиток»; остальные приглушены, наведение на ту, что можно отметить, её подсвечивает
        const able = pick && this.cuttable(part), marked = able && this.byTile && this.tiled.has(part.id);
        body += `<g class="tl-part${(pick ? marked : on) ? " on" : ""}${!pick && part === main ? " main" : ""}${pick ? (marked ? "" : " off") : many && !on ? " off" : ""}${pick && !able ? " tl-no" : ""}">${inner}`
          + `${able ? `<path class="tl-veil" d="${d}"/>` : ""}<path class="tl-edge" d="${edge}"/></g>`;
        if (marked) {
          marks += `<path class="tl-mark" d="${edge}"${layout && part.stats ? ` clip-path="url(#tlClip${k})"` : ""}/>`;
          words += badge(part.mid[0] + dx, part.mid[1] + dy, `по плитке · ${this.tally(part).count}`);
        }
      }
      if (sheet.wall) { // линии разреза — и стене, и полу; потолок и углы пути — только стене
        const length = sheet.wall.length, unit = wordsOf(sheet);
        if (sheet.above) { // стена идёт выше потолка, до плиты: там плитки нет
          body += `<path class="tl-above" d="${path(sheet.above.tris, dx, dy)}"><title>выше потолка: стена идёт до плиты, плитку здесь не кладут</title></path>` + line("tl-level", dx, sheet.top, dx + length, sheet.top, "потолок");
          words += text("tl-note", dx + 4 * mm, sheet.top + 4 * mm, `потолок ${num(sheet.top)}`);
        }
        if (sheet.kind === "wall") body += sheet.wall.corners.slice(1, -1).map((s) => line("tl-corner", s + dx, sheet.region.bounds[1], s + dx, sheet.top, "угол стены")).join("");
        const cuts = sheet.split?.cuts ?? [], edges = [0, ...cuts, length];
        const size = { length, top: sheet.top }, ends = (pair) => pair.map(([s, z]) => [s + dx, z + dy]), tilt = (axis, value) => tiltOf(sheet.split, axis, value); // у пола линия может идти под углом
        cuts.forEach((s, i) => {
          const [a, b] = ends(segment(sheet.split, size, { cut: i })); // разрез не на всю высоту — от отметки до отметки
          segs.push([...a, ...b]);
          body += line("tl-cutline", ...a, ...b, `разрез: ${num(s)} мм ${unit.s}`);
          words += text("tl-note tl-note-cut", b[0] + 3 * mm, b[1] - 14 * mm, num(s));
        });
        for (const strip of Object.keys(sheet.split?.heights ?? {})) marksOf(sheet.split, strip).forEach((z) => {
          const [a, b] = ends([meet(size, edges[strip - 1], tilt("s", edges[strip - 1]), z, tilt("z", z)), meet(size, edges[strip], tilt("s", edges[strip]), z, tilt("z", z))]);
          segs.push([...a, ...b]);
          body += line("tl-cutline", ...a, ...b, `${unit.mark}: ${num(z)} мм ${unit.z}`);
          words += text("tl-note tl-note-cut", a[0] + 4 * mm, a[1] + 3 * mm, num(z));
        });
      }
      body += sheet.items.map((item) => { const [a, b, c, e] = item.rect; return `<rect class="tl-item${skipped.has(item.id) ? " tl-skip" : ""}" x="${a + dx}" y="${b + dy}" width="${c - a}" height="${e - b}"><title>${esc(item.label)}</title></rect>`; }).join("");
      // подпись листа — под ним, через один ниже: узкие стены стоят тесно
      const low = -font * (1.5 + (n % 2) * 2.6);
      words += text("tl-cap", sheet.x0, low, this.sheets.length > 1 ? `${n + 1}. ${sheet.label}` : sheet.label)
        + text("tl-note", sheet.x0, low - font * 1.25, `${num(sheet.size[0])} × ${num(sheet.size[1])} мм${sheet.above ? " до потолка" : ""}`);
    });
    // линейки: отрезок с засечками и длина посередине; косая — ещё и по ширине и высоте
    for (const { a, b } of this.rulers) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = length ? ((a[1] - b[1]) / length) * 5 * mm : 0, ny = length ? ((b[0] - a[0]) / length) * 5 * mm : 0;
      body += `<g class="tl-rule">${line("", a[0], a[1], b[0], b[1])}${[a, b].map((p) => line("", p[0] - nx, p[1] - ny, p[0] + nx, p[1] + ny)).join("")}</g>`;
      words += text("tl-rule-text", (a[0] + b[0]) / 2 + (Math.abs(ny) > Math.abs(nx) ? 6 * mm : 0), (a[1] + b[1]) / 2 + 5 * mm, span(a, b), Math.abs(ny) > Math.abs(nx) ? "start" : "middle");
    }
    this.segs = segs;
    $("[data-tl=unrule]").hidden = !this.rulers.length || pick;
    this.svg.innerHTML = `<defs>${defs}</defs><g transform="scale(1,-1)">${body}${marks}<g id="tlLean"></g><g id="tlGlow"></g><g id="tlAim"></g></g>${words}`;
    this.showAim();
    this.showLit();
  }

  /** Место указателя на чертеже, мм. */
  point(event) {
    const [vx, vy, vw, vh] = this.view, rect = this.svg.getBoundingClientRect(), mm = this.scale;
    return [(event.clientX - rect.left - rect.width / 2) * mm + vx + vw / 2, vy + vh / 2 - (event.clientY - rect.top - rect.height / 2) * mm];
  }

  /** Что под точкой чертежа: { sheet, part, at — место в мм листа }; мимо листов — null. */
  hit([x, y]) {
    const sheet = this.sheets.find((other) => x >= other.x0 && x <= other.x0 + other.size[0]);
    if (!sheet) return null;
    const at = [x - sheet.dx, y - sheet.dy];
    return { sheet, at, part: sheet.parts.find((part) => part.region && part.has(at)) ?? null };
  }

  /** Готовый разрез у точки — не дальше GRIP точек экрана: { cut } или { strip, n }; нет — null. Расстояние — поперёк
   *  линии: у пола она может идти под углом. */
  nearCut({ sheet, at }) {
    if (sheet.fixed || !sheet.split || at[1] < 0 || at[1] > sheet.top) return null;
    const split = sheet.split, size = this.sizeOf(sheet), cuts = split.cuts ?? [], strip = stripAt(split, size, at), reach = GRIP * this.scale;
    const within = (cut) => { const [low, high] = extent(split, cut, 0, sheet.top); return side(split, size, "z", low, at) >= -reach && side(split, size, "z", high, at) <= reach; }; // разрез берётся там, где он есть
    const list = [...cuts.map((s, cut) => ({ grab: { cut }, far: within(cut) ? Math.abs(side(split, size, "s", s, at)) : Infinity })), ...marksOf(split, strip).map((z, n) => ({ grab: { strip, n }, far: Math.abs(side(split, size, "z", z, at)) }))];
    const best = list.sort((a, b) => a.far - b.far)[0];
    return best && best.far <= reach ? best.grab : null;
  }

  /** Годен ли разрез листа: очистка (splits.clean) ничего из него не выбросила; отметки — до потолка комнаты.
   *  У пола ещё условие: в каждой части остался пол (bare). */
  valid(sheet, split) {
    const size = { length: sheet.wall.length, top: sheet.top, bottom: sheet.wall.bottom, flat: sheet.wall.flat }; // flat — пол: у его линий наклоны остаются
    const kept = split ? clean({ [sheet.id]: split }, this.editor.source.objects, () => size).splits[sheet.id] ?? null : null;
    return JSON.stringify(kept) === JSON.stringify(split ?? null) && !this.bare(sheet, split);
  }

  /** Почему разрез split листа не годится, если дело в линиях одного направления, которые пересеклись бы; иначе null. */
  cross(sheet, split) {
    const pair = sheet.wall.flat ? crossed(split, this.sizeOf(sheet)) : null;
    return pair && CROSS(pair);
  }

  /** Лист пола, у которого после разреза split какая-то часть осталась бы без пола (splits.hollow); у стены — нет. */
  bare(sheet, split) {
    return hollow(sheet.wall, sheet.geometry, split).length > 0;
  }

  /** Сплошная ли стена под разрезом cut (номер в cuts) разрезов split — на его высоте: через проём разрез не идёт.
   *  У пола проёмов нет: его разрез проверяют целиком (bare). */
  solid(sheet, split, cut) {
    return Boolean(sheet.wall.flat) || covered(sheet.wall, sheet.geometry, split.cuts[cut], ...(split.spans?.[cut + 1] ? extent(split, cut, 0, sheet.wall.top) : []));
  }

  /** К чему липнет разрез на листе: axis 0 — места по ширине, 1 — по высоте: края предметов, углы стены, швы плитки части part.
   *  tilt — наклон линии пола: числа линий такого наклона, проходящих через вершину контура или касающихся предмета. */
  sticky(sheet, part, axis, tilt = 0) {
    const name = axis ? "z" : "s", size = this.sizeOf(sheet), value = (at) => through(name, tilt, at, size);
    const list = sheet.items.flatMap((item) => {
      if (!tilt) return [item.rect[axis], item.rect[axis + 2]];
      const [a, b, c, d] = item.rect, values = [[a, b], [a, d], [c, b], [c, d]].map(value);
      return [Math.min(...values), Math.max(...values)];
    });
    if (sheet.wall.flat) list.push(...(tilt ? sheet.wall.knots.points.map(value) : sheet.wall.knots[name])); // пол: вершины его контура
    else if (!axis) list.push(...sheet.wall.corners);
    const layout = part && this.drafts.get(part.id);
    if (!tilt && layout && part.stats && !part.stats.turn) for (const tile of part.stats.tiles) list.push(axis ? tile.y : tile.x, (axis ? tile.y : tile.x) + (axis ? tile.h : tile.w)); // швы плитки — прямой линии
    return list;
  }

  /** Куда встанет новый разрез под точкой: { sheet, s | z, strip, ends — концы линии на листе, next — разрезы листа с
   *  ним, ok, why }. У пола линия идёт под углом инструмента (sheet.angle). */
  aimAt(found, free) {
    if (!found) return null;
    const { sheet, part, at } = found;
    if (sheet.fixed) return { sheet, ok: false, why: sheet.fixed };
    const flat = Boolean(sheet.wall.flat), size = this.sizeOf(sheet), split = sheet.split, upright = this.tool === "cut-v" || this.tool === "cut-p", k = upright ? 0 : 1;
    const tilt = flat ? sheet.angle[k] : 0, raw = through(k ? "z" : "s", tilt, at, size), bend = (axis, value) => tiltOf(split, axis, value);
    const value = fix(free ? Math.round(raw) : snap(raw, this.sticky(sheet, part, k, tilt), 10 * this.scale));
    if (upright) {
      // «┆» — разрез в части под курсором: от отметки под ним до отметки над ним; отметок нет — на всю высоту
      const s = value, [low, high] = this.tool === "cut-p" && at[1] >= 0 && at[1] <= sheet.top ? spanAt(split, flat ? at[0] : s, at[1], flat ? size : null) : [null, null], span = low ?? high ?? null;
      const next = addCut(split, s, span === null ? null : [low, high], tilt), solid = flat || covered(sheet.wall, sheet.geometry, s, ...(span === null ? [] : [low ?? 0, high ?? sheet.wall.top]));
      const ends = [meet(size, s, tilt, low ?? 0, bend("z", low ?? 0)), meet(size, s, tilt, high ?? sheet.top, bend("z", high ?? sheet.top))];
      return { sheet, s, ends, next, ok: solid && this.valid(sheet, next), why: this.cross(sheet, next) ?? (this.bare(sheet, next) ? BARE : !solid ? "Через проём разрез не ставится." : "Слишком близко к краю или к соседнему разрезу.") };
    }
    const cuts = split?.cuts ?? [], strip = stripAt(split, size, at), whole = this.tool === "cut-w"; // «─» — отметка во всех полосах, «┄» — в полосе под курсором
    const next = whole ? addLevel(split, value, tilt) : addHeight(split, strip, value, tilt);
    const left = whole ? 0 : part?.cell ? part.cell.s0 : cuts[strip - 2] ?? 0, right = whole ? size.length : part?.cell ? part.cell.s1 : cuts[strip - 1] ?? size.length; // отметка — на всю часть, и слитую из нескольких полос
    const ends = [meet(size, left, bend("s", left), value, tilt), meet(size, right, bend("s", right), value, tilt)];
    return { sheet, z: value, strip, ends, next, ok: this.valid(sheet, next), why: this.cross(sheet, next) ?? (this.bare(sheet, next) ? BARE : wordsOf(sheet).near) };
  }

  /** Точка линейки под указателем at (мм чертежа): ближайший угол (конец отрезка) в 9 точках экрана, иначе ближайший
   *  край в 7 — основание перпендикуляра на него; иначе само место. Вторая точка на крае, параллельном краю первой
   *  (from), встаёт напротив первой — линейка меряет расстояние между краями поперёк. free — без прилипания. */
  snapPoint(at, from, free) {
    if (free) return { at: at.map(fix) };
    const mm = this.scale, near = { far: 9 * mm }, edge = { far: 7 * mm };
    for (const seg of this.segs ?? []) {
      for (const p of [[seg[0], seg[1]], [seg[2], seg[3]]]) { const far = Math.hypot(p[0] - at[0], p[1] - at[1]); if (far < near.far) Object.assign(near, { far, at: p }); }
      const dx = seg[2] - seg[0], dy = seg[3] - seg[1], len = dx * dx + dy * dy;
      if (len < 1) continue;
      const t = Math.min(1, Math.max(0, ((at[0] - seg[0]) * dx + (at[1] - seg[1]) * dy) / len)), foot = [seg[0] + dx * t, seg[1] + dy * t], far = Math.hypot(foot[0] - at[0], foot[1] - at[1]);
      if (far < edge.far) Object.assign(edge, { far, at: foot, seg });
    }
    if (near.at) return { at: near.at.map(fix) };
    if (!edge.at) return { at: at.map(fix) };
    const [x0, y0, x1, y1] = edge.seg, dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), other = from?.seg;
    if (other) { // край параллелен краю первой точки — встать напротив неё
      const ox = other[2] - other[0], oy = other[3] - other[1];
      if (Math.abs(dx * oy - dy * ox) < 1e-3 * len * Math.hypot(ox, oy)) {
        const t = ((from.at[0] - x0) * dx + (from.at[1] - y0) * dy) / (len * len);
        return { at: [fix(x0 + dx * t), fix(y0 + dy * t)], seg: edge.seg };
      }
    }
    return { at: edge.at.map(fix), seg: edge.seg };
  }

  /** Линия будущего разреза или начатая линейка на чертеже. */
  showAim() {
    const layer = $("#tlAim"), aim = this.aim;
    if (!layer) return;
    if (this.tool === "rule") {
      const mm = this.scale, probe = this.probe, from = this.rule, dot = (p) => `<circle class="tl-dot" cx="${p[0]}" cy="${p[1]}" r="${4 * mm}"/>`;
      return void (layer.innerHTML = (from ? dot(from.at) : "") + (probe ? dot(probe.at) : "") + (from && probe ? `<g class="tl-rule"><line x1="${from.at[0]}" y1="${from.at[1]}" x2="${probe.at[0]}" y2="${probe.at[1]}"/></g>` : ""));
    }
    if (!aim?.ends) return void layer.replaceChildren();
    const { sheet } = aim, [[x1, y1], [x2, y2]] = aim.ends; // у пола линия может идти под углом
    layer.innerHTML = `<line class="tl-aim${aim.ok ? "" : " bad"}" x1="${x1 + sheet.dx}" y1="${y1 + sheet.dy}" x2="${x2 + sheet.dx}" y2="${y2 + sheet.dy}"/>`;
  }

  /** Указатель над чертежом: в разрезе — линия и число; в выборе — курсор у готового разреза. */
  hover(event) {
    if (!this.open || this.pull) return;
    if (this.step === 2) { // над частью — что будет по клику
      const part = event && this.hit(this.point(event))?.part, able = part && this.cuttable(part), tally = able && this.tally(part);
      this.svg.style.cursor = able && !tally.refused ? "pointer" : "";
      return this.say(!part ? STEP_HELP[2] : !able ? `${part.label}: ${!part.sheet.fixed ? "раскладки нет — положи её на шаге 1" : "по плитке не режется"}`
        : tally.refused ? `${part.label}: ${tally.refused}` : `${part.label}: ${this.byTile && this.tiled.has(part.id) ? "режется по плитке" : "не режется"} · ${plates(tally.count)} · клик — ${this.byTile && this.tiled.has(part.id) ? "не резать" : "резать"}`);
    }
    if (this.tool === "rule") {
      this.probe = event ? this.snapPoint(this.point(event), this.rule, event.shiftKey) : null;
      this.showAim();
      return this.say(this.rule && this.probe ? `${span(this.rule.at, this.probe.at)} · клик — поставить, Esc — отмена` : TOOL_HELP.rule);
    }
    const found = event && this.hit(this.point(event));
    if (this.tool === "pick") {
      const grab = found && this.nearCut(found);
      this.svg.style.cursor = !grab ? "" : grab.cut !== undefined ? "ew-resize" : "ns-resize";
      return;
    }
    this.aim = this.aimAt(found, event?.shiftKey);
    this.showAim();
    const aim = this.aim;
    this.say(!aim ? TOOL_HELP[this.tool] : !aim.ok ? aim.why : aim.s !== undefined ? `${num(aim.s)} мм ${wordsOf(aim.sheet).s} · клик — разрезать` : `${num(aim.z)} мм ${wordsOf(aim.sheet).z} · клик — разрезать`);
  }

  /** Новый вид разрезов листа: части и их раскладки — заново. У пола разрез, после которого часть осталась бы без пола,
   *  не принимается (false): пустая часть выходит и от удаления линии — соседняя теряет предел и вырастает. */
  putSplit(sheet, split) {
    if (split && this.bare(sheet, split)) return (this.say(`${BARE} Линии не тронуты.`), this.cuts(), false);
    sheet.split = split ?? null;
    this.recut(sheet);
    this.refresh(true);
  }

  /** Нажатие на чертеже. Разрез: поставить под указателем. Выбор: у готового разреза — тянуть его; иначе протяжка двигает
   *  сетку выбранных частей (начало прилипает к готовым привязкам в 12 точках экрана), а нажатие без хода выбирает часть. */
  press(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    this.calm(); // фокус из поля нажатие не уводит: серия его правок кончается здесь
    if (this.step === 2) { // клик по части — резать её по плитке или нет
      const part = this.hit(this.point(event))?.part;
      if (part) this.mark(part.id);
      return;
    }
    if (this.tool === "rule") { // первая точка, вторая точка — линейка готова
      const spot = this.snapPoint(this.point(event), this.rule, event.shiftKey);
      if (!this.rule) this.rule = spot;
      else {
        if (Math.hypot(spot.at[0] - this.rule.at[0], spot.at[1] - this.rule.at[1]) >= 1) this.rulers.push({ a: this.rule.at, b: spot.at });
        this.rule = null;
        this.draw();
      }
      return this.showAim();
    }
    const found = this.hit(this.point(event));
    if (this.tool !== "pick") {
      const aim = this.aimAt(found, event.shiftKey);
      if (!aim) return;
      if (!aim.ok) return this.say(aim.why);
      this.aim = null;
      return this.putSplit(aim.sheet, aim.next);
    }
    try { this.svg.setPointerCapture(event.pointerId); } catch { /* указатель уже отпущен */ }
    this.held = true; // пока кнопка нажата, шагов истории нет: протяжка — один шаг, когда отпустят
    const grab = found && this.nearCut(found), from = [event.clientX, event.clientY];
    const parts = this.actives.filter((part) => this.drafts.get(part.id)), starts = parts.map((part) => [...this.drafts.get(part.id).origin]);
    const lead = found?.part && parts.includes(found.part) ? found.part : parts.includes(this.main) ? this.main : parts[0];
    let moved = false;
    if (grab) this.pull = { sheet: found.sheet, grab, start: found.sheet.split, last: null };
    const move = (e) => {
      if (!moved && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 4) return;
      moved = true;
      if (this.pull) return this.tug(e);
      if (!lead) return;
      const mm = this.scale, at = parts.indexOf(lead), layout = this.drafts.get(lead.id), { size } = steps(layout);
      const raw = [starts[at][0] + (e.clientX - from[0]) * mm, starts[at][1] - (e.clientY - from[1]) * mm];
      const origin = raw.map((value, k) => {
        if (e.shiftKey) return Math.round(value);
        for (const how of k ? ANCHORS.y : ANCHORS.x) {
          const target = anchor(layout, lead.region, k, how), d = (((value - target) % size[k]) + size[k] * 1.5) % size[k] - size[k] / 2;
          if (Math.abs(d) < 12 * mm) return value - d;
        }
        return Math.round(value);
      });
      parts.forEach((part, i) => this.drafts.set(part.id, wrap({ ...this.drafts.get(part.id), origin: [starts[i][0] + origin[0] - starts[at][0], starts[i][1] + origin[1] - starts[at][1]] })));
      this.refresh(false);
    };
    const done = (e) => {
      for (const name of ["pointermove", "pointerup", "pointercancel"]) this.svg.removeEventListener(name, name === "pointermove" ? move : done);
      const pull = this.pull;
      this.pull = null;
      this.held = false;
      if (pull) { // разрез отпустили: дотянули до соседа или края — часть между ними исчезает
        if (pull.last?.gone) this.putSplit(pull.sheet, pull.last.squash);
        else this.refresh(true);
        return this.say(TOOL_HELP.pick);
      }
      if (!moved && found?.part && e.type === "pointerup") this.pick(found.part.id, e.shiftKey || e.ctrlKey || e.metaKey);
      else if (moved) (this.keep(), this.note(), this.say(TOOL_HELP.pick)); // сетку протянули — один шаг истории
    };
    this.svg.addEventListener("pointermove", move);
    this.svg.addEventListener("pointerup", done);
    this.svg.addEventListener("pointercancel", done);
  }

  /** Протяжка готового разреза: соседние части меняют размер, сетка на них остаётся на месте (splits.drag). */
  tug(event) {
    const { sheet, grab, start } = this.pull, upright = grab.cut !== undefined, [x, y] = this.point(event);
    const tilt = !sheet.wall.flat ? 0 : upright ? tiltOf(start, "s", start.cuts[grab.cut]) : tiltOf(start, "z", marksOf(start, grab.strip)[grab.n]); // наклон остаётся при линии
    const at = through(upright ? "s" : "z", tilt, [x - sheet.dx, y - sheet.dy], this.sizeOf(sheet));
    const value = event.shiftKey ? Math.round(at) : snap(at, this.sticky(sheet, null, upright ? 0 : 1, tilt), 10 * this.scale);
    const solo = event.ctrlKey || event.metaKey, line = upright || solo ? 1 : levelOf(start, grab.strip, marksOf(start, grab.strip)[grab.n]).length; // отметка едет всей линией; Ctrl — один отрезок
    const next = drag(start, upright ? grab : { ...grab, solo }, value, { length: sheet.wall.length, top: sheet.top, bottom: sheet.wall.bottom });
    if (upright && !next.gone && !this.solid(sheet, next.move, next.cut)) return this.say("Через проём разрез не ставится.");
    if (this.bare(sheet, next.gone ? next.squash : next.move)) return this.say(BARE); // пол: линия остаётся на последнем годном месте
    this.pull.last = next;
    sheet.split = next.move;
    this.recut(sheet);
    this.refresh(false);
    const words = wordsOf(sheet);
    this.say(next.gone ? "Отпусти — часть между разрезами исчезнет, соседняя займёт её место." : upright ? `${num(next.move.cuts[next.cut])} мм ${words.s}` : `${num(marksOf(next.move, grab.strip)[grab.n])} мм ${words.z}${line > 1 ? " · едет вся линия; Ctrl — только этот отрезок" : ""}`);
  }

  /** Колесо — масштаб вокруг курсора; двойной клик — весь чертёж. */
  zoom(event) {
    event.preventDefault();
    const [vx, vy, vw, vh] = this.view, k = event.deltaY > 0 ? 1.2 : 1 / 1.2, [fx, fy] = this.point(event);
    this.box = [fx - (fx - vx) * k, fy - (fy - vy) * k, vw * k, vh * k];
    this.draw();
  }

  click(event) {
    const el = event.target.closest("[data-tl], [data-format], [data-fit], [data-joint], [data-angle], [data-var], [data-tcdel], [data-tlean]");
    if (!el) return;
    this.calm();
    const d = el.dataset, layout = this.layout ?? this.blank();
    if (d.tl === "close") this.show(null);
    else if (d.tl === "undo") this.undo();
    else if (d.tl === "redo") this.redo();
    else if (d.tl === "apply") this.commit();
    else if (d.tl === "next") this.setStep(2);
    else if (d.tl === "back") this.setStep(1);
    else if (d.tl === "step") this.setStep(Number(d.step));
    else if (d.tl === "tileall") { for (const part of this.cuttable()) if (!this.tally(part).refused) this.tiled.add(part.id); this.byTile = true; this.refresh(false); }
    else if (d.tl === "tilenone") (this.tiled.clear(), this.refresh(false));
    else if (d.tl === "drop") this.drop();
    else if (d.tl === "lay") (this.lay(), this.refresh(true));
    else if (d.tl === "all") (this.active = [...this.parts.filter((part) => part.region && part !== this.main).map((part) => part.id), this.main.id], this.refresh(false));
    else if (d.tl === "carry") this.carry();
    else if (d.tl === "unrule") (this.rulers = [], this.rule = null, this.draw());
    else if (d.tl === "uncut") this.putSplit(this.main.sheet, null);
    else if (d.tl === "turn") this.best({ tile: [layout.tile[1], layout.tile[0]], bond: { brick: "brick-v", "brick-v": "brick" }[layout.bond] ?? "stack" });
    else if (d.format) { const format = [...this.formats, ...PLANKS].find((item) => item.id === d.format); this.best({ tile: format.tile, bond: format.bond, run: format.run }); }
    else if (d.angle) this.best({ angle: Number(d.angle) });
    else if (d.fit) { const [k, side] = d.fit.split(":").map(Number), tile = [...layout.tile]; tile[k] = side; this.best({ tile }); }
    else if (d.joint) this.set({ joint: Number(d.joint) });
    else if (d.var) this.variant(this.list[d.var]);
    else if (d.tlean) { // наклон линий пола: «направление:градусы»
      const [k, deg] = d.tlean.split(":").map(Number), sheet = this.main.sheet;
      sheet.own[k] = false; // выбрали стену — «свой угол» больше не нужен
      this.tilt(sheet, k, deg);
    } else if (d.tcdel) {
      const [dir, a, b] = d.tcdel.split(":"), sheet = this.main.sheet;
      this.putSplit(sheet, dir === "v" ? removeCut(sheet.split, Number(a)) : removeHeight(sheet.split, Number(a), Number(b)));
    }
  }

  /** Вариант из списка: главной — как есть, остальным выбранным — та же плитка и те же привязки по своим размерам. */
  variant(found) {
    if (!found) return;
    const main = this.main, { tile, bond, run, joint } = found.layout;
    for (const part of this.actives) {
      if (part === main) { this.drafts.set(part.id, found.layout); continue; }
      const next = tidy({ ...(this.drafts.get(part.id) || this.blank()), tile, bond, run, joint });
      this.drafts.set(part.id, wrap({ ...next, origin: [anchor(next, part.region, 0, found.x), anchor(next, part.region, 1, found.y)] }));
    }
    this.keep();
    this.refresh(true);
  }

  /** «Вести через угол»: на каждой следующей выбранной стене (по порядку чертежа) сетка продолжается с места, где кончилась на предыдущей. */
  carry() {
    const parts = this.actives.filter((part) => part.sheet.kind === "wall" && this.drafts.get(part.id));
    for (let i = 1; i < parts.length; i++) {
      const before = this.drafts.get(parts[i - 1].id), own = this.drafts.get(parts[i].id);
      this.drafts.set(parts[i].id, wrap({ ...own, origin: [carry(before, parts[i - 1].region, parts[i].region), own.origin[1]] }));
    }
    this.refresh(true);
  }

  /** «Снять раскладку» с выбранных частей: у части с раскладкой в сцене — снять при «Применить», у остальных — забыть черновик. */
  drop() {
    for (const part of this.actives) {
      if (this.rowOf(part.id)?.layout) this.drafts.set(part.id, false);
      else this.drafts.delete(part.id);
    }
    this.refresh(true);
  }

  /** Правка в форме или в полосе разрезов. Цифры, набранные в одном поле подряд (и цвет, пока его подбирают), — один шаг
   *  истории: серия идёт, пока из поля не вышли (change). */
  input(event) {
    const el = event.target;
    if (event.type === "input" && el.matches?.("input[type=number], input[type=color]")) {
      const key = `field:${el.id || JSON.stringify(el.dataset)}`;
      if (this.streak !== key) this.calm();
      this.streak = key;
    }
    this.edit(event);
    if (event.type === "change") this.calm();
  }

  edit(event) {
    const el = event.target, value = Number(el.value), done = event.type === "change", layout = this.layout ?? this.blank(), main = this.main;
    if (el.name === "tlTool") this.setTool(el.value);
    else if (el.id === "tlByTile") (this.byTile = el.checked, this.refresh(false));
    else if (el.dataset.tile) this.mark(el.dataset.tile, el.checked);
    else if (el.name === "tlKind") { // другая вкладка: первый формат этого вида — плитка 60×60 (на стене 60×120) или доска
      const first = el.value === "plank" ? PLANKS[0] : { tile: main.sheet.kind === "wall" ? [600, 1200] : [600, 600], bond: "stack" };
      this.best({ kind: el.value, tile: first.tile, bond: first.bond, run: first.run, joint: el.value === "plank" ? 1 : 2, angle: 0 });
    } else if (el.id === "tlA") { if (Number.isFinite(value) && el.value !== "") this.best({ angle: value }); }
    else if (el.id === "tlW" || el.id === "tlH") { if (value >= 5) this.set({ tile: el.id === "tlW" ? [value, layout.tile[1]] : [layout.tile[0], value] }); }
    else if (el.id === "tlJ") this.set({ joint: value });
    else if (el.id === "tlX" || el.id === "tlY") this.set({ origin: el.id === "tlX" ? [value, layout.origin[1]] : [layout.origin[0], value] }, false);
    else if (el.name === "tlBond") this.best({ bond: el.value });
    else if (el.id === "tlRun") this.set({ run: value });
    else if (el.id === "tlAx" || el.id === "tlAy") {
      if (!el.value) return;
      const k = el.id === "tlAx" ? 0 : 1;
      this.lay();
      for (const part of this.actives) { // каждая выбранная часть — по своим размерам
        const own = this.drafts.get(part.id), origin = [...own.origin];
        origin[k] = anchor(own, part.region, k, el.value);
        this.drafts.set(part.id, wrap({ ...own, origin }));
      }
      this.refresh(false);
    } else if (el.id === "tlGroutOn") this.set({ grout: el.checked ? $("#tlGrout").value : undefined }, false);
    else if (el.id === "tlGrout") this.set({ grout: el.value }, false);
    else if (el.dataset.skip) {
      const skip = new Set(layout.skip ?? []);
      el.checked ? skip.add(el.dataset.skip) : skip.delete(el.dataset.skip);
      this.set({ skip: [...skip] });
    } else if (el.dataset.tlown) {
      if (done) this.own(main.sheet, Number(el.dataset.tlown), el.checked);
    } else if (el.dataset.tldeg) {
      if (done) this.tilt(main.sheet, Number(el.dataset.tldeg), Math.max(-45, Math.min(45, Number.isFinite(value) ? value : 0)));
    } else if (el.dataset.ta) { // наклон готовой линии — в её плашке
      if (!done) return;
      const [dir, a, b] = el.dataset.ta.split(":");
      this.lean(main.sheet, dir === "v" ? { cut: Number(a) } : { strip: Number(a), n: Number(b), solo: true }, Math.max(-45, Math.min(45, Number.isFinite(value) ? value : 0)));
    } else if (el.dataset.tc) {
      if (!done) return;
      const [dir, a, b] = el.dataset.tc.split(":"), sheet = main.sheet;
      const next = dir === "v" ? moveCut(sheet.split, Number(a), fix(value)) : moveHeight(sheet.split, Number(a), Number(b), fix(value)); // наклон едет с линией
      const sorted = (list) => list.every((item, i) => !i || item > list[i - 1]);
      const fine = Number.isFinite(value) && this.valid(sheet, next) && (dir === "v" ? sorted(next.cuts) && this.solid(sheet, next, Number(a)) : sorted(marksOf(next, a)));
      if (fine) this.putSplit(sheet, next);
      else (this.say(this.cross(sheet, next) ?? (this.bare(sheet, next) ? BARE : "Так разрез не встаёт: слишком близко к краю или соседнему разрезу, либо в проёме.")), this.cuts());
    } else if (el.id === "tlReserve" || el.id === "tlBox" || el.id === "tlPack") {
      this.options = { ...this.options, [{ tlReserve: "reserve", tlBox: "perBox", tlPack: "packArea" }[el.id]]: Math.max(0, value || 0) };
      if (done) localStorage.setItem(STORE, JSON.stringify(this.options));
      this.refresh(false);
    }
  }

  /** «Применить»: разрезать стены, чей разрез сменился, и положить (или снять) раскладку на каждой части с черновиком —
   *  команды редактора подряд, в истории отмены от них остаётся одна запись. Части, отмеченные на шаге 2, режутся ещё и
   *  по плитке (записи tiles разреза стены). Порядок — три прохода: линии и записи частей, что уже были разрезаны по плитке
   *  (их плитки остаются при своей отделке) → раскладки на поверхности частей → записи новых частей: их плитки
   *  наследуют материал части (mat-<часть>), а не получают копию на каждую тысячу плиток. */
  commit() {
    const editor = this.editor, before = editor.history.length, active = [...this.active], text = (value) => JSON.stringify(value ?? null);
    const plans = this.parts.filter((part) => part.region && this.drafts.has(part.id)).map((part) => [part.id, this.drafts.get(part.id) || null]);
    const walls = this.sheets.filter((sheet) => !sheet.fixed).map((sheet) => { // листы, что режутся: стены и полы
      const was = editor.splits[sheet.id]?.tiles ?? [], kept = [], all = [];
      for (const part of sheet.parts) {
        if (!(this.byTile && this.tiled.has(part.id) && this.cuttable(part)) || this.tally(part).refused) continue;
        const at = this.middle(part), fresh = snapshot(this.drafts.get(part.id), at);
        const old = was.find((item) => !part.cell || part.has(item.at)); // запись этой части до окна
        const item = old && sameGrid(old, fresh) ? { ...old, at } : fresh; // сетка та же (с точностью до периода) — запись прежняя: id плиток не меняются
        all.push(item);
        if (old) kept.push(item);
      }
      const whole = (tiles) => (tiles.length ? { ...sheet.split, tiles } : sheet.split);
      return { id: sheet.id, flat: sheet.kind === "floor", first: whole(kept), last: whole(all), count: all.length };
    });
    const cuts = walls.filter((wall) => text(wall.last) !== text(editor.splits[wall.id]));
    this.show(null);
    editor.select(null);
    let done = 0;
    for (const wall of cuts) if (text(wall.first) !== text(editor.splits[wall.id]) && editor.splitWall(wall.id, wall.first, [], true)) done++;
    for (const [id, layout] of plans) {
      // Поверхности части: она сама или её плитки. Раскладку получают плитки, у которых она есть (покрашенная образцом без
      // раскладки остаётся при своём); нет ни у одной — все. Рисунок в ячейке (face) у плитки свой — по группам.
      const leaves = this.leavesOf(id).filter((leaf) => this.painter.table[leaf]), laid = leaves.filter((leaf) => this.painter.table[leaf].layout), groups = new Map();
      for (const leaf of layout ? (laid.length ? laid : leaves) : laid) {
        const face = this.painter.table[leaf].layout?.face ?? "";
        groups.set(face, [...(groups.get(face) ?? []), leaf]);
      }
      for (const [face, ids] of groups) {
        const want = layout && face ? { ...layout, face } : layout, stale = ids.filter((leaf) => text(this.painter.table[leaf].layout) !== text(want));
        if (!stale.length) continue;
        editor.commit(recolor(editor.edits, this.painter.table, this.data, stale, "object", { layout: want }));
        done++;
      }
    }
    for (const wall of cuts) if (text(wall.last) !== text(editor.splits[wall.id]) && editor.splitWall(wall.id, wall.last, [], true)) done++;
    if (editor.history.length > before + 1) editor.history.splice(before + 1); // одна запись: состояние до первой команды
    editor.select(active.filter((id) => id in this.data.objects));
    const laid = plans.filter(([, layout]) => layout), parts = walls.reduce((sum, wall) => sum + wall.count, 0), tiles = Object.values(this.data.tiles).reduce((sum, ids) => sum + ids.length, 0);
    this.toast?.(!done ? "Раскладка: изменений нет" : `${laid.length === 1 ? `Раскладка: ${caption(laid[0][1])}` : laid.length ? `Раскладка положена на части: ${laid.length}` : "Раскладка снята"}${cuts.length ? ` · разрезано: ${[["стен", cuts.filter((wall) => !wall.flat).length], ["полов", cuts.filter((wall) => wall.flat).length]].filter(([, n]) => n).map(([word, n]) => `${word} ${n}`).join(", ")}` : ""}`
      + `${parts ? ` · по плитке — частей ${parts}, ${plates(tiles)}` : ""} · Ctrl+Z — отменить`);
  }
}

/** «104 плитки». */
const plates = (count) => `${count} ${count % 10 === 1 && count % 100 !== 11 ? "плитка" : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? "плитки" : "плиток"}`;

/** Подпись линейки: длина; у косой — ещё ход по ширине и по высоте. */
const span = (a, b) => {
  const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
  return `${num(Math.hypot(dx, dy))} мм${dx > 0.5 && dy > 0.5 ? ` (↔ ${num(dx)}, ↕ ${num(dy)})` : ""}`;
};
const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
