// Объект — квартира, чьи данные показывает страница (plan/objects.md). window.OBJECT ставит web/object.js; без него
// (тесты логики в Node) — прежние имена и адреса.
const O = globalThis.OBJECT;

/** Ключ хранилища браузера для данных объекта: правки, сохранения, линейки, фото одного объекта не видны в другом. */
export const key = (name) => O?.key(name) ?? name;
/** Адрес файла объекта: o/<id>/<путь> (данные 3D — 3d/…, кадры — img/…). */
export const data = (path) => O?.data(path) ?? path;
/** "?o=<id>" для ссылок между режимами. */
export const query = O?.q ?? "";

/** Рисунки сайта: библиотека (web/3d/lib/tex/index.json, общая на все объекты) и рисунки объекта (apartment.json), у каждого —
 *  адрес картинки (src) и миниатюры (thumb). Рисунок объекта перекрывает одноимённый общий, как в Blender (paths.textures). */
export function patterns(shared, own) {
  const file = (name, meta) => `${name}.${meta.ext ?? "png"}`;
  const out = {};
  for (const [name, meta] of Object.entries(shared ?? {})) out[name] = { ...meta, src: `lib/tex/${file(name, meta)}`, thumb: meta.thumb ?? `lib/${name}.jpg` };
  for (const [name, meta] of Object.entries(own ?? {})) out[name] = { ...meta, src: data(`3d/tex/${file(name, meta)}`), thumb: meta.thumb ?? data(`lib/${name}.jpg`) };
  return out;
}
