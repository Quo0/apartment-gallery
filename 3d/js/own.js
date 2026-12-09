// Свои материалы ленты «Материалы»: фото → рисунок поверхности, как у образцов библиотеки — серый тон с gain, цвет даёт
// материал (pipeline/textures.py: agt(), flatten, save_grey, thumb). Поля: название, размер фото на поверхности в мм,
// описание, ссылка, вкладки, блеск; обязательны фото и название (решение пользователя 2026-12-05). Живут в IndexedDB
// браузера (apartment-3d-own), едут в файле сохранений (saves.js) и пакетом изменений в Blender (sync.js → pipeline/
// site_sync.py пишет textures/<имя>.jpg). Имя рисунка — own-<12 hex SHA-256 файла фото>: одно фото — одно имя.
// Первая половина — без DOM (tests/web/own.test.mjs), вторая — обработка фото на холсте и форма.
import { Store } from "./myphotos.js";

export const NAME = /^own-[0-9a-f]{12}$/;
export const TABS = [["floors", "Полы"], ["walls", "Стены"], ["tiles", "Плитка"], ["furniture", "Мебель"], ["stone", "Камень"]];
export const GLOSS = [[null, "Не задан"], [0.08, "Глянец"], [0.4, "Полуматовый"], [0.8, "Матовый"]]; // шероховатость, как у AGT
const DATA = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/; // картинки — только JPEG data URL: без кавычек и скобок, CSS url() их не порвёт
const LINK = /^https?:\/\/\S+$/;
const SIDE = 1024; // px по длинной стороне рисунка, как у плитки KERAMA MARAZZI
const THUMB = 128; // px миниатюры в ленте

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const LUT = Float32Array.from({ length: 256 }, (_, i) => lin(i / 255));
const hex = (rgb) => `#${rgb.map((c) => Math.round(srgb(Math.min(1, Math.max(0, c))) * 255).toString(16).padStart(2, "0")).join("")}`;

/** Квантиль q массива (без интерполяции между соседями — на миллионе точек разницы нет). */
export function quantile(values, q) {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.round(q * (sorted.length - 1)))];
}

/** Решение 6×6 Гауссом с выбором главного элемента. */
function solve(a, b) {
  const n = b.length, m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let best = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[best][col])) best = row;
    [m[col], m[best]] = [m[best], m[col]];
    if (Math.abs(m[col][col]) < 1e-12) continue;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = m[row][col] / m[col][col];
      for (let k = col; k <= n; k++) m[row][k] -= f * m[col][k];
    }
  }
  return m.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[n] / row[i]));
}

/** Порт textures.flatten: перепад света на фото — плавная поверхность второй степени по логарифму яркости — вычитается,
 *  иначе при зеркальном повторе на стыке картинок шов. Мелкий рисунок остаётся. light — яркость, строки сверху вниз. */
export function flatten(light, w, h) {
  const ata = Array.from({ length: 6 }, () => new Float64Array(6)), atb = new Float64Array(6), log = new Float64Array(light.length);
  const basis = new Float64Array(6);
  let sum = 0;
  for (let j = 0; j < h; j++) {
    const y = j / h - 0.5;
    for (let i = 0; i < w; i++) {
      const x = i / w - 0.5, k = j * w + i, v = Math.log(Math.max(light[k], 1e-4));
      log[k] = v;
      sum += v;
      basis[0] = 1; basis[1] = x; basis[2] = y; basis[3] = x * x; basis[4] = x * y; basis[5] = y * y;
      for (let a = 0; a < 6; a++) {
        atb[a] += basis[a] * v;
        for (let c = a; c < 6; c++) ata[a][c] += basis[a] * basis[c];
      }
    }
  }
  for (let a = 0; a < 6; a++) for (let c = 0; c < a; c++) ata[a][c] = ata[c][a];
  const [c0, c1, c2, c3, c4, c5] = solve(ata, atb), mean = sum / light.length, out = new Float32Array(light.length);
  for (let j = 0; j < h; j++) {
    const y = j / h - 0.5;
    for (let i = 0; i < w; i++) {
      const x = i / w - 0.5, k = j * w + i;
      out[k] = Math.exp(log[k] - (c0 + c1 * x + c2 * y + c3 * x * x + c4 * x * y + c5 * y * y) + mean);
    }
  }
  return out;
}

/** Пиксели фото (RGBA, sRGB, строки сверху вниз) → { tone, gain, color }: tone — линейный множитель 0..1 (яркость без
 *  перепада света, светлое — 1 по квантилю 0,995), gain = 1 / медиана тона, color — цвет материала sRGB: средний цвет фото,
 *  так что цвет × тон × gain в среднем даёт само фото. Как agt() в textures.py, только цвет берётся с фото. */
