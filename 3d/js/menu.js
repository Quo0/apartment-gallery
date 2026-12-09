// Всплывающее меню поверх сцены: открыть в точке, прижать к краям сцены, закрыть по Esc и по нажатию мимо.
// Подменю — панель [data-fly-of=<ключ>] внутри корня (нажатие по ней — не «мимо»): её открывает строка [data-fly=<ключ>].
export class Menu {
  constructor(root) {
    this.root = root;
    this.flown = null; // ключ открытого подменю
    // Во всплытии, а не в перехвате: сцена успевает увидеть, что меню было открыто, и не принять закрывающий клик за выбор.
    document.addEventListener("pointerdown", (event) => !root.contains(event.target) && this.close());
    window.addEventListener("keydown", (event) => event.key === "Escape" && this.close());
    // Меню встаёт под курсор на отпускании ПКМ, contextmenu браузер шлёт после — уже ему, а не сцене.
    root.addEventListener("contextmenu", (event) => event.preventDefault());
    // Строка самого меню под курсором открывает своё подменю и закрывает чужое. Чужое — с задержкой: по пути от строки
    // к её подменю курсор задевает соседнюю. Внутри подменю ничего не меняется.
    root.addEventListener("pointerover", (event) => {
      clearTimeout(this.timer);
      const row = event.target.closest(".go");
      if (row?.parentElement !== root) return;
      const key = row.dataset.fly ?? null;
      if (key === this.flown) return;
      if (this.flown) this.timer = setTimeout(() => this.fly(key), 200);
      else this.fly(key);
    });
    root.addEventListener("click", (event) => { // касание: наведения нет
      const row = event.target.closest("[data-fly]");
      if (row) this.fly(row.dataset.fly);
    });
  }

  get open() {
    return !this.root.hidden;
  }

  show(x, y, html) {
    this.flown = null;
    this.root.innerHTML = html;
    this.root.hidden = false;
    const box = this.root.parentElement.getBoundingClientRect();
    this.root.style.left = `${Math.max(4, Math.min(x, box.width - this.root.offsetWidth - 4))}px`;
    this.root.style.top = `${Math.max(4, Math.min(y, box.height - this.root.offsetHeight - 4))}px`;
  }

  /** Перерисовать на том же месте (галочки групп): открытое подменю остаётся открытым. */
  update(html) {
    this.root.innerHTML = html;
    this.fly(this.flown);
  }

  /** Открыть подменю key (null — закрыть): сбоку от меню — справа, а не влезло в сцену — слева; верх — у своей строки,
   *  но не ниже края сцены. */
  fly(key) {
    clearTimeout(this.timer);
    this.flown = key;
    for (const row of this.root.querySelectorAll("[data-fly]")) row.setAttribute("aria-expanded", String(row.dataset.fly === key));
    for (const panel of this.root.querySelectorAll("[data-fly-of]")) panel.hidden = panel.dataset.flyOf !== key;
    const row = key && this.root.querySelector(`[data-fly="${key}"]`), panel = key && this.root.querySelector(`[data-fly-of="${key}"]`);
    if (!row || !panel) return;
    const stage = this.root.parentElement.getBoundingClientRect(), box = this.root.getBoundingClientRect();
    panel.style.maxHeight = `${stage.height - 8}px`;
    const right = box.right + panel.offsetWidth <= stage.right - 4;
    Object.assign(panel.style, { left: right ? "100%" : "auto", right: right ? "auto" : "100%" });
    const top = Math.min(row.offsetTop, stage.bottom - 4 - box.top - panel.offsetHeight);
    panel.style.top = `${Math.max(stage.top + 4 - box.top, top)}px`;
  }

  close() {
    if (this.root.hidden) return;
    clearTimeout(this.timer);
    this.root.hidden = true;
    this.onClose?.();
  }
}
