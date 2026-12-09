// Сохранения: дерево чекпоинтов. Чекпоинт — { id, parent, label, time, state, camera, thumb }, state — пресеты по
// комнатам и слой правок ({ choice, edits }), а когда они есть — разрезы стен (splits) и расстановка (moves). Ветки неявные, как дерево отмены: сохранил после возврата к старому
// чекпоинту — выросла ветка. Хранится в localStorage браузера; файл и ссылка — чтобы унести на другое устройство.
// Первая половина файла — без DOM (её проверяет tests/web/saves.test.mjs), вторая — блок «Сохранения» в панели.
import { key } from "./object.js";
import { shifted } from "./stale.js";

const KEY = key("apartment-3d-saves"); // у каждого объекта свои (web/3d/js/object.js)
const WORK = key("apartment-3d-work");
const AUTOS = 5; // сколько автосохранений держим

export const emptyStore = () => ({ version: 1, head: null, items: [] });
export const sameState = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byId = (store, id) => store.items.find((item) => item.id === id);

/** Новый чекпоинт — потомок текущего (head); он становится текущим. Лишние автосохранения убираются. */
export function save(store, state, label, extra = {}) {
  const item = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, parent: store.head, label,
                 time: new Date().toISOString(), state: structuredClone(state), ...extra };
  const items = [...store.items, item];
  const old = items.filter((it) => it.auto && it.id !== item.id && !items.some((child) => child.parent === it.id)).slice(0, -AUTOS + 1);
  return { ...store, head: item.id, items: items.filter((it) => !old.includes(it)) };
}

/** Чекпоинт и все его потомки. */
export function subtree(store, id) {
  const ids = [id];
  for (const current of ids) for (const item of store.items) if (item.parent === current) ids.push(item.id);
  return ids;
}

/** Удалить чекпоинт с потомками; если текущий был среди них — текущим становится родитель удалённого. */
export function remove(store, id) {
  const gone = new Set(subtree(store, id));
  return { ...store, head: gone.has(store.head) ? (byId(store, id)?.parent ?? null) : store.head, items: store.items.filter((item) => !gone.has(item.id)) };
}

export const rename = (store, id, label) => ({ ...store, items: store.items.map((item) => (item.id === id ? { ...item, label, auto: undefined } : item)) });

/** Добавить чекпоинты из файла: уже известные id пропускаются. Вернуть хранилище и число добавленных. */
export function merge(store, items) {
  const known = new Set(store.items.map((item) => item.id));
  const fresh = items.filter((item) => item && typeof item.id === "string" && item.state && !known.has(item.id));
  return { store: { ...store, items: [...store.items, ...fresh] }, added: fresh.length };
}

/** Дерево для показа: корни и дети по времени; чекпоинт без родителя в списке (родитель удалён или опубликован) — корень. */
export function tree(items) {
  const ids = new Set(items.map((item) => item.id));
  const node = (item) => ({ item, children: items.filter((child) => child.parent === item.id).sort((a, b) => a.time.localeCompare(b.time)).map(node) });
  return items.filter((item) => !ids.has(item.parent)).sort((a, b) => a.time.localeCompare(b.time)).map(node);
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
/** Состояние → короткая строка для адреса (#s=…): JSON, сжатый deflate, в base64url. */
export async function pack(state) {
  const bytes = await pipe(new TextEncoder().encode(JSON.stringify(state)), new CompressionStream("deflate-raw"));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
export async function unpack(text) {
  const bytes = Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream("deflate-raw"))));
}

