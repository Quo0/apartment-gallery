// Выбор палитры до первой отрисовки. Не модуль: подключается в <head> раньше стилей.
// Состояние — localStorage `apartment-ui-theme`: { mode: "system" | "light" | "dark", light: id, dark: id }.
(function () {
  const SRC = document.currentScript && document.currentScript.src; // позже currentScript уже null
  const KEY = "apartment-ui-theme";
  // Копия из themes.json: палитры нужны до загрузки чего-либо; тест сверяет её с файлом.
  const PALETTES = {
    light: ["arctic-blue", "warm-minimal", "soft-lavender", "nordic-green", "olive-mist", "dusty-plum", "stone-blue", "matcha-cream", "soft-mocha"],
    dark: ["midnight-violet", "cyber-lime", "deep-ocean", "graphite-orange", "dark-olive", "midnight-plum", "carbon-blue", "dark-mocha", "obsidian", "aurora-teal", "amber-noir", "smoky-rose"],
  };
  const DEFAULTS = { light: "olive-mist", dark: "dark-olive" };
  const MODES = ["system", "light", "dark"];
  const root = document.documentElement;
  // Старые браузеры: matchMedia нет или бросает — тема светлая; у списка нет addEventListener (Safari < 14) — слушаем через addListener.
  // window.theme есть в любом случае: без него main.js и галерея падают на theme.menu.
  let query = null;
  try { query = window.matchMedia("(prefers-color-scheme: dark)"); } catch (e) { /* светлая */ }

  // Палитра из своего слоя или умолчание темы.
  const pick = (theme, id) => (PALETTES[theme].includes(id) ? id : DEFAULTS[theme]);
  const normalize = (s) => {
    s = s && typeof s === "object" ? s : {};
    return { mode: MODES.includes(s.mode) ? s.mode : "system", light: pick("light", s.light), dark: pick("dark", s.dark) };
  };
  const isDark = (s, systemDark) => (s.mode === "system" ? !!systemDark : s.mode === "dark");
  const resolve = (state, systemDark) => {
    const s = normalize(state);
    return isDark(s, systemDark) ? s.dark : s.light;
  };

  let state;
  try { state = normalize(JSON.parse(window.localStorage.getItem(KEY))); } catch { state = normalize(null); }

  const dark = () => isDark(state, !!(query && query.matches));
  const palette = () => resolve(state, !!(query && query.matches));
  function apply(notify) {
    const id = palette();
    root.dataset.palette = id;
    if (notify) window.dispatchEvent(new window.CustomEvent("themechange", { detail: { id, dark: dark() } }));
  }
  function set(patch) {
    state = normalize({ ...state, ...patch });
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* закрытое хранилище: выбор живёт до перезагрузки */ }
    apply(true);
  }

  // В режиме «как в системе» следуем за системой.
  const onSystem = () => { if (state.mode === "system") apply(true); };
  if (query && query.addEventListener) query.addEventListener("change", onSystem);
  else if (query && query.addListener) query.addListener(onSystem);
  apply(false);

  // Панель «Настройки»: рисует тему, пары и палитры в container; на смену темы перерисовывается.
  let catalog;
  // без логического присваивания: Safari < 14 его не разбирает, и тогда не было бы и window.theme
  const loadCatalog = () => catalog || (catalog = window.fetch(new URL("themes.json", SRC))
    .then((r) => { if (!r.ok) throw new Error(`themes.json: ${r.status}`); return r.json(); })
    .catch((e) => { catalog = undefined; throw e; })); // неудачу не помним: следующий вызов пробует снова
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // Группы «Настроек» свёрнуты: заголовок с нынешним значением справа, раскрыл — выбор. Какие раскрыты — localStorage
  // `apartment-ui-settings` (список ключей групп, общий для 3D и галереи); перерисовка раскрытую не сворачивает.
  const FOLD = "apartment-ui-settings";
  const unfolded = () => { try { return new Set(JSON.parse(window.localStorage.getItem(FOLD)) || []); } catch { return new Set(); } };
  const group = (key, title, value, body) => `<details class="cams set" data-set="${key}"${unfolded().has(key) ? " open" : ""}>`
    + `<summary>${esc(title)}<span class="n">${esc(value || "")}</span></summary><div class="set-body">${body}</div></details>`;
  // toggle не всплывает — слушаем в фазе захвата; одна подписка на контейнер.
  function fold(container) {
    if (container._foldBound) return;
    container._foldBound = true;
    container.addEventListener("toggle", (e) => {
      const key = e.target.dataset && e.target.dataset.set;
      if (!key) return;
      const open = unfolded();
      if (e.target.open) open.add(key); else open.delete(key);
      try { window.localStorage.setItem(FOLD, JSON.stringify([...open])); } catch { /* не запомнится */ }
    }, true);
  }
  const strip = (p) => `<span class="strip">${["background", "surface", "primary", "textPrimary"].map((k) => `<i style="background:${p.colors[k]}"></i>`).join("")}</span>`;
  // Возвращает true, если панель нарисована; иначе пишет в неё сообщение и возвращает false.
  async function menu(container) {
    let data;
    try { data = await loadCatalog(); } catch {
      container.textContent = "Не удалось загрузить палитры";
      return false;
    }
    const byId = Object.fromEntries(data.palettes.map((p) => [p.id, p]));
    const MODE_NAMES = { system: "Системная", light: "Светлая", dark: "Тёмная" };
    const sw = (p, attr, chosen) => `<button type="button" class="swatch" data-${attr}="${p.id}" aria-pressed="${chosen}" title="${esc(p.description)}">${strip(p)}<span>${esc(p.name)}</span></button>`;
    const KEYS = ["mode", "pair", "light", "dark"];
    const render = () => {
      const now = state;
      // перерисовка заменяет кнопки: фокус возвращаем на ту же по data-*
      const had = container.contains(document.activeElement) ? KEYS.find((k) => k in document.activeElement.dataset) : null;
      const focused = had && `[data-${had}="${document.activeElement.dataset[had]}"]`;
      const shown = byId[palette()];
      // Одна группа «Тема»: режим, пары, обе палитры и ссылка на дизайн-систему; в заголовке — режим и палитра на экране.
      container.innerHTML = `<h2>Настройки</h2>
        ${group("theme", "Тема", `${MODE_NAMES[now.mode]}${shown ? ` · ${shown.name}` : ""}`, `
        <div class="seg" role="radiogroup" aria-label="Тема">${MODES.map((m) => `<label><input type="radio" name="theme-mode" value="${m}" data-mode="${m}"${now.mode === m ? " checked" : ""}>${MODE_NAMES[m]}</label>`).join("")}</div>
        <div class="ghead">Пары — днём и ночью</div>
        <div class="pairs">${data.themePairs.map((pr) => `<button type="button" class="swatch pair" data-pair="${pr.light}" aria-pressed="${now.light === pr.light && now.dark === pr.dark}" title="${esc(byId[pr.light].name)} · ${esc(byId[pr.dark].name)}">${strip(byId[pr.light])}${strip(byId[pr.dark])}<span>${esc(byId[pr.light].name)} · ${esc(byId[pr.dark].name)}</span></button>`).join("")}</div>
        <div class="ghead">Светлая палитра</div>
        <div class="swatches">${data.palettes.filter((p) => p.theme === "light").map((p) => sw(p, "light", now.light === p.id)).join("")}</div>
        <div class="ghead">Тёмная палитра</div>
        <div class="swatches">${data.palettes.filter((p) => p.theme === "dark").map((p) => sw(p, "dark", now.dark === p.id)).join("")}</div>
        <a class="btn btn-quiet" href="${new URL("design.html", SRC)}">Дизайн-система</a>`)}`;
      if (focused) container.querySelector(focused)?.focus();
    };
    fold(container);
    if (!container._themeBound) {
      container._themeBound = true;
      window.addEventListener("themechange", () => { if (!container.hidden) render(); });
      container._render = render;
      container.addEventListener("click", (e) => {
        const el = e.target.closest("[data-mode], [data-pair], [data-light], [data-dark]");
        if (!el) return;
        const d = el.dataset;
        if (d.mode) set({ mode: d.mode });
        else if (d.pair) { const pr = data.themePairs.find((x) => x.light === d.pair); set({ light: pr.light, dark: pr.dark }); }
        else if (d.light) set({ light: d.light });
        else set({ dark: d.dark });
      });
    }
    render();
    return true;
  }

  window.theme = { resolve, get: () => ({ ...state }), set, palette, dark, menu, group, fold, _palettes: { palettes: PALETTES, defaults: DEFAULTS } };
})();