export function toneOf(rgba, w, h) {
  const n = w * h, light = new Float32Array(n), sum = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    const r = LUT[rgba[4 * k]], g = LUT[rgba[4 * k + 1]], b = LUT[rgba[4 * k + 2]];
    light[k] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum[0] += r; sum[1] += g; sum[2] += b;
  }
  const flat = flatten(light, w, h), top = quantile(flat, 0.995) || 1;
  const tone = flat.map((v) => Math.min(1, v / top));
  const median = quantile(tone, 0.5) || 1;
  let mean = 0;
  for (const v of tone) mean += v;
  mean = mean / n || 1;
  return { tone, gain: Math.round(1000 / median) / 1000, color: hex(sum.map((s) => (s / n) * (median / mean))) };
}

/** Запись годится: имя, картинки, размер, gain, цвет, ссылка — чужой файл сохранений не подсунет ни путь, ни скрипт. */
export function valid(record) {
  return Boolean(record && typeof record === "object" && NAME.test(record.id) && typeof record.title === "string" && record.title.trim()
    && DATA.test(record.image) && DATA.test(record.thumb) && /^#[0-9a-f]{6}$/.test(record.color)
    && Array.isArray(record.size) && record.size.length === 2 && record.size.every((v) => Number.isFinite(v) && v > 0)
    && Number.isFinite(record.gain) && record.gain > 0
    && (record.note == null || typeof record.note === "string") && (!record.link || LINK.test(record.link))
    && (record.roughness == null || (Number.isFinite(record.roughness) && record.roughness >= 0 && record.roughness <= 1))
    && (record.tabs == null || (Array.isArray(record.tabs) && record.tabs.every((tab) => TABS.some(([id]) => id === tab)))));
}

/** Рисунки своих материалов → data.patterns: та же мета, что у рисунков библиотеки в index.json, плюс картинка и миниатюра
 *  data URL (materials.js и catalog.js берут их вместо src и миниатюры библиотеки). Фото не бесшовное — зеркальный повтор. */
export function register(data, list) {
  for (const r of list) data.patterns[r.id] = { size: r.size, gain: r.gain, ext: "jpg", mirror: true, own: true, title: r.title, url: r.image, thumb: r.thumb };
}

/** Убрать рисунок своего материала; рисунок из экспорта (без url) остаётся. */
export function unregister(data, id) {
  if (data.patterns[id]?.url) delete data.patterns[id];
}

/** Картинки для пакета изменений (sync.js): только рисунки, которые носят материалы набора. site_sync.py пишет их в textures/. */
export function pack(list, variant) {
  const used = new Set(Object.values(variant.materials ?? {}).map((props) => props.pattern));
  return Object.fromEntries(list.filter((r) => used.has(r.id)).map((r) => [r.id, {
    size: r.size, gain: r.gain, title: r.title, ...(r.note ? { note: r.note } : {}), ...(r.link ? { link: r.link } : {}), image: r.image, thumb: r.thumb }]));
}

/** Импорт из файла сохранений: годные записи, которых нет в list. */
export function merge(list, incoming) {
  const have = new Set(list.map((r) => r.id));
  return (Array.isArray(incoming) ? incoming : []).filter((r) => valid(r) && !have.has(r.id) && have.add(r.id));
}

// --- браузер: обработка фото и форма ---

/** Файл фото → { id, image, thumb, gain, color, aspect }: серый JPEG тона не больше SIDE px, миниатюра — тон × gain
 *  (как lib/<рисунок>.jpg: цвет кладёт CSS), aspect — высота / ширина. */
export async function process(file) {
  const bytes = await file.arrayBuffer();
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const bitmap = await createImageBitmap(new Blob([bytes], { type: file.type }));
  const scale = Math.min(1, SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h }), g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const pixels = g.getImageData(0, 0, w, h), { tone, gain, color } = toneOf(pixels.data, w, h);
  const grey = (times) => {
    for (let k = 0; k < tone.length; k++) {
      const v = Math.round(srgb(Math.min(1, tone[k] * times)) * 255);
      pixels.data[4 * k] = pixels.data[4 * k + 1] = pixels.data[4 * k + 2] = v;
      pixels.data[4 * k + 3] = 255;
    }
    g.putImageData(pixels, 0, 0);
  };
  grey(1);
  const image = canvas.toDataURL("image/jpeg", 0.85);
  grey(gain);
  const side = Math.min(w, h), small = Object.assign(document.createElement("canvas"), { width: THUMB, height: THUMB });
  small.getContext("2d").drawImage(canvas, (w - side) / 2, (h - side) / 2, side, side, 0, 0, THUMB, THUMB);
  return { id: `own-${digest.slice(0, 12)}`, image, thumb: small.toDataURL("image/jpeg", 0.85), gain, color, aspect: h / w };
}

