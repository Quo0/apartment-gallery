// Лента «Материалы» под сценой: вкладки по назначению (Полы, Стены…), источники (Квартира, Egger, RAL, NCS), группы,
// раскладка пола, поиск, сетка образцов. Отбор — library.js; клик по образцу красит выбранную поверхность (editor.apply).
// Миниатюры — web/3d/lib/<рисунок>.jpg (тон) и <рисунок>-rgb.jpg (вставки), их пишет pipeline/textures.py; цвет образца
// кладёт CSS: цвет × тон, поверх — вставки. Что выбрано в ленте, открыта ли она, где стоит и какого размера, помнит браузер.
// Лента стоит снизу, слева или справа от сцены (кнопки в шапке, main[data-drawer]); внутренний край тянется — до половины
// сцены (CSS max-height / max-width: 50 %). Размер — --drawer-h снизу и --drawer-w сбоку, null — по умолчанию из CSS.
import { LAYOUTS, TABS, caption, groups, patternOf, propsOf, select, sources, tabFor } from "./library.js";

const KEY = "apartment-3d-catalog";
const DOCKS = [["bottom", "Снизу"], ["left", "Слева"], ["right", "Справа"]];
const MIN = { height: 200, width: 300 }; // px; сверху — половина сцены
const STEP = 16; // px на нажатие стрелки
// стрелки «больше» и «меньше»: больше — та, что от внешнего края ленты
const ARROWS = { bottom: ["ArrowUp", "ArrowDown"], left: ["ArrowRight", "ArrowLeft"], right: ["ArrowLeft", "ArrowRight"] };
const esc = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const chips = (items, key, current) => items.map(([id, label]) => `<button data-${key}="${esc(id)}" aria-pressed="${id === current}">${esc(label)}</button>`).join("");

