// Объект — квартира, чьи кадры и модель показывает страница: ?o=<id> в адресе (plan/objects.md).
// Не модуль: подключается в <head> после rail.js, до скриптов страницы — данные объекта (o/<id>/object.js — подпись,
// есть ли кадры и 3D; o/<id>/photos.js — галерея) нужны им сразу, в том числе с file://, где fetch не работает.
// window.OBJECT: id, meta ({ id, label, photos, model } или null — объекта нет), q ("?o=<id>" для ссылок между режимами),
// data(path) — адрес файла объекта, key(name) — ключ хранилища браузера для данных объекта, known() — открытые объекты.
// Объекты, открытые в этом браузере, — localStorage apartment-ui-objects; все — o/index.js (только локально, не публикуется).
(function () {
  const BASE = new URL(".", document.currentScript.src); // web/
  const KNOWN = "apartment-ui-objects";
  const raw = new URLSearchParams(location.search).get("o");
  const id = raw && /^[a-z0-9-]+$/.test(raw) ? raw : null; // id идёт в адреса и в document.write
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const known = () => {
    try { const list = JSON.parse(localStorage.getItem(KNOWN)); return Array.isArray(list) ? list.filter((o) => o && /^[a-z0-9-]+$/.test(o.id)) : []; }
    catch { return []; }
  };
  const page = (where) => new URL(where === "3d" ? "3d/index.html" : "index.html", BASE).href;

  const O = (window.OBJECT = {
    id, meta: null, q: id ? `?o=${id}` : "",
    data: (path) => new URL(`o/${id}/${path}`, BASE).href,
    key: (name) => (id ? `${name}@${id}` : name),
    known,
    /** Ссылка на режим объекта: "3d" или "photos". */
    href: (where, other = id) => `${page(where)}?o=${other}`,
  });

  // Все объекты для выбора: открытые в этом браузере и, локально, весь список o/index.js. Обещание: index.js грузится сам.
  O.all = () => new Promise((resolve) => {
    const done = () => {
      const seen = new Map(known().map((o) => [o.id, o]));
      for (const o of window.OBJECTS ?? []) if (!seen.has(o.id)) seen.set(o.id, o);
      resolve([...seen.values()]);
    };
    if (window.OBJECTS) return done();
    const s = document.createElement("script");
    s.src = new URL("o/index.js", BASE).href;
    s.onload = s.onerror = done;
    document.head.append(s);
  });

  // Выбор объекта вместо страницы: объекта в адресе нет или такого нет. Один известный — сразу он.
  O.choose = async () => {
    const list = await O.all();
    if (!id && list.length === 1) return location.replace(O.href("photos", list[0].id));
    document.title = "Объекты";
    document.body.innerHTML = `<main class="objects"><h1>${id ? "Такого объекта нет" : "Объекты"}</h1>`
      + (list.length ? `<ul>${list.map((o) => `<li><a class="btn" href="${O.href("photos", o.id)}">${esc(o.label ?? o.id)}</a></li>`).join("")}</ul>`
                     : "<p>Откройте ссылку на объект — её даёт владелец.</p>")
      + "</main>";
  };

  // Переключатель: известно больше одного объекта — лого полосы становится кнопкой с меню других объектов, а в «Настройках»
  // появляется список (на телефоне лого нет). Переход — в тот же режим другого объекта.
  O.switcher = async (logo, where) => {
    const list = await O.all();
    if (list.length < 2) return;
    const settings = document.getElementById("settings");
    if (settings) {
      const pick = document.createElement("label");
      pick.className = "objects-pick";
      pick.innerHTML = `<span>Объект</span><select>${list.map((o) => `<option value="${o.id}"${o.id === id ? " selected" : ""}>${esc(o.label ?? o.id)}</option>`).join("")}</select>`;
      pick.querySelector("select").addEventListener("change", (e) => { location.href = O.href(where, e.target.value); });
      settings.before(pick);
    }
    if (!logo) return;
    const menu = document.createElement("div");
    menu.className = "objects-menu";
    menu.hidden = true;
    menu.innerHTML = list.filter((o) => o.id !== id).map((o) => `<a href="${O.href(where, o.id)}">${esc(o.label ?? o.id)}</a>`).join("");
    logo.setAttribute("role", "button");
    logo.setAttribute("aria-expanded", "false");
    logo.tabIndex = 0;
    logo.title = `${O.meta.label} — другой объект`;
    logo.classList.add("switch");
    logo.after(menu);
    const toggle = (open = menu.hidden) => {
      const box = logo.getBoundingClientRect(), rail = logo.closest("#rail")?.getBoundingClientRect() ?? box;
      Object.assign(menu.style, { top: `${box.top}px`, left: `${rail.right + 4}px` }); // справа от полосы, на уровне лого
      menu.hidden = !open;
      logo.setAttribute("aria-expanded", String(open));
    };
    logo.addEventListener("click", () => toggle());
    logo.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target) && !logo.contains(e.target)) toggle(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) toggle(false); });
  };

  // Данные объекта приезжают раньше скриптов страницы: тег пишется, пока разбирается <head>. Режима, которого у объекта
  // нет (только кадры или только 3D), — сразу в другой.
  O.loaded = () => {
    O.meta = window.OBJECT_META && window.OBJECT_META.id === id ? window.OBJECT_META : null;
    if (!O.meta) return where === "3d" && location.replace(page("photos") + location.search); // выбор объекта — на странице галереи
    try {
      const list = known().filter((o) => o.id !== id);
      localStorage.setItem(KNOWN, JSON.stringify([{ id, label: O.meta.label }, ...list]));
    } catch { /* закрытое хранилище: объект просто не запомнится */ }
    if (where === "photos" && !O.meta.photos && O.meta.model) return location.replace(O.href("3d") + location.hash);
    if (where === "3d" && !O.meta.model) return location.replace(O.href("photos"));
    if (O.meta.photos) document.write(`<script src="${O.data("photos.js")}"><\/script>`);
  };
  const where = /\/3d\/(index\.html)?$/.test(location.pathname) ? "3d" : "photos";
  if (id) document.write(`<script src="${O.data("object.js")}"><\/script><script>OBJECT.loaded()<\/script>`);
  else if (where === "3d") location.replace(page("photos"));

  // Страница готова: подпись объекта в лого полосы и в заголовке, переключатель, режим без данных — без кнопки.
  document.addEventListener("DOMContentLoaded", () => {
    if (!O.meta) return where === "photos" && O.choose();
    document.title = `${O.meta.label} · ${document.title}`;
    const logo = document.querySelector("#rail .logo");
    if (logo) {
      logo.title = O.meta.label;
      logo.querySelector(".lbl").textContent = O.meta.label;
      O.switcher(logo, where);
    }
    if (!O.meta.model) document.getElementById("to3d")?.remove();
    if (!O.meta.photos) document.getElementById("toPhotos")?.remove();
  });
})();