const byTime = (a, b) => a.time - b.time;

/** Свои материалы в памяти и в хранилище браузера; onChange(id) — после добавления, правки и удаления. */
export class Own {
  constructor({ data, toast }) {
    Object.assign(this, { data, toast });
    this.store = new Store("apartment-3d-own", ["own"]);
    this.list = [];
    this.onChange = null;
  }

  async load() {
    this.list = (await this.store.all("own")).filter(valid).sort(byTime);
    register(this.data, this.list);
  }

  async put(record) {
    await this.store.put("own", record);
    this.list = [...this.list.filter((r) => r.id !== record.id), record].sort(byTime);
    register(this.data, [record]);
    this.onChange?.(record.id);
  }

  async remove(id) {
    await this.store.remove("own", id);
    this.list = this.list.filter((r) => r.id !== id);
    unregister(this.data, id);
    this.onChange?.(id);
  }

  /** Из файла сохранений: незнакомые записи → хранилище; число добавленных. */
  async add(incoming) {
    const added = merge(this.list, incoming);
    for (const record of added) await this.store.put("own", record);
    if (!added.length) return 0;
    this.list = [...this.list, ...added].sort(byTime);
    register(this.data, added);
    this.onChange?.(null);
    return added.length;
  }

  /** Новый материал из файла фото и полей формы { title, size?, note?, link?, tabs?, roughness? }; size по умолчанию —
   *  600 мм по ширине, высота по пропорции фото. */
  async create(file, fields) {
    const photo = await process(file);
    const size = fields.size ?? [600, Math.round(600 * photo.aspect)];
    const record = this.recordOf({ ...photo, time: Date.now() }, { ...fields, size });
    await this.put(record);
    return record;
  }

  recordOf(base, { title, size, note, link, tabs, roughness }) {
    return { id: base.id, title: title.trim().slice(0, 80), ...(note?.trim() ? { note: note.trim().slice(0, 300) } : {}),
             ...(link?.trim() ? { link: link.trim() } : {}), tabs: tabs ?? [], roughness: roughness ?? null,
             size: size.map((v) => Math.round(v)), color: base.color, gain: base.gain, image: base.image, thumb: base.thumb, time: base.time };
  }

  /** Форма: record — правка своего материала (фото не меняется: новое фото — новый материал), без него — новый. */
  open(record = null) {
    const d = this.dialog ?? this.build();
    const $ = (id) => d.querySelector(`#${id}`);
    this.editing = record;
    this.photo = null;
    $("ownHead").textContent = record ? "Свой материал — правка" : "Свой материал";
    $("ownFile").disabled = Boolean(record);
    $("ownFile").value = "";
    $("ownDropText").textContent = record ? "Фото не меняется: новое фото — новый материал" : "Фото: выбери файл, перетащи сюда или вставь Ctrl+V";
    this.preview(record);
    $("ownTitle").value = record?.title ?? "";
    $("ownW").value = record?.size[0] ?? "";
    $("ownH").value = record?.size[1] ?? "";
    $("ownNote").value = record?.note ?? "";
    $("ownLink").value = record?.link ?? "";
    for (const box of d.querySelectorAll(".own-tabs input")) box.checked = Boolean(record?.tabs?.includes(box.value));
    for (const radio of d.querySelectorAll("[name=ownGloss]")) radio.checked = radio.value === String(record?.roughness ?? "");
    $("ownDelete").hidden = !record;
    this.ready();
    d.showModal();
    $("ownTitle").focus();
  }

