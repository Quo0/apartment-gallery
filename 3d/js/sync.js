// Обратный перенос «сайт → модель»: всё, что на сайте отличается от Blender, одним пакетом. Агент читает его из буфера
// обмена или файла (pipeline/site_sync.py, скилл web-3d-sync) и делает сцену такой же. План — plan/site-sync.md.
// Первая половина файла — без DOM (её проверяет tests/web/sync.test.mjs), вторая — блок «В Blender» панели «Сохранения».
import { exportVariant } from "./edits.js";
import { key } from "./object.js";
import { pack } from "./own.js";

export const FORMAT = "apartment-3d-changes";
const MARK = key("apartment-3d-synced"); // пометка — у каждого объекта своя (web/3d/js/object.js)

/** Пакет изменений. table — раскраска сайта (painter.table); data — данные с действующими разрезами; source — они же,
 *  как пришли из экспорта (до деления стен): по baseline агент узнаёт, менялась ли сцена с тех пор; own — свои материалы:
 *  картинки тех, что носит отделка, едут полем textures (site_sync.py кладёт их в textures/).
 *  walls — у разрезанной стены длина и id секций; movesFrom — где предмет стоял в экспорте; glb — отпечаток glb экспорта
 *  (build меняется и при быстром обновлении отделки, glb — нет). */
export function bundle({ table, data, source, splits, walls, moves, movesFrom, removed = {}, own = [], id, made }) {
  const variant = exportVariant(table, data, "site-sync");
  return { format: FORMAT, version: 1, id, made, object: data.object ?? null, build: data.build, glb: data.glb ?? null, rev: data.rev ?? null,
           variant, baseline: source.current, splits, walls, moves, movesFrom, removed, textures: pack(own, variant) };
}

/** Текст пакета: JSON из одного ASCII — PowerShell 5.1 портит кириллицу, читая буфер обмена. */
export const text = (pack) => JSON.stringify(pack).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
/** Отделка состояния одной строкой: пресеты комнат и правки, ключи по порядку. Расстановка и разрезы не входят: после
 *  полного экспорта их записи уходят сами (предмет встал как в glb, стена разрезана в модели), а снимаются только правки отделки. */
export const lookOf = (state) => JSON.stringify(sorted({ choice: state.choice ?? {}, edits: state.edits ?? {} }));

/** Пакет из пометки mark перенесён в модель (synced — id из экспорта), и с копирования отделку не меняли. */
export const settled = (mark, synced, state) => Boolean(mark && synced && mark.id === synced && mark.state === lookOf(state));

/** Состояние без перенесённой отделки: комнаты — «как в Blender», правок нет. Расстановка и разрезы остаются:
 *  быстрое обновление glb не трогает, без них мебель и секции вернулись бы на старое место. */
export const cleared = (state) => ({ ...state, choice: {}, edits: { materials: {}, assign: {} } });

// --- блок «В Blender» ---

export class Sync {
  /** app: pack() → пакет (без id и made), getState(), toast(text). */
  constructor(app) {
    this.app = app;
    document.addEventListener("click", (event) => {
      const kind = event.target.closest("[data-sync]")?.dataset.sync;
      if (kind) this.send(kind === "file");
    });
  }

  /** Пометка последнего скопированного пакета: по ней сайт после нового экспорта снимет перенесённые правки. */
  static get mark() {
    try {
      return JSON.parse(localStorage.getItem(MARK) ?? "null");
    } catch {
      return null;
    }
  }

  static forget() {
    try {
      localStorage.removeItem(MARK);
    } catch { /* хранилище недоступно */ }
  }

  async send(asFile) {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const body = text({ ...this.app.pack(), id, made: new Date().toISOString() });
    let copied = false;
    if (!asFile) {
      try {
        await navigator.clipboard.writeText(body);
        copied = true;
      } catch { /* буфер недоступен — отдаём файлом: в prompt() пакет не влезет */ }
    }
    if (!copied) {
      const link = Object.assign(document.createElement("a"), { download: `${globalThis.OBJECT?.id ?? "apartment"}-changes-${new Date().toISOString().slice(0, 10)}.json`,
                                                                href: URL.createObjectURL(new Blob([body], { type: "application/json" })) });
      link.click();
      URL.revokeObjectURL(link.href);
    }
    try {
      localStorage.setItem(MARK, JSON.stringify({ id, state: lookOf(this.app.getState()) }));
    } catch { /* без пометки правки после переноса останутся — снять их можно руками */ }
    this.app.toast(copied ? "Изменения в буфере. Скажи агенту: «перенеси изменения с сайта»" : "Изменения скачаны файлом. Скажи агенту: «перенеси изменения с сайта» и назови файл");
  }
}