// --- блок «Сохранения» ---

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const when = (iso) => new Date(iso).toLocaleString("ru", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export class Saves {
  /** app: getState() → { choice, edits, splits?, moves? }, setState(state) → число пропущенных объектов, getCamera(), setCamera(camera),
   *  thumb() → data URL, toast(text), getGroups() — свои группы редактора, addGroups(список) → сколько добавилось
   *  (группы едут в файле экспорта вместе с чекпоинтами), getRulers() / addRulers(список) — то же для линеек (ruler.js):
   *  они ещё и в ссылке; rev() — отпечатки комнат экспорта (data.rev.rooms): чекпоинт запоминает, на какой версии модели
   *  сохранён; published — чекпоинты из saves.json, общие для всех посетителей. */
  constructor(app, published = []) {
    this.app = app;
    this.published = published.map((item) => ({ ...item, published: true }));
    this.store = emptyStore();
    try {
      this.store = { ...emptyStore(), ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    } catch { /* хранилище недоступно или испорчено — начинаем с пустого */ }
    document.addEventListener("click", (event) => this.click(event));
    $("#saveLabel").addEventListener("keydown", (event) => event.key === "Enter" && this.save());
    $("#saveFile").addEventListener("change", (event) => this.import(event.target));
  }

  get all() {
    return [...this.published, ...this.store.items];
  }

  get dirty() {
    const head = byId({ items: this.all }, this.store.head);
    return !sameState(this.app.getState(), head?.state ?? { choice: {}, edits: { materials: {}, assign: {} } });
  }

  /** Рабочее состояние с прошлого визита, если оно есть. */
  restore() {
    try {
      const work = JSON.parse(localStorage.getItem(WORK) ?? "null");
      if (work) this.app.setState(work);
    } catch { /* нет так нет */ }
    this.render();
  }

  persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.store));
      localStorage.setItem(WORK, JSON.stringify(this.app.getState()));
    } catch {
      this.app.toast("Хранилище браузера переполнено: экспортируй сохранения и удали старые");
    }
  }

  /** Отделку поменяли: запомнить рабочее состояние, обновить пометку «изменено». */
  changed() {
    this.persist();
    this.render();
  }

  save(label = $("#saveLabel").value.trim(), auto = false) {
    this.store = save(this.store, this.app.getState(), label || `Чекпоинт ${when(new Date().toISOString())}`,
                      { camera: this.app.getCamera(), thumb: this.app.thumb(), ...(this.app.rev?.() ? { rev: this.app.rev() } : {}), ...(auto ? { auto: true } : {}) });
    $("#saveLabel").value = "";
    this.changed();
  }

  /** Перейти к чекпоинту. Несохранённое не теряется: уходит в автосохранение. Камера остаётся на месте. */
  jump(id) {
    const item = byId({ items: this.all }, id);
    if (!item) return;
    if (this.dirty) this.save("Автосохранение", true);
    const missing = this.app.setState(item.state);
    this.store = { ...this.store, head: id };
    this.changed();
    if (missing) this.app.toast(`Объектов из чекпоинта больше нет в модели: ${missing}`);
  }

  click(event) {
    const el = event.target.closest("[data-save]");
    if (!el) return;
    const id = el.closest("[data-id]")?.dataset.id, item = byId({ items: this.all }, id);
    const action = el.dataset.save;
    if (action === "new") this.save();
    else if (action === "jump") this.jump(id);
    else if (action === "view" && item.camera) this.app.setCamera(item.camera);
    else if (action === "rename") {
      const label = window.prompt("Название чекпоинта:", item.label);
      if (label?.trim()) this.store = rename(this.store, id, label.trim());
    } else if (action === "delete") {
      const count = subtree(this.store, id).length;
      if (count > 1 && !window.confirm(`Удалить «${item.label}» и ${count - 1} чекпоинт(ов), сохранённых после него?`)) return;
      this.store = remove(this.store, id);
    } else if (action === "export") this.export();
    else if (action === "import") $("#saveFile").click();
    else if (action === "link") this.link();
    if (["rename", "delete"].includes(action)) this.changed();
  }

  /** Содержимое файла экспорта: мои чекпоинты, свои группы редактора, линейки и свои материалы (с картинками). */
  file() {
    return { format: "apartment-3d-saves", version: 1, object: globalThis.OBJECT?.id, items: this.store.items, groups: this.app.getGroups(), rulers: this.app.getRulers(),
             own: this.app.getOwn?.() ?? [] };
  }

  export() {
    const body = JSON.stringify(this.file(), null, 1);
    const link = Object.assign(document.createElement("a"), { download: `${globalThis.OBJECT?.id ?? "apartment"}-saves-${new Date().toISOString().slice(0, 10)}.json`,
                                                              href: URL.createObjectURL(new Blob([body], { type: "application/json" })) });
    link.click();
    URL.revokeObjectURL(link.href);
  }

  async import(input) {
    try {
      const file = JSON.parse(await input.files[0].text());
      const { store, added } = merge(this.store, file.items ?? []);
      const groups = this.app.addGroups(file.groups ?? []); // в файлах до групп и до линеек полей нет
      const rulers = this.app.addRulers(file.rulers ?? []);
      const own = (await this.app.addOwn?.(file.own ?? [])) ?? 0;
      this.store = store;
      this.changed();
      this.app.toast(added || groups || rulers || own ? `Добавлено чекпоинтов: ${added}, групп: ${groups}, линеек: ${rulers}${own ? `, своих материалов: ${own}` : ""}`
        : "Новых чекпоинтов, групп и линеек в файле нет");
    } catch {
      this.app.toast("Это не файл сохранений сайта");
    }
    input.value = "";
  }

  /** Ссылка, в которой зашито текущее состояние, точка, откуда смотришь, и линейки (они живут отдельно от чекпоинтов). */
  async link() {
    const rulers = this.app.getRulers();
    const url = `${location.origin}${location.pathname}${location.search}#s=${await pack({ ...this.app.getState(), camera: this.app.getCamera(), ...(rulers.length ? { rulers } : {}) })}`;
    try {
      await navigator.clipboard.writeText(url);
      this.app.toast("Ссылка на эту отделку скопирована");
    } catch {
      window.prompt("Ссылка на эту отделку:", url);
    }
  }

  render() {
    const dirty = this.dirty;
    $("#saveCount").textContent = this.store.items.filter((item) => !item.auto).length || "";
    const row = ({ item, children }) => {
      const head = item.id === this.store.head;
      const own = item.published ? "" : `<button data-save="rename" title="Переименовать">✎</button><button data-save="delete" title="Удалить">✕</button>`;
      const rooms = shifted(item.rev, this.app.rev?.()); // модель с тех пор менялась: стены, мебель или расстановка в этих комнатах
      const other = rooms.length ? ` · <span title="После сохранения в модели менялись стены, мебель или расстановка: ${esc(rooms.join(", "))}">другая версия модели</span>` : "";
      return `<li data-id="${esc(item.id)}"><div class="save${head ? " head" : ""}${item.auto ? " auto" : ""}">
        <button class="save-go" data-save="jump" title="Вернуть эту отделку (камера останется на месте)">
          ${item.thumb ? `<img src="${esc(item.thumb)}" alt="">` : '<span class="noimg"></span>'}
          <span><b>${esc(item.label)}</b><small>${when(item.time)}${head ? (dirty ? " · изменено" : " · текущий") : ""}${other}</small></span></button>
        <span class="save-acts">${item.camera ? '<button data-save="view" title="Встать туда, откуда сохранял">вид</button>' : ""}${own}</span></div>
        ${children.length ? `<ul>${children.map(row).join("")}</ul>` : ""}</li>`;
    };
    const published = tree(this.published), own = tree(this.store.items);
    $("#saveList").innerHTML = (published.length ? `<div class="save-head">Опубликованные</div><ul>${published.map(row).join("")}</ul><div class="save-head">Мои</div>` : "")
      + (own.length ? `<ul>${own.map(row).join("")}</ul>` : '<div class="sum" style="padding:6px 8px">Пока пусто. Чекпоинт запоминает пресеты комнат и правки.</div>');
  }
}
