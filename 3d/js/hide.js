// Скрытое: записи списка «Скрыто». Запись — { label, ids, on }: подпись, поверхности, скрыта ли сейчас.
// Скрыта поверхность, пока включена хоть одна запись с ней. Функции чистые: возвращают новый список.
// Вторая половина — Hider: слои мешей сцены, список в «Вид» → «Скрыто», хранилище браузера.
import { key } from "./object.js";
import { homeOf } from "./splits.js";

const same = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

/** Негодное отбрасывается; нет `on` — запись выключена. */
export function clean(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((r) => r && typeof r.label === "string" && Array.isArray(r.ids) && r.ids.length && r.ids.every((id) => typeof id === "string"))
    .map((r) => ({ label: r.label, ids: [...r.ids], on: r.on === true }));
}

/** Новая запись; с тем же набором поверхностей уже есть — она включается. */
export function add(list, label, ids) {
  const uniq = [...new Set(ids)];
  if (list.some((r) => same(r.ids, uniq))) return list.map((r) => (same(r.ids, uniq) ? { ...r, on: true } : r));
  return [...list, { label, ids: uniq, on: true }];
}

export const toggle = (list, i) => list.map((r, k) => (k === i ? { ...r, on: !r.on } : r));
export const drop = (list, i) => list.filter((_, k) => k !== i);
export const showAll = (list) => list.map((r) => ({ ...r, on: false }));

/** Выключает все записи, где есть поверхность. */
export const reveal = (list, id) => list.map((r) => (r.ids.includes(id) ? { ...r, on: false } : r));

export const hiddenIds = (list) => new Set(list.filter((r) => r.on).flatMap((r) => r.ids));
export const count = (list) => list.filter((r) => r.on).length;

/** Подпись: заданная, иначе единственной поверхности, иначе «<первая> и ещё N». */
export function caption(ids, objects, label = null) {
  if (label) return label;
  const name = (id) => objects[id]?.label || id;
  return ids.length === 1 ? name(ids[0]) : `${name(ids[0])} и ещё ${ids.length - 1}`;
}

// --- сцена и панель ---

/** Слой скрытых мешей. Камера и лучи (клик, прицел, линейка, разрез, ходьба) смотрят слой 0: скрытое не рисуется и не
 *  ловится. В отличие от visible, слой детям не передаётся — у скрытого корпуса фасады и ручки остаются. */
export const LAYER = 31;
const KEY = key("apartment-3d-hidden"); // у каждого объекта свой список (web/3d/js/object.js)
const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const eye = (name) => `<svg class="i" aria-hidden="true"><use href="../icons.svg#i-${name}"/></svg>`;

function load() {
  try {
    return clean(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export class Hider {
  /** data — данные сайта (data.objects — какие поверхности сейчас есть), meshes — id → меш сцены; gone(id) — поверхность
   *  удалённого предмета (mover.js): она на том же слое, но в список не входит и «Показать» её не возвращает; onChange —
   *  список сменился (карточка поверхности, контуры). Слои мешам ставит apply — после создания; после смены набора мешей
   *  или удалённого — layer. */
  constructor({ data, meshes, gone, onChange }) {
    Object.assign(this, { data, meshes, gone, onChange });
    this.list = load();
    this.ids = hiddenIds(this.list); // скрытые сейчас
    document.addEventListener("click", (event) => this.button(event));
  }

  has(id) {
    return this.ids.has(id);
  }

  /** Новая запись «Скрыть»; пустой список поверхностей — ничего. */
  hide(label, ids) {
    if (ids.length) this.set(add(this.list, label, ids));
  }

  toggle(i) {
    this.set(toggle(this.list, i));
  }

  drop(i) {
    this.set(drop(this.list, i));
  }

  showAll() {
    this.set(showAll(this.list));
  }

  /** «Очистить список»: всё показать, строки убрать. */
  clear() {
    this.set([]);
  }

  /** «Показать» в карточке: выключить все записи с этой поверхностью. */
  reveal(id) {
    this.set(reveal(this.list, id));
  }

  set(list) {
    this.list = list;
    this.apply();
  }

  /** Слои мешам по нынешнему списку и перерисовка списка: после смены набора мешей (секции, фрагменты — main.js resplit)
   *  в строках меняется «есть из всего». Список тот же — ни хранилище, ни onChange не нужны. */
  layer() {
    const hidden = (id) => this.ids.has(id) || this.ids.has(homeOf(id)); // скрыта секция — скрыты и плитки, на которые её разрезали
    for (const [id, mesh] of this.meshes) mesh.layers.set(hidden(id) || this.gone?.(id) ? LAYER : 0);
    this.draw();
  }

  /** Список сменился: слои всем мешам, список и значок, запись в хранилище; затем onChange. */
  apply() {
    this.ids = hiddenIds(this.list);
    this.layer();
    try {
      localStorage.setItem(KEY, JSON.stringify(this.list));
    } catch { /* закрытое хранилище: список живёт до перезагрузки */ }
    this.onChange?.();
  }

  /** Блок «Скрыто» в «Вид»: строка — глаз, подпись, сколько поверхностей (есть в сцене из записанных), ✕. Число скрытых
   *  сейчас записей — значком на «Вид» полосы. */
  draw() {
    const objects = this.data.objects, hidden = count(this.list);
    $("#hiddenBox").hidden = !this.list.length;
    $("#hideCount").textContent = hidden || "";
    $("[data-hide=all]").disabled = !hidden;
    $("#hiddenList").innerHTML = this.list.map(({ label, ids, on }, i) => {
      const here = ids.filter((id) => id in objects).length;
      return `<div class="g-row${on ? "" : " off"}"><button data-hide="toggle" data-i="${i}" aria-pressed="${on}" aria-label="Скрыто"`
        + ` title="${on ? "Показать; строка останется в списке" : "Скрыть снова"}">${eye(on ? "eye-off" : "eye")}</button>`
        + `<span title="${esc(label)}">${esc(label)}</span>`
        + `<small title="${here === ids.length ? "Поверхностей" : "Есть в сцене из записанных: остальных сейчас нет — стену разрезали или склеили, модель сменилась"}">${here === ids.length ? ids.length : `${here} из ${ids.length}`}</small>`
        + `<button data-hide="drop" data-i="${i}" title="Показать и убрать из списка" aria-label="Убрать из списка">✕</button></div>`;
    }).join("");
  }

  button(event) {
    const el = event.target.closest("[data-hide]");
    if (!el) return;
    const act = el.dataset.hide, i = Number(el.dataset.i);
    if (act === "toggle") this.toggle(i);
    else if (act === "drop") this.drop(i);
    else if (act === "all") this.showAll();
    else if (act === "clear") this.clear();
  }
}
