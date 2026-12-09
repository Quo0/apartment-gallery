// Лента «Материалы» под сценой: шапка в одну строку — вкладки по назначению (Полы, Стены…), выпадашки «Источник» и
// «Группа» со счётчиками, раскладка пола, поиск; ниже сетка образцов и карточка выбранного образца. Отбор — library.js.
// Клик по образцу — примерка (editor.tryOn): выделенное показывает образец, но правки и история прежние; «Применить» в
// карточке — одна команда отмены. Галочка «Применять сразу» — прежнее поведение: клик красит (editor.apply).
// Миниатюры — web/3d/lib/<рисунок>.jpg (тон) и <рисунок>-rgb.jpg (вставки), их пишет pipeline/textures.py; цвет образца
// кладёт CSS: цвет × тон, поверх — вставки. Что выбрано в ленте, открыта ли она, где стоит и какого размера, помнит браузер.
// Лента стоит снизу, слева или справа от сцены (кнопки в шапке, main[data-drawer]); внутренний край тянется — до половины
// сцены (CSS max-height / max-width: 50 %). Размер — --drawer-h снизу и --drawer-w сбоку, null — по умолчанию из CSS.
// Снизу карточка — колонкой справа от сетки, сбоку — под сеткой и сворачивается до строки «название · Применить».
import { norm, targets } from "./edits.js";
import { LAYOUTS, TABS, caption, describe, details, groups, patternOf, priceText, propsOf, select, sources, tabFor } from "./library.js";
import { isGrey } from "./tiles.js";

