// Фото-точки: в точке съёмки поверх сцены показывается фото-кадр набора из галереи — он снят той же камерой.
// Список кадров — window.PHOTOS из o/<id>/photos.js объекта (его пишет pipeline/gallery.py, подключает web/object.js), сами кадры — o/<id>/img/.
// У кадра может быть штамп версии (PHOTOS.stamps): по нему видно, что кадр снят при другой камере, стенах или расстановке.
// Свои фото (раздел «Съёмка» → «Мои фото», myphotos.js) — первыми в списке, с пометкой «моё».
import { data as file, query } from "./object.js";
import { aged, told } from "./stale.js";

const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export class Photos {
  /** stage — элемент со сценой; folders — комната модели → папка её кадров в галерее. */
  constructor(stage, folders, photos = window.PHOTOS) {
    this.stage = stage;
    this.folders = folders;
    this.photos = photos ?? { sets: [], has: {}, rooms: [], cams: {}, letters: {} };
    this.cam = null; // точка съёмки, в которой стоим: { id, room }
    this.set = null; // набор, чьё фото показано
    this.rev = null; // отпечатки версий экспорта (data.rev): с ними сверяются штампы кадров
    stage.insertAdjacentHTML("beforeend", '<img id="photo" alt="" hidden><div id="photos" hidden></div>');
    this.image = stage.querySelector("#photo");
    this.bar = stage.querySelector("#photos");
    this.image.addEventListener("load", () => this.layout());
    this.open = false; // раскрыт ли список наборов
    this.bar.addEventListener("click", (event) => {
      if (event.target.closest(".photo-btn")) return this.toggle(!this.open);
      const chip = event.target.closest("[data-photo]");
      if (chip) { this.open = false; this.show(chip.dataset.photo === this.set ? null : chip.dataset.photo); }
    });
    // клик мимо и Esc закрывают список; Esc глотаем в захвате, чтобы линейка и разрез его не получили
    document.addEventListener("pointerdown", (event) => { if (this.open && !this.bar.contains(event.target)) this.toggle(false); }, true);
    window.addEventListener("keydown", (event) => {
      if (this.open && event.code === "Escape") { event.stopPropagation(); this.toggle(false); }
    }, true);
    new ResizeObserver(() => this.layout()).observe(stage);
  }

  /** Наборы, у которых есть кадр с этой камеры. */
  sets(cam) {
    const folder = this.folders[cam.room];
    return this.photos.sets.filter((set) => this.photos.has[set.id]?.[folder]?.includes(cam.id));
  }

  /** Встали в точку съёмки cam ({ id, room }) или ушли из неё (null). */
  at(cam) {
    this.cam = cam;
    this.open = false;
    this.show(null);
  }

  /** Раскрыть или свернуть список наборов. */
  toggle(open) {
    this.open = open;
    const list = this.bar.querySelector(".photo-list");
    if (list) list.hidden = !open;
    this.bar.querySelector(".photo-btn")?.setAttribute("aria-expanded", String(open));
  }

  /** Показать фото набора в текущей точке; "own:<id>" — своё фото (own(cam) — их список, ставит main.js); null — убрать. */
  show(set) {
    const own = this.cam ? this.own?.(this.cam) ?? [] : [];
    const mine = set?.startsWith("own:") ? own.find((photo) => `own:${photo.id}` === set) : null;
    this.set = this.cam && set && (mine || !set.startsWith("own:")) ? set : null; // своего фото больше нет — убрать
    const folder = this.cam && this.folders[this.cam.room];
    if (this.set) {
      const url = mine ? mine.url : file(`img/${this.set}/${folder}/${this.cam.id}.jpg`);
      if (this.image.getAttribute("src") !== url) this.image.src = url;
      this.image.hidden = false;
    }
    this.image.classList.toggle("on", Boolean(this.set));
    if (this.set) this.onShow?.(mine ? mine.variant : this.set, this.cam.room); // сцене — тот же набор, чтобы фото и модель совпали
    const sets = this.cam ? this.sets(this.cam) : [];
    this.bar.hidden = sets.length + own.length === 0;
    if (this.bar.hidden) return;
    const room = this.photos.rooms.find((r) => r.id === folder);
    const no = this.photos.cams[folder]?.find((c) => c.id === this.cam.id)?.no;
    // Чем кадр набора устарел: null — штампа нет (снят до штампов, версия неизвестна), [] — подходит, иначе причины.
    const why = (id) => ((mark) => (mark ? aged(mark, this.rev, id) : null))(this.photos.stamps?.[id]?.[folder]?.[this.cam.id]);
    // свои фото — первыми, с пометкой «моё» и вариантами, в которых они показываются
    const chips = own.map((photo) => `<button data-photo="own:${esc(photo.id)}" class="mine${`own:${photo.id}` === this.set ? " on" : ""}" title="Моё фото: ${esc(photo.label)}">моё · ${esc(photo.label)}</button>`);
    chips.push(...sets.map((s) => {
      const code = `${room.code}-${this.photos.letters[folder][s.id]}-${no}`; // код кадра, как в галерее
      const old = why(s.id)?.length ? ` — кадр устарел: ${told(why(s.id))}` : "";
      return `<button data-photo="${esc(s.id)}" class="${s.id === this.set ? "on" : ""}${old ? " old" : ""}" title="${esc(s.label)} — ${code}${esc(old)}">${esc(s.label)}</button>`;
    }));
    const gallery = this.set && !mine;
    const reasons = gallery ? why(this.set) : [];
    const note = reasons === null ? '<span class="photo-note" title="Кадр снят до штампов версий: неизвестно, подходит ли он к нынешней модели">версия кадра неизвестна</span>'
      : reasons.length ? `<span class="photo-note old" title="Кадр снят с другой версии модели — переснять">кадр устарел: ${esc(told(reasons))}</span>` : "";
    const link = gallery ? `<a href="../index.html${query}#${room.code}-${this.photos.letters[folder][this.set]}-${no}" title="Открыть этот кадр в галерее">в галерее</a>` : "";
    this.bar.innerHTML = `<button class="photo-btn btn btn-icon" aria-expanded="${this.open}" aria-pressed="${Boolean(this.set)}" title="Фото с этой точки" aria-label="Фото с этой точки"><svg class="i" aria-hidden="true"><use href="../icons.svg#i-camera"/></svg><span class="badge">${sets.length + own.length}</span></button>`
      + `<div class="photo-list"${this.open ? "" : " hidden"}><span>Фото с этой точки</span>${chips.join("")}${link}</div>${note}`;
  }

  /** Фото той же ширины угла, что и сцена: камера Blender меряет объектив по большей стороне кадра. */
  layout() {
    const { clientWidth: width, clientHeight: height } = this.stage;
    const { naturalWidth, naturalHeight } = this.image;
    if (!naturalWidth) return;
    const w = Math.max(width, height);
    const h = (w * naturalHeight) / naturalWidth;
    Object.assign(this.image.style, { width: `${w}px`, height: `${h}px`, left: `${(width - w) / 2}px`, top: `${(height - h) / 2}px` });
  }
}
