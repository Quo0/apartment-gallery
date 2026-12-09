// Полоса слева, общая для 3D и галереи: только иконки или иконки с подписями.
// Не модуль: подключается в <head> после theme.js — раскладка встаёт сразу, без прыжка.
// Выбор — localStorage `apartment-ui-rail` ("wide"), один на обе страницы; по умолчанию полоса свёрнута.
(function () {
  const KEY = "apartment-ui-rail";
  const root = document.documentElement;
  try { if (window.localStorage.getItem(KEY) === "wide") root.dataset.rail = "wide"; } catch { /* закрытое хранилище: свёрнута */ }

  // Кнопка раскрытия: подсказка и aria-expanded по состоянию (иконку меняет CSS).
  const sync = () => {
    const wide = root.dataset.rail === "wide";
    for (const button of document.querySelectorAll("[data-rail-toggle]")) {
      button.setAttribute("aria-expanded", String(wide));
      button.title = wide ? "Свернуть полосу — только иконки" : "Развернуть полосу — с подписями";
    }
  };
  document.addEventListener("DOMContentLoaded", sync);
  document.addEventListener("click", (event) => {
    if (!event.target.closest("[data-rail-toggle]")) return;
    const wide = root.dataset.rail !== "wide";
    if (wide) root.dataset.rail = "wide";
    else delete root.dataset.rail;
    try { if (wide) window.localStorage.setItem(KEY, "wide"); else window.localStorage.removeItem(KEY); } catch { /* живёт до перезагрузки */ }
    sync();
  });
})();