const KEY = "apartment-3d-catalog";
const DOCKS = [["bottom", "Снизу"], ["left", "Слева"], ["right", "Справа"]];
const MIN = { height: 200, width: 300 }; // px; сверху — половина сцены
const STEP = 16; // px на нажатие стрелки
const LONG = 12; // строк в выпадашке, с которых в ней появляется поле поиска
// стрелки «больше» и «меньше»: больше — та, что от внешнего края ленты
const ARROWS = { bottom: ["ArrowUp", "ArrowDown"], left: ["ArrowRight", "ArrowLeft"], right: ["ArrowLeft", "ArrowRight"] };
const DROPS = { tab: "Вкладка", source: "Источник", group: "Группа" };
const esc = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="../icons.svg#i-${name}"/></svg>`;
const chips = (items, key, current) => items.map(([id, label]) => `<button data-${key}="${esc(id)}" aria-pressed="${id === current}">${esc(label)}</button>`).join("");
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
const SCOPES = { object: "выделенное", room: "в комнате", all: "везде" };

const made = new Map(); // src|цвет|gain → data URL собранного рисунка

/** Рисунок со вставками в одну картинку: цвет × альфа × gain + RGB — формула сцены (materials.js), в sRGB, как миниатюры.
 *  Через WebGL: 2D-холст умножает RGB на альфу при загрузке, и цвет под нулевой альфой (тон 0) пропал бы. */
function composite(src, color, gain) {
  const key = `${src}|${color}|${gain}`;
  if (!made.has(key)) made.set(key, new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = reject;
    image.onload = () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth, height: image.naturalHeight });
      const gl = canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true });
      if (!gl) return reject(new Error("нет WebGL"));
      const shader = (type, text) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, text);
        gl.compileShader(sh);
        return sh;
      };
      const program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 uv; void main() { uv = vec2(p.x, -p.y) * .5 + .5; gl_Position = vec4(p, 0., 1.); }"));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, "precision mediump float; varying vec2 uv; uniform sampler2D t; uniform vec3 c; uniform float g;"
        + " void main() { vec4 s = texture2D(t, uv); gl_FragColor = vec4(min(c * s.a * g + s.rgb, 1.), 1.); }"));
      gl.linkProgram(program);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
      gl.uniform3fv(gl.getUniformLocation(program, "c"), [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255));
      gl.uniform1f(gl.getUniformLocation(program, "g"), gain);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      resolve(canvas.toDataURL("image/jpeg", 0.92));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
    image.src = src;
  }));
  return made.get(key);
}

export class Catalog {
  /** root — элемент ленты; entries — library.buildLibrary; editor — чем красить и примерять; toast — короткая подсказка
   *  поверх сцены; own — свои материалы (own.js): кнопка «+» и «изменить» у своего образца. */
  constructor({ root, entries, data, editor, toast, own }) {
    Object.assign(this, { root, entries, data, editor, toast, own });
    this.byId = new Map(entries.map((entry) => [entry.id, entry]));
    this.state = { tab: "all", source: "", group: "", layout: "parquet", text: "", open: false, dock: "bottom", height: null, width: null, instant: false, card: true };
    try {
      Object.assign(this.state, JSON.parse(localStorage.getItem(KEY) ?? "{}"));
    } catch { /* закрытое хранилище: лента просто не запомнится */ }
    if (!DOCKS.some(([id]) => id === this.state.dock)) this.state.dock = "bottom";
    this.state.tab = "all"; // вкладка по умолчанию — «Все»: при открытии страницы и при выборе поверхности она не меняется
    for (const key of ["height", "width"]) if (!(Number.isFinite(this.state[key]) && this.state[key] > 0)) this.state[key] = null;
    this.chosen = null; // образец, выбранный кликом: его показывает карточка
    this.trying = null; // id образца, который сейчас примерен на выделенное (editor.trial)
    this.drop = null; // открытая выпадашка: { kind, button }
    root.innerHTML = `
      <div class="lib-bar">
        <div class="lib-tabs" role="tablist">${TABS.map(([id, label]) => `<button role="tab" data-tab="${id}">${label}</button>`).join("")}</div>
        ${Object.entries(DROPS).map(([kind, label]) => `<button class="lib-drop" data-drop="${kind}" aria-haspopup="listbox" aria-expanded="false" title="${label}">`
          + `<span data-drop-label></span><small data-drop-count></small>${icon("chevron-down")}</button>`).join("")}
        <div class="lib-chips" id="libLayouts"></div>
        <input type="search" id="libFind" placeholder="Код или название: H3157, RAL 7016, виченца" autocomplete="off">
        ${own ? `<button class="btn btn-icon btn-quiet" data-lib="own" title="Свой материал: фото плитки, ткани, панели — рисунком на поверхность" aria-label="Свой материал">${icon("plus")}</button>` : ""}
        <div class="lib-dock" role="group" aria-label="Где лента">${DOCKS.map(([id, label]) => `<button class="btn btn-icon btn-quiet" data-dock="${id}" aria-pressed="false" `
          + `aria-label="${label}" title="${label}">${icon(`panel-${id}`)}</button>`).join("")}</div>
        <button class="lib-close" data-lib="close" title="Свернуть ленту">✕</button>
      </div>
      <div class="lib-body">
        <div class="lib-grid" id="libGrid"></div>
        <div class="lib-card-pane" id="libCard" role="region" aria-label="Образец"></div>
      </div>
      <div class="lib-pop" id="libPop" role="listbox" data-esc-own hidden></div>
      <div class="lib-grip" role="separator" aria-label="Размер ленты" tabindex="0"></div>`;
    this.$ = (selector) => root.querySelector(selector);
    this.$("#libFind").value = this.state.text;
    this.bindGrip(this.$(".lib-grip"));
    this.bindPop(this.$("#libPop"));
    root.addEventListener("click", (event) => this.click(event));
    root.addEventListener("dblclick", (event) => {
      const el = event.target.closest("[data-entry]");
      if (el) this.pick(this.byId.get(el.dataset.entry), true); // двойной клик — сразу «Применить»
    });
    root.addEventListener("change", (event) => event.target.dataset.lib === "instant" && this.set({ instant: event.target.checked }, false));
    root.addEventListener("input", (event) => {
      if (event.target.id !== "libFind") return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.set({ text: event.target.value, group: "" }), 150);
    });
    // охват в карточке поверхности: «Применить» покрасит другое число поверхностей
    document.addEventListener("change", (event) => event.target.name === "scope" && this.renderCard());
    document.addEventListener("click", (event) => event.target.closest("[data-ed=library]") && this.toggle());
    editor.onTrial = (trial) => {
      if (!trial) this.trying = null;
      this.mark();
      this.renderCard();
    };
    this.show();
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch { /* то же */ }
  }

  /** Поменять выбор ленты; again = false — только запомнить (галочка, свёрнутая карточка: сетка та же). */
  set(change, again = true) {
    Object.assign(this.state, change);
    this.save();
    this.closeDrop();
    if (!again) return this.renderCard();
    this.render();
    if (this.trying && ("tab" in change || "layout" in change)) this.retry(); // у дерева на «Полах» рисунок другой
  }

  toggle(open = !this.state.open) {
    this.state.open = open;
    this.save();
    if (!open) {
      this.closeDrop();
      this.editor.dropTrial(); // примерка живёт, пока лента открыта
    }
    this.show();
  }

  show() {
    this.root.hidden = !this.state.open;
    for (const button of document.querySelectorAll("[data-ed=library]")) button.classList.toggle("on", this.state.open);
    this.layout();
    this.render();
  }

  /** Где лента и какого размера: main[data-drawer] — раскладку, переменные у ленты — размер; кнопки и ручка — в лад. */
  layout() {
    const { dock } = this.state, grip = this.$(".lib-grip");
    this.root.parentElement.dataset.drawer = dock;
    for (const [name, px] of [["--drawer-h", this.state.height], ["--drawer-w", this.state.width]]) {
      if (px) this.root.style.setProperty(name, `${px}px`);
      else this.root.style.removeProperty(name);
    }
    for (const button of this.root.querySelectorAll("[data-dock]")) button.setAttribute("aria-pressed", String(button.dataset.dock === dock));
    grip.setAttribute("aria-orientation", dock === "bottom" ? "horizontal" : "vertical");
    if (this.root.hidden) return;
    const { min, max } = this.limits();
    grip.setAttribute("aria-valuemin", String(Math.min(min, max)));
    grip.setAttribute("aria-valuemax", String(max));
    grip.setAttribute("aria-valuenow", String(Math.round(this.size())));
  }

  /** Что тянет ручка: снизу — высоту, сбоку — ширину; пределы — от MIN до половины main. */
  limits() {
    const key = this.state.dock === "bottom" ? "height" : "width";
    return { key, min: MIN[key], max: Math.floor(this.root.parentElement.getBoundingClientRect()[key] / 2) };
  }

  size() {
    return this.root.getBoundingClientRect()[this.limits().key];
  }

  /** Новый размер, px, в пределах; save = false — пока тянут: записать один раз, когда отпустят. */
  resize(px, save = true) {
    const { key, min, max } = this.limits();
    this.state[key] = Math.round(Math.max(min, Math.min(max, px)));
    this.layout();
    if (save) this.save();
  }

  /** Ручка на внутреннем крае: тянуть мышью, стрелки ±STEP, двойной клик — размер по умолчанию. */
  bindGrip(grip) {
    grip.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault(); // без выделения текста по ходу — но и без фокуса: его ставим сами, чтобы после клика работали стрелки
      grip.focus();
      grip.setPointerCapture(event.pointerId);
      grip.classList.add("drag");
      const { dock } = this.state, start = this.size(), x0 = event.clientX, y0 = event.clientY;
      const move = (e) => this.resize(start + (dock === "bottom" ? y0 - e.clientY : dock === "left" ? e.clientX - x0 : x0 - e.clientX), false);
      grip.addEventListener("pointermove", move);
      grip.addEventListener("lostpointercapture", () => { // и отпустили, и браузер отнял указатель
        grip.removeEventListener("pointermove", move);
        grip.classList.remove("drag");
        this.save();
      }, { once: true });
    });
    grip.addEventListener("dblclick", () => {
      this.state[this.limits().key] = null;
      this.layout();
      this.save();
    });
    grip.addEventListener("keydown", (event) => {
      const sign = [1, -1][ARROWS[this.state.dock].indexOf(event.key)];
      if (!sign) return;
      event.preventDefault();
      this.resize(this.size() + sign * STEP);
    });
    new ResizeObserver(() => this.layout()).observe(this.root.parentElement); // предел — половина main: окно, панель раздела
  }

  dock(dock) {
    this.state.dock = dock;
    this.save();
    this.closeDrop();
    this.layout();
  }

  /** Выбрана поверхность: вкладка остаётся (по умолчанию «Все» — решение пользователя 2026-12-08), меняются раскладка
   *  пола (на «Все» она есть, когда выбран пол), отметки и карточка. */
  follow() {
    if (this.root.hidden) return;
    this.layouts();
    this.mark();
    this.renderCard();
  }

  /** Вкладка, по которой образец выбирает рисунок: выбранная, а на «Все» — вкладка выделенной поверхности (library.tabFor):
   *  дерево на полу — ёлочкой или палубой, как на «Полах». */
  get place() {
    const id = this.state.tab === "all" && this.editor.selected;
    return id ? tabFor(this.data.objects[id].kind, this.editor.table[id].pattern) : this.state.tab;
  }

  /** Ёлочка / палуба — на «Полах» и на «Все» при выбранном поле. */
  layouts() {
    this.$("#libLayouts").innerHTML = this.place === "floors" ? chips(LAYOUTS.filter(([id]) => id !== "board"), "layout", this.state.layout) : "";
  }

  /** Образцы сменились (свой материал добавлен, правлен, удалён): entries — тот же массив, перестроен на месте. */
  refresh() {
    this.byId = new Map(this.entries.map((entry) => [entry.id, entry]));
    if (this.chosen) this.chosen = this.byId.get(this.chosen.id) ?? null;
    this.render();
  }

  /** Строки выпадашки: [id, подпись, число образцов]; первая — «все». */
  options(kind) {
    const { tab, source, text } = this.state;
    if (kind === "tab") return TABS.map(([id, label]) => [id, label, select(this.entries, { tab: id, text }).length]);
    if (kind === "source") {
      const count = (id) => select(this.entries, { tab, source: id, text }).length;
      return [["", "Все источники", count("")], ...sources(this.entries, tab).map(([id, label]) => [id, label, count(id)]).filter(([, , n]) => n || !text)];
    }
    const base = select(this.entries, { tab, source, text }), names = groups(base);
    return [["", "Все группы", base.length], ...names.map((name) => [name, name, base.filter((entry) => entry.group === name).length])];
  }

  render() {
    if (this.root.hidden) return;
    const { tab, layout, text } = this.state;
    for (const button of this.root.querySelectorAll("[data-tab]")) button.setAttribute("aria-selected", String(button.dataset.tab === tab));
    if (!sources(this.entries, tab).some(([id]) => id === this.state.source)) this.state.source = "";
    this.layouts();
    const base = select(this.entries, { tab, source: this.state.source, text });
    const names = groups(base);
    if (!names.includes(this.state.group)) this.state.group = "";
    // выпадашки: текущее значение и сколько в нём образцов; группа одна — выпадашки групп нет
    for (const kind of Object.keys(DROPS)) {
      const button = this.$(`[data-drop=${kind}]`), list = this.options(kind), [, label, count] = list.find(([id]) => id === this.state[kind]) ?? list[0];
      button.querySelector("[data-drop-label]").textContent = label;
      button.querySelector("[data-drop-count]").textContent = kind === "tab" ? "" : count;
      button.classList.toggle("set", kind !== "tab" && this.state[kind] !== "");
      if (kind === "group") button.hidden = names.length < 2;
    }
    const sections = (this.state.group ? [this.state.group] : names).map((name) => {
      const items = base.filter((entry) => entry.group === name);
      const cards = items.filter((entry) => patternOf(entry, tab, layout)).map((entry) => this.card(entry)).join("");
      const swatches = items.filter((entry) => !patternOf(entry, tab, layout)).map((entry) => this.chip(entry)).join("");
      return `<section><h4>${esc(name)} <small>${items.length}</small></h4>${cards && `<div class="lib-cards">${cards}</div>`}${swatches && `<div class="lib-swatches">${swatches}</div>`}</section>`;
    });
    this.$("#libGrid").innerHTML = sections.join("") || '<p class="sum">Ничего не нашлось.</p>';
    this.$("#libGrid").scrollTop = 0;
    this.mark();
    this.renderCard();
  }

  /** Фон миниатюры образца: с рисунком — цвет × тон рисунка, поверх — его вставки; без рисунка — цвет. */
  thumb(entry, tab = this.state.tab) {
    const pattern = patternOf(entry, tab, this.state.layout);
    if (!pattern) return `background:${entry.color}`;
    const { inserts, thumb } = this.data.patterns[pattern] ?? {};
    const tone = thumb ?? `lib/${pattern}.jpg`; // миниатюра: библиотеки — web/3d/lib/, объекта — o/<id>/lib/, своего материала — data URL
    return `background-color:${entry.color};background-image:${inserts ? `url('${tone.replace(/\.jpg$/, "-rgb.jpg")}'),` : ""}url('${tone}');`
      + `background-blend-mode:${inserts ? "screen,multiply" : "multiply"}`;
  }

  /** Образец с рисунком. Образец без цвета (профиль 3D-покрытия) отмечается на поверхности любого цвета. */
  card(entry) {
    const pattern = patternOf(entry, this.state.tab, this.state.layout);
    return `<button class="lib-card" data-entry="${esc(entry.id)}" data-key="${esc(`${pattern}|${entry.props.color ?? ""}`)}" title="${esc([caption(entry), priceText(entry.price)].filter(Boolean).join(" · "))}">`
      + `<span class="lib-thumb" style="${this.thumb(entry)}"></span><span class="lib-name">${esc(entry.code ? `${entry.code} ${entry.title}` : entry.title)}</span></button>`;
  }

  chip(entry) {
    return `<button class="lib-chip" data-entry="${esc(entry.id)}" data-key="${entry.color}" title="${esc(caption(entry) || entry.color)}" style="background:${entry.color}"></button>`;
  }

  click(event) {
    const el = event.target.closest("[data-tab], [data-layout], [data-entry], [data-lib], [data-dock], [data-own], [data-drop], [data-choose]");
    if (!el) return;
    const lib = el.dataset.lib;
    if (lib === "close") return this.toggle(false);
    if (lib === "own") return this.own.open();
    if (lib === "apply") return this.apply();
    if (lib === "try") return this.pick(this.chosen);
    if (lib === "drop") return this.editor.dropTrial();
    if (lib === "fold") return this.set({ card: !this.state.card }, false);
    if (lib === "zoom") return this.zoom(this.$("#libCard").entry);
    if (lib) return;
    if (el.dataset.own) return this.own.open(this.own.list.find((r) => r.id === el.dataset.own));
    if (el.dataset.dock) return this.dock(el.dataset.dock);
    if (el.dataset.drop) return this.drop?.button === el ? this.closeDrop() : this.openDrop(el.dataset.drop, el);
    if (el.dataset.choose) {
      const [, kind, id] = el.dataset.choose.match(/^(\w+):(.*)$/s);
      return this.set({ [kind]: id, ...(kind === "group" ? {} : { group: "" }) });
    }
    if (el.dataset.entry) return this.pick(this.byId.get(el.dataset.entry));
    const key = ["tab", "layout"].find((name) => name in el.dataset);
    this.set({ [key]: el.dataset[key], ...(key === "tab" ? { group: "" } : {}) });
  }

  /** Клик по образцу: в карточку; при «Применять сразу» (или now) — покрасить выделенное в текущем охвате, иначе примерить. */
  pick(entry, now = false) {
    if (!entry) return;
    this.chosen = entry;
    const props = propsOf(entry, this.place, this.state.layout);
    if (!this.editor.selected) {
      this.renderCard();
      if (this.state.instant || now) this.toast("Сначала выбери поверхность: клик по сцене");
      return;
    }
    if (this.state.instant || now) {
      this.editor.dropTrial(false);
      this.editor.apply(props);
      return this.renderCard();
    }
    this.trying = entry.id;
    this.editor.tryOn(props); // карточку и отметку перерисует onTrial
  }

  /** Примерка под новые вкладку и раскладку пола: рисунок дерева на «Полах» — ёлочка или палуба. */
  retry() {
    const entry = this.byId.get(this.trying);
    if (entry && this.editor.trial) this.editor.tryOn(propsOf(entry, this.place, this.state.layout));
  }

  /** «Применить»: примерка — в правки одной командой; не примерено (выделение сменилось) — покрасить выбранным образцом. */
  apply() {
    if (!this.chosen || !this.editor.selected) return;
    if (this.trying === this.chosen.id && this.editor.applyTrial()) return;
    this.pick(this.chosen, true);
  }

  /** Карточка образца: выбранный кликом, иначе тот, которым покрашена выделенная поверхность; данные каталога, цена,
   *  ссылка; ниже — «Применить» с охватом и «Применять сразу». */
  renderCard() {
    if (this.root.hidden) return;
    const pane = this.$("#libCard"), editor = this.editor, picked = editor.picked;
    const look = editor.selected && editor.table[editor.selected];
    const current = !this.chosen && look ? describe(this.entries, look) : null, entry = this.chosen ?? current;
    const trying = Boolean(entry && this.trying === entry.id && editor.trial);
    pane.classList.toggle("folded", !this.state.card);
    const count = picked.length ? targets(editor.table, this.data, picked, editor.scope).reduce((sum, { ids }) => sum + ids.length, 0) : 0;
    const whom = picked.length > 1 ? `выделенное (${picked.length})` : picked.length ? this.data.objects[editor.selected].label : "";
    const status = !picked.length ? "Сначала выбери поверхность: клик по сцене"
      : trying ? `Примерка: ${whom} · Esc — снять`
      : current ? `Сейчас на поверхности: ${whom}`
      : entry ? `Выбрано: ${whom}` : "";
    const scope = `${SCOPES[editor.scope]}: ${count} ${plural(count, "поверхность", "поверхности", "поверхностей")}`;
    const buttons = !entry || current ? ""
      : `<button class="btn btn-primary" data-lib="apply" ${picked.length ? "" : "disabled"} title="Покрасить: ${esc(scope)} — одна запись отмены">${icon("check")}<span>Применить</span></button>`
        + (trying ? '<button class="btn" data-lib="drop" title="Снять примерку — Esc">Снять</button>'
          : picked.length ? '<button class="btn" data-lib="try" title="Показать на выделенном, не меняя правок">Примерить</button>' : "");
    const instant = `<label class="lc-instant" title="Клик по образцу сразу красит выделенное — каждая проба в истории отмены">`
      + `<input type="checkbox" class="check" data-lib="instant" ${this.state.instant ? "checked" : ""}> Применять сразу</label>`;
    if (!entry) {
      pane.innerHTML = `<p class="sum lc-empty">${picked.length ? "Клик по образцу — примерить на выделенное: видно в сцене, но не в правках. «Применить» — оставить."
        : "Выбери поверхность в сцене, потом образец: клик — примерить, «Применить» — оставить."}</p><div class="lc-act">${instant}</div>`;
      return;
    }
    pane.entry = entry; // для «Посмотреть крупно»
    const price = priceText(entry.price);
    const rows = details(entry).map(([label, value]) => `<dt>${esc(label)}</dt><dd>${/^#[0-9a-f]{6}$/i.test(value) ? `<span class="dot" style="background:${value}"></span>` : ""}${esc(value)}</dd>`).join("");
    const links = [entry.link && `<a href="${esc(entry.link)}" target="_blank" rel="noopener">источник ↗</a>`,
      entry.source === "own" && this.own && `<button class="lib-link" data-own="${esc(entry.layouts.board)}">изменить</button>`].filter(Boolean).join(" · ");
    pane.innerHTML = `<div class="lc-head">
        ${patternOf(entry, this.place, this.state.layout) ? `<button class="lc-thumb" data-lib="zoom" style="${this.thumb(entry, this.place)}" title="Посмотреть крупно" aria-label="Посмотреть крупно"></button>`
          : `<span class="lc-thumb" style="${this.thumb(entry)}"></span>`}
        <div class="lc-title"><b>${esc(caption(entry) || entry.color)}</b>${entry.note ? `<small>${esc(entry.note)}</small>` : ""}
          ${price ? `<span class="lc-price" title="${esc(entry.price.date ? `Цена с сайта на ${entry.price.date}` : "Цена с сайта")}">${esc(price)}</span>` : ""}</div>
        <button class="lc-fold btn btn-icon btn-quiet" data-lib="fold" aria-expanded="${this.state.card}" title="${this.state.card ? "Свернуть карточку" : "Развернуть карточку"}">${icon("chevron-down")}</button>
      </div>
      <div class="lc-body"><dl class="lc-rows">${rows}</dl>${links ? `<p class="lc-links">${links}</p>` : ""}</div>
      <div class="lc-act">
        ${status ? `<p class="lc-status${trying ? " on" : ""}">${esc(status)}</p>` : ""}
        ${buttons ? `<div class="lc-btns">${buttons}</div><p class="lc-scope" title="Охват — в карточке поверхности">Охват — ${esc(scope)}</p>` : ""}
        ${instant}
      </div>`;
  }

  /** «Посмотреть крупно»: рисунок образца поверх страницы в настоящих пропорциях — один период рисунка («Плитка»)
   *  или повтором 3×3 («Повтор», у рисунка без зеркального повтора). Рисунок библиотеки — полный JPEG тона × цвет образца
   *  × gain (CSS, как миниатюра); рисунок со вставками (PNG: тон в альфе, цвет в RGB) — собирается из полного рисунка
   *  (composite), пока он грузится — миниатюра. Esc, ✕ или клик мимо — закрыть. */
  zoom(entry, repeat = false) {
    const pattern = entry && patternOf(entry, this.place, this.state.layout);
    if (!pattern) return;
    const meta = this.data.patterns[pattern] ?? {}, [w, h] = meta.size ?? [600, 600], full = isGrey(meta) && !meta.inserts && meta.src;
    let box = document.querySelector("#libZoom");
    if (!box) {
      box = Object.assign(document.createElement("dialog"), { id: "libZoom", className: "lib-zoom" });
      box.dataset.escOwn = ""; // Esc закрывает окно, а не примерку и не выделение
      box.innerHTML = `<div class="lz-head"><b></b><a class="lz-link" target="_blank" rel="noopener" hidden>источник ↗</a><div class="lz-modes" role="group"><button data-lz="one">Плитка</button><button data-lz="repeat">Повтор 3×3</button></div>`
        + `<button class="btn btn-icon btn-quiet" data-lz="close" title="Закрыть — Esc" aria-label="Закрыть">${icon("x")}</button></div>`
        + `<div class="lz-view"></div><p class="lz-note"></p>`;
      box.addEventListener("click", (event) => {
        const act = event.target.closest("[data-lz]")?.dataset.lz;
        if (event.target === box || act === "close") box.close();
        else if (act) this.zoom(box.entry, act === "repeat");
      });
      document.body.append(box);
    }
    box.entry = entry;
    repeat &&= !meta.mirror && !meta.anchor;
    const scale = Math.min(innerWidth * 0.86 / w, innerHeight * 0.72 / h), view = box.querySelector(".lz-view");
    const style = full ? `background-color:${entry.color};background-image:url('${full}');background-blend-mode:multiply;filter:brightness(${meta.gain ?? 1})` : this.thumb(entry, this.place);
    const size = `width:${Math.round(w * scale)}px;height:${Math.round(h * scale)}px;`
      + `background-size:${repeat ? "33.334% 33.334%" : "100% 100%"};background-repeat:${repeat ? "repeat" : "no-repeat"}`;
    view.style.cssText = `${style};${size}`;
    if (!full && meta.src) {
      const key = `${pattern}|${entry.color}`;
      box.key = key;
      composite(meta.src, entry.color, meta.gain ?? 1).then((url) => box.key === key && box.open && (view.style.cssText = `background-image:url('${url}');${size}`)).catch(() => {});
    }
    box.querySelector(".lz-head b").textContent = caption(entry) || entry.color;
    const link = box.querySelector(".lz-link");
    link.hidden = !entry.link;
    if (entry.link) link.href = entry.link;
    else link.removeAttribute("href");
    for (const button of box.querySelectorAll(".lz-modes button")) button.setAttribute("aria-pressed", String((button.dataset.lz === "repeat") === repeat));
    box.querySelector(".lz-modes").hidden = Boolean(meta.mirror || meta.anchor);
    const mm = (v) => new Intl.NumberFormat("ru-RU").format(v);
    box.querySelector(".lz-note").textContent = `${repeat ? `3 × 3 периода, ${mm(w * 3)} × ${mm(h * 3)} мм` : `Период рисунка ${mm(w)} × ${mm(h)} мм`}`
      + (entry.size ? ` · плитка ${entry.size.map(mm).join(" × ")} мм` : "");
    if (!box.open) box.showModal();
  }

  /** Отметить образцы, которыми покрашена выделенная поверхность (без примерки), и примеряемый. */
  mark() {
    if (this.root.hidden) return;
    for (const el of this.root.querySelectorAll(".lib-grid :is(.on, .trying)")) el.classList.remove("on", "trying");
    if (this.trying && this.editor.trial) for (const el of this.root.querySelectorAll(`.lib-grid [data-entry="${CSS.escape(this.trying)}"]`)) el.classList.add("trying");
    const look = this.editor.selected && this.editor.table[this.editor.selected];
    if (!look) return;
    const card = (color) => `.lib-card[data-key="${CSS.escape(`${look.pattern}|${color}`)}"]`, swatches = `.lib-chip[data-key="${look.color}"]`;
    for (const el of this.root.querySelectorAll(`${card(look.color)}, ${card("")}, ${swatches}`)) el.classList.add("on");
    // дерево на полу ёлочкой, а в сетке («Все») — плитой: образец тот же
    for (const el of this.root.querySelectorAll(".lib-card:not(.on)")) {
      const entry = this.byId.get(el.dataset.entry);
      if (entry?.layouts && Object.values(entry.layouts).includes(look.pattern) && (entry.props.color ?? look.color) === look.color) el.classList.add("on");
    }
  }

  /** Выпадашка: список строк «подпись · число» под кнопкой (над ней, если внизу тесно); длинный — с полем поиска. */
  openDrop(kind, button) {
    this.closeDrop();
    const pop = this.$("#libPop"), list = this.options(kind), current = this.state[kind];
    pop.innerHTML = (list.length > LONG ? `<input type="search" class="lib-pop-find" placeholder="Найти: ${esc(DROPS[kind].toLowerCase())}" autocomplete="off">` : "")
      + `<div class="lib-pop-list">${list.map(([id, label, count]) => `<button class="go" role="option" data-choose="${kind}:${esc(id)}" aria-selected="${id === current}" data-text="${esc(norm(label))}">`
        + `<span>${esc(label)}</span><small>${count}</small></button>`).join("")}</div>`;
    pop.hidden = false;
    const rect = button.getBoundingClientRect(), below = innerHeight - rect.bottom - 12, above = rect.top - 12, down = below >= 240 || below >= above;
    Object.assign(pop.style, { left: `${Math.max(8, Math.min(rect.left, innerWidth - pop.offsetWidth - 8))}px`, minWidth: `${Math.max(rect.width, 200)}px`,
      maxHeight: `${Math.min(420, down ? below : above)}px`, top: down ? `${rect.bottom + 4}px` : "", bottom: down ? "" : `${innerHeight - rect.top + 4}px` });
    button.setAttribute("aria-expanded", "true");
    this.drop = { kind, button };
    (pop.querySelector(".lib-pop-find") ?? pop.querySelector('[aria-selected="true"]') ?? pop.querySelector(".go"))?.focus();
    pop.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }

  closeDrop(focus = false) {
    if (!this.drop) return;
    const { button } = this.drop;
    this.drop = null;
    this.$("#libPop").hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (focus) button.focus();
  }

  /** Поиск в выпадашке, стрелки ↑/↓ по строкам, Enter — первая видимая из поля, Esc — закрыть; клик мимо — закрыть. */
  bindPop(pop) {
    const rows = () => [...pop.querySelectorAll(".go:not([hidden])")];
    pop.addEventListener("input", (event) => {
      const words = norm(event.target.value).split(" ").filter(Boolean);
      for (const row of pop.querySelectorAll(".go")) row.hidden = !words.every((word) => row.dataset.text.includes(word));
    });
    pop.addEventListener("keydown", (event) => {
      const list = rows(), at = list.indexOf(document.activeElement);
      if (event.key === "Escape") {
        event.preventDefault();
        return this.closeDrop(true);
      }
      if (event.key === "Enter" && event.target.matches("input")) return void list[0]?.click();
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      if (at < 0 && step < 0) return pop.querySelector("input")?.focus();
      (list[Math.max(0, Math.min(list.length - 1, at + step))] ?? pop.querySelector("input"))?.focus();
    });
    document.addEventListener("pointerdown", (event) => {
      if (this.drop && !pop.contains(event.target) && event.target.closest("[data-drop]") !== this.drop.button) this.closeDrop();
    }, true);
    addEventListener("resize", () => this.closeDrop());
  }
}