export class Catalog {
  /** root — элемент ленты; entries — library.buildLibrary; editor — чем красить; toast — короткая подсказка поверх сцены;
   *  own — свои материалы (own.js): кнопка «+ Свой материал» и «изменить» у своего образца. */
  constructor({ root, entries, data, editor, toast, own }) {
    Object.assign(this, { root, entries, data, editor, toast, own });
    this.byId = new Map(entries.map((entry) => [entry.id, entry]));
    this.state = { tab: "all", source: "", group: "", layout: "parquet", text: "", open: false, dock: "bottom", height: null, width: null };
    try {
      Object.assign(this.state, JSON.parse(localStorage.getItem(KEY) ?? "{}"));
    } catch { /* закрытое хранилище: лента просто не запомнится */ }
    if (!DOCKS.some(([id]) => id === this.state.dock)) this.state.dock = "bottom";
    for (const key of ["height", "width"]) if (!(Number.isFinite(this.state[key]) && this.state[key] > 0)) this.state[key] = null;
    this.current = null; // образец, показанный в строке под сеткой, когда указатель не над сеткой
    root.innerHTML = `
      <div class="lib-bar">
        <div class="lib-tabs" role="tablist">${TABS.map(([id, label]) => `<button role="tab" data-tab="${id}">${label}</button>`).join("")}</div>
        <input type="search" id="libFind" placeholder="Код или название: H3157, RAL 7016, виченца" autocomplete="off">
        <div class="lib-dock" role="group" aria-label="Где лента">${DOCKS.map(([id, label]) => `<button class="btn btn-icon btn-quiet" data-dock="${id}" aria-pressed="false" `
          + `aria-label="${label}" title="${label}"><svg class="i" aria-hidden="true"><use href="../icons.svg#i-panel-${id}"/></svg></button>`).join("")}</div>
        <button class="lib-close" data-lib="close" title="Свернуть ленту">✕</button>
      </div>
      <div class="lib-bar"><div class="lib-chips" id="libSources"></div><div class="lib-chips" id="libLayouts"></div>
        ${own ? '<button class="btn btn-quiet lib-add" data-lib="own" title="Фото плитки, ткани, панели — рисунком на поверхность">+ Свой материал</button>' : ""}</div>
      <div class="lib-chips" id="libGroups"></div>
      <div class="lib-grid" id="libGrid"></div>
      <div class="lib-info" id="libInfo"></div>
      <div class="lib-grip" role="separator" aria-label="Размер ленты" tabindex="0"></div>`;
    this.$ = (selector) => root.querySelector(selector);
    this.$("#libFind").value = this.state.text;
    this.bindGrip(this.$(".lib-grip"));
    root.addEventListener("click", (event) => this.click(event));
    root.addEventListener("input", (event) => {
      if (event.target.id !== "libFind") return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.set({ text: event.target.value, group: "" }), 150);
    });
    this.$("#libGrid").addEventListener("pointerover", (event) => {
      const el = event.target.closest("[data-entry]");
      if (el) this.info(this.byId.get(el.dataset.entry));
    });
    this.$("#libGrid").addEventListener("pointerleave", () => this.info(this.current));
    document.addEventListener("click", (event) => event.target.closest("[data-ed=library]") && this.toggle());
    this.show();
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch { /* то же */ }
  }

  set(change) {
    Object.assign(this.state, change);
    this.save();
    this.render();
  }

  toggle(open = !this.state.open) {
    this.state.open = open;
    this.save();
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
    const { key, min, max } = this.limits();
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
    this.layout();
  }

  /** Выбрана поверхность: лента переходит на её вкладку (пол — «Полы», плиточная стена — «Плитка»…). */
  follow(id) {
    if (id) {
      const tab = tabFor(this.data.objects[id].kind, this.editor.painter.table[id].pattern);
      if (tab !== this.state.tab) return this.set({ tab, group: "" });
    }
    this.mark();
  }

  /** Образцы сменились (свой материал добавлен, правлен, удалён): entries — тот же массив, перестроен на месте. */
  refresh() {
    this.byId = new Map(this.entries.map((entry) => [entry.id, entry]));
    if (this.current && !this.byId.has(this.current.id)) this.current = null;
    else if (this.current) this.current = this.byId.get(this.current.id);
    this.render();
  }

  render() {
    if (this.root.hidden) return;
    const { tab, layout, text } = this.state;
    for (const button of this.root.querySelectorAll("[data-tab]")) button.setAttribute("aria-selected", String(button.dataset.tab === tab));
    const available = sources(this.entries, tab);
    if (!available.some(([id]) => id === this.state.source)) this.state.source = "";
    this.$("#libSources").innerHTML = chips([["", "Все источники"], ...available], "source", this.state.source);
    this.$("#libLayouts").innerHTML = tab === "floors" ? chips(LAYOUTS.filter(([id]) => id !== "board"), "layout", layout) : "";
    const base = select(this.entries, { tab, source: this.state.source, text });
    const names = groups(base);
    if (!names.includes(this.state.group)) this.state.group = "";
    this.$("#libGroups").innerHTML = names.length > 1 ? chips([["", "Все группы"], ...names.map((name) => [name, name])], "group", this.state.group) : "";
    const sections = (this.state.group ? [this.state.group] : names).map((name) => {
      const items = base.filter((entry) => entry.group === name);
      const cards = items.filter((entry) => patternOf(entry, tab, layout)).map((entry) => this.card(entry)).join("");
      const swatches = items.filter((entry) => !patternOf(entry, tab, layout)).map((entry) => this.chip(entry)).join("");
      return `<section><h4>${esc(name)} <small>${items.length}</small></h4>${cards && `<div class="lib-cards">${cards}</div>`}${swatches && `<div class="lib-swatches">${swatches}</div>`}</section>`;
    });
    this.$("#libGrid").innerHTML = sections.join("") || '<p class="sum">Ничего не нашлось.</p>';
    this.$("#libGrid").scrollTop = 0;
    this.mark();
    this.info(this.current);
  }

  /** Образец с рисунком: миниатюра — цвет образца × тон рисунка, поверх — его вставки. Образец без цвета (профиль
   *  3D-покрытия) отмечается на поверхности любого цвета. */
  card(entry) {
    const pattern = patternOf(entry, this.state.tab, this.state.layout), { inserts, thumb } = this.data.patterns[pattern] ?? {};
    const tone = thumb ?? `lib/${pattern}.jpg`; // миниатюра: библиотеки — web/3d/lib/, объекта — o/<id>/lib/, своего материала — data URL
    const style = `background-color:${entry.color};background-image:${inserts ? `url('${tone.replace(/\.jpg$/, "-rgb.jpg")}'),` : ""}url('${tone}');`
      + `background-blend-mode:${inserts ? "screen,multiply" : "multiply"}`;
    return `<button class="lib-card" data-entry="${esc(entry.id)}" data-key="${esc(`${pattern}|${entry.props.color ?? ""}`)}" title="${esc(caption(entry))}">`
      + `<span class="lib-thumb" style="${style}"></span><span class="lib-name">${esc(entry.code ? `${entry.code} ${entry.title}` : entry.title)}</span></button>`;
  }

  chip(entry) {
    return `<button class="lib-chip" data-entry="${esc(entry.id)}" data-key="${entry.color}" title="${esc(caption(entry) || entry.color)}" style="background:${entry.color}"></button>`;
  }

  click(event) {
    const el = event.target.closest("[data-tab], [data-source], [data-group], [data-layout], [data-entry], [data-lib], [data-dock], [data-own]");
    if (!el) return;
    if (el.dataset.lib === "close") return this.toggle(false);
    if (el.dataset.lib === "own") return this.own.open();
    if (el.dataset.own) return this.own.open(this.own.list.find((r) => r.id === el.dataset.own));
    if (el.dataset.dock) return this.dock(el.dataset.dock);
    if (el.dataset.entry) return this.pick(this.byId.get(el.dataset.entry));
    const key = ["tab", "source", "group", "layout"].find((name) => name in el.dataset);
    this.set({ [key]: el.dataset[key], ...(key === "tab" || key === "source" ? { group: "" } : {}) });
  }

  /** Клик по образцу: покрасить выбранную поверхность в текущем охвате. */
  pick(entry) {
    this.current = entry;
    this.info(entry);
    if (!this.editor.selected) return this.toast("Сначала выбери поверхность: клик по сцене");
    this.editor.apply(propsOf(entry, this.state.tab, this.state.layout));
  }

  /** Строка под сеткой: что за образец и откуда он взят. */
  info(entry) {
    this.$("#libInfo").innerHTML = entry
      ? `<span class="dot" style="background:${entry.color}"></span><b>${esc(caption(entry) || entry.color)}</b>`
        + (entry.note ? ` · ${esc(entry.note)}` : "") + (entry.props.color ? ` · ${entry.color}` : "")
        + (entry.link ? ` · <a href="${esc(entry.link)}" target="_blank" rel="noopener">источник ↗</a>` : "")
        + (entry.source === "own" && this.own ? ` · <button class="lib-link" data-own="${esc(entry.layouts.board)}">изменить</button>` : "")
      : '<span class="sum">Наведи на образец — название и источник; клик красит выбранную поверхность в выбранном охвате.</span>';
  }

  /** Отметить образцы, которыми покрашена выбранная поверхность. */
  mark() {
    if (this.root.hidden) return;
    for (const el of this.root.querySelectorAll(".lib-grid .on")) el.classList.remove("on");
    const look = this.editor.selected && this.editor.painter.table[this.editor.selected];
    if (!look) return;
    const card = (color) => `.lib-card[data-key="${CSS.escape(`${look.pattern}|${color}`)}"]`, swatches = `.lib-chip[data-key="${look.color}"]`;
    for (const el of this.root.querySelectorAll(`${card(look.color)}, ${card("")}, ${swatches}`)) el.classList.add("on");
  }
}
