// Всплывающее меню поверх сцены: открыть в точке, прижать к краям сцены, закрыть по Esc и по нажатию мимо.
export class Menu {
  constructor(root) {
    this.root = root;
    // Во всплытии, а не в перехвате: сцена успевает увидеть, что меню было открыто, и не принять закрывающий клик за выбор.
    document.addEventListener("pointerdown", (event) => !root.contains(event.target) && this.close());
    window.addEventListener("keydown", (event) => event.key === "Escape" && this.close());
  }

  get open() {
    return !this.root.hidden;
  }

  show(x, y, html) {
    this.root.innerHTML = html;
    this.root.hidden = false;
    const box = this.root.parentElement.getBoundingClientRect();
    this.root.style.left = `${Math.max(4, Math.min(x, box.width - this.root.offsetWidth - 4))}px`;
    this.root.style.top = `${Math.max(4, Math.min(y, box.height - this.root.offsetHeight - 4))}px`;
  }

  /** Перерисовать на том же месте (галочки групп). */
  update(html) {
    this.root.innerHTML = html;
  }

  close() {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.onClose?.();
  }
}