  build() {
    const d = this.dialog = document.createElement("dialog");
    d.id = "ownForm";
    d.innerHTML = `
      <form class="own-form" method="dialog">
        <h3 id="ownHead">Свой материал</h3>
        <label class="own-drop" id="ownDrop"><input type="file" accept="image/*" id="ownFile"><span class="own-thumb" id="ownThumb"></span><span id="ownDropText"></span></label>
        <label class="own-field">Название<input id="ownTitle" maxlength="80" autocomplete="off"></label>
        <div class="own-row">
          <label class="own-field">Ширина, мм<input id="ownW" type="number" min="10" max="20000" step="1"></label>
          <label class="own-field">Высота, мм<input id="ownH" type="number" min="10" max="20000" step="1"></label>
        </div>
        <p class="sum">Сколько занимает фото на поверхности: столько и повторяется рисунок.</p>
        <label class="own-field">Описание <small>необязательно</small><textarea id="ownNote" rows="2" maxlength="300"></textarea></label>
        <label class="own-field">Ссылка <small>необязательно</small><input id="ownLink" type="url" placeholder="https://…" autocomplete="off"></label>
        <div class="own-field">Вкладки <small>необязательно; ни одной — во всех</small>
          <div class="own-tabs">${TABS.map(([id, label]) => `<label><input type="checkbox" class="check" value="${id}"><span>${label}</span></label>`).join("")}</div></div>
        <div class="own-field">Блеск <small>не задан — блеск поверхности остаётся</small>
          <div class="seg" role="radiogroup" aria-label="Блеск">${GLOSS.map(([value, label]) => `<label><input type="radio" name="ownGloss" value="${value ?? ""}">${label}</label>`).join("")}</div></div>
        <div class="own-acts"><button type="button" class="btn btn-danger" id="ownDelete">Удалить</button><span></span>
          <button type="button" class="btn" id="ownCancel">Отмена</button><button type="submit" class="btn btn-primary" id="ownSave">Сохранить</button></div>
      </form>`;
    document.body.append(d);
    const $ = (id) => d.querySelector(`#${id}`);
    const take = (file) => file?.type.startsWith("image/") && !this.editing && this.take(file);
    $("ownFile").addEventListener("change", (event) => take(event.target.files[0]));
    const drop = $("ownDrop");
    drop.addEventListener("dragover", (event) => (event.preventDefault(), drop.classList.add("over")));
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (event) => (event.preventDefault(), drop.classList.remove("over"), take(event.dataTransfer.files[0])));
    d.addEventListener("paste", (event) => {
      const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) (event.preventDefault(), take(file));
    });
    $("ownW").addEventListener("input", () => {
      if (this.photo && $("ownW").value > 0) $("ownH").value = Math.round($("ownW").value * this.photo.aspect);
    });
    d.addEventListener("input", () => this.ready());
    $("ownCancel").addEventListener("click", () => d.close());
    $("ownDelete").addEventListener("click", () => this.drop());
    d.querySelector("form").addEventListener("submit", (event) => (event.preventDefault(), this.submit()));
    return d;
  }

  async take(file) {
    const $ = (id) => this.dialog.querySelector(`#${id}`);
    $("ownDropText").textContent = "Обрабатываю фото…";
    try {
      this.photo = await process(file);
    } catch {
      this.photo = null;
      $("ownDropText").textContent = "Не получилось прочитать картинку — другое фото?";
      return this.ready();
    }
    $("ownDropText").textContent = `${file.name || "Фото"} — выбрать другое`;
    if (!($("ownW").value > 0)) $("ownW").value = 600;
    $("ownH").value = Math.round($("ownW").value * this.photo.aspect);
    this.preview(this.photo);
    this.ready();
  }

  preview(photo) {
    const thumb = this.dialog.querySelector("#ownThumb");
    thumb.style.backgroundColor = photo?.color ?? "";
    thumb.style.backgroundImage = photo ? `url('${photo.thumb}')` : "";
  }

  ready() {
    const $ = (id) => this.dialog.querySelector(`#${id}`);
    $("ownSave").disabled = !((this.photo || this.editing) && $("ownTitle").value.trim() && $("ownW").value > 0 && $("ownH").value > 0);
  }

  async submit() {
    const d = this.dialog, $ = (id) => d.querySelector(`#${id}`);
    const link = $("ownLink").value.trim();
    if (link && !LINK.test(link)) return this.toast("Ссылка — адрес с http:// или https://");
    const gloss = d.querySelector("[name=ownGloss]:checked")?.value;
    const fields = { title: $("ownTitle").value, size: [+$("ownW").value, +$("ownH").value], note: $("ownNote").value, link,
                     tabs: [...d.querySelectorAll(".own-tabs input:checked")].map((box) => box.value), roughness: gloss ? +gloss : null };
    const base = this.editing ?? { ...this.photo, time: Date.now() };
    const record = this.recordOf(base, fields);
    await this.put(record);
    d.close();
    this.toast(this.editing ? `«${record.title}» сохранён` : `«${record.title}» — в ленте, источник «Свои»`);
  }

  async drop() {
    const record = this.editing;
    if (!record || !window.confirm(`Удалить «${record.title}»? Поверхности с ним останутся этого цвета, без рисунка.`)) return;
    await this.remove(record.id);
    this.dialog.close();
    this.toast(`«${record.title}» удалён`);
  }
}

