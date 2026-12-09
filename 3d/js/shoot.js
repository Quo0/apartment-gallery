// Съёмка: кадры Full HD с точек съёмки (камер Blender) и текущего вида — прямо в браузере, с правками сайта.
// Раздел «Съёмка» полосы: свет и рисунок в кадре, текущий вид и камеры по комнатам галочками, «Мои фото»; кадры съёмки —
// поверх сцены (#shots): промпт комнаты по-русски и по-английски (prompt.js) с галочками подробностей, кадр — в буфер
// обмена или файлом, всё — одним zip; рядом с кадром — ответ нейросети (файл, перетаскивание, Ctrl+V) и «в проекцию».
// Сцену для кадра готовит main.js (shootScene): размер холста, свет, обводки; здесь — выбор, очередь, кадры, ответы.
// Последняя съёмка с ответами и свои фото живут в IndexedDB этого браузера (myphotos.js).
import { strToU8, zipSync } from "three/addons/libs/fflate.module.js";
import { Keys, PROVIDERS, check, edit, price, routerModels } from "./ai.js";
import { FIT, MyPhotos, Store, camOf, fitImage, lookOf } from "./myphotos.js";
import { key } from "./object.js";
import { OPTIONS, PRESETS, defaults, preset, presetOf, prompts } from "./prompt.js";

// { off: [id камер без галочки], view: снимать текущий вид, light: "studio" | "day", patterns, lang: "ru" | "en",
//   options: галочки промпта (prompt.OPTIONS; наборы — prompt.PRESETS),
//   ai: { mode: "self" | "key", provider, models: { провайдер: модель }, quality: "high" | "normal" } } — ключа здесь нет (ai.Keys)
const KEY = key("apartment-3d-shoot"); // галочки камер — у каждого объекта свои (web/3d/js/object.js)
const OUTSIDE = { id: "outside", label: "Снаружи", gallery: "outside" }; // вид с «Макета»: квартира без потолков
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="../icons.svg#i-${name}"/></svg>`;
const short = (cam) => cam.label.replace(/^.*? — (камера )?/, "");
const plural = (n, [one, few, many]) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
const FRAMES = ["кадр", "кадра", "кадров"];
const HOW = { squash: "сжат до 16:9", crop: "обрезан по центру до 16:9" }; // как фото другой пропорции уложено в кадр без выравнивания
const SIDES = ["frame", "answer", "mix"]; // мини-галерея: кадр, ответ, ответ поверх кадра
const LOOSE = 0.35; // сходство контуров ответа с кадром ниже этого — нейросеть перерисовала геометрию, проекция будет двоиться
const number = (value) => value.toFixed(2).replace(".", ",");
/** Как ответ уложен в кадр — подписью; со сверкой по кадру — и совпадение контуров. */
function howOf(answer) {
  const placed = { tuned: "выровнен по кадру и доведён по сетке", aligned: "выровнен по кадру" }[answer.how]
    ?? (HOW[answer.how] ? `${answer.size.join("×")}, ${HOW[answer.how]}` : answer.score != null ? "лёг на кадр как есть" : "");
  if (answer.score == null) return placed;
  return `${placed}, совпадение ${number(answer.score)}${answer.score < LOOSE ? " — мало: нейросеть изменила геометрию" : ""}`;
}
const pad = (n) => String(n).padStart(2, "0");
const stamp = (date, seconds) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${seconds ? pad(date.getSeconds()) : ""}`;
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const imageOf = (transfer) => [...(transfer?.files ?? [])].find((file) => file.type.startsWith("image/")) ?? null;
const PARALLEL = 2; // запросов к нейросети сразу: быстрее пачкой и без лимита запросов в минуту
const dollars = (value) => `$${value < 0.1 ? value.toFixed(3) : value.toFixed(2)}`.replace(".", ",");

function download(blob, name) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export class Shooter {
  /** app: { data, shots, roomOfCam, scene, here, table, moves, library, variants, variant, standing, toast, opened, onPhotos }.
   *  scene(options) — сцена для кадров (main.js); here() — комната, где стоит камера (null — снаружи); table() — painter.table;
   *  moves() — расстановка сайта; library — образцы ленты «Материалы» (ими промпт называет материалы); variants(room) —
   *  варианты отделки комнаты [{ key, label }], variant(room) — выбранный; standing() — точка съёмки, где стоим, или null;
   *  opened() — кадры показаны (телефон закрывает лист раздела); onPhotos() — свои фото сменились (проекция, «Фото с этой точки»). */
  constructor(app) {
    this.app = app;
    this.panel = document.querySelector('[data-panel="shoot"]');
    this.sheet = document.querySelector("#shots");
    this.cover = document.querySelector("#shootCover");
    // По умолчанию студийный свет (решение пользователя 2026-12-04): цвета ближе к материалам.
    this.prefs = { off: [], view: false, light: "studio", patterns: true, lang: "en", options: defaults(),
                   ai: { mode: "self", provider: "gemini", models: {}, quality: "high" } };
    try {
      const { full, ...saved } = JSON.parse(localStorage.getItem(KEY) ?? "{}");
      // до наборов: переключатель «Короткий | Подробный» (full) и галочки одного подробного — без развёрнутого пояснения
      const options = saved.options && "template" in saved.options ? saved.options
        : full ? { ...saved.options, template: true, known: false } : defaults();
      Object.assign(this.prefs, saved, { options: { ...defaults(), ...options }, ai: { ...this.prefs.ai, ...saved.ai } });
    } catch { /* закрытое хранилище: всё по умолчанию */ }
    if (!PROVIDERS[this.prefs.ai.provider]) this.prefs.ai.provider = "gemini";
    // нейросеть по ключу: ключи — отдельно от настроек; очередь кадров, по PARALLEL сразу
    this.keys = new Keys();
    this.queue = []; // [{ frame, done }] — ждут отправки
    this.running = new Set(); // кадры, которые сейчас рисуются (сами кадры, не id: у новой съёмки id те же)
    this.checked = new Set(); // ключи OpenAI, прошедшие проверку в этой вкладке (только в памяти)
    this.routed = null; // модели OpenRouter из его списка
    if (!app.data.light) this.prefs.light = "studio";
    this.batch = null; // последняя съёмка: { time, groups: Map ключ → группа, frames: [...] }
    this.tab = null; // открытая комната кадров
    this.target = null; // кадр, которому пойдёт Ctrl+V: под мышью или последний тронутый
    this.side = "frame"; // мини-галерея показывает кадр или ответ
    this.busy = false;
    this.opened = new Set(); // фото, у которых раскрыты метки вариантов: переживают перерисовку
    this.store = new Store(key("apartment-3d-photos")); // свои фото и съёмка — у каждого объекта свои
    this.mine = new MyPhotos(this.store);
    this.mine.onChange = () => {
      this.drawMine();
      if (!this.sheet.hidden) this.drawSheet();
      app.onPhotos?.();
    };
    this.ready = Promise.all([this.mine.load(), this.restore()]).then(() => this.draw()).then(() => this.realign());
    this.sheet.querySelector("#shOptions").innerHTML = [["text", "Текст"], ["materials", "Материалы"]].map(([group, title]) => `<div><small>${title}</small>`
      + OPTIONS.filter((o) => o.group === group).map(({ id, label, hint }) => `<label class="opt" title="${esc(hint)}">`
      + `<input type="checkbox" class="check" data-shoot-option="${id}"><span>${esc(label)}</span></label>`).join("") + "</div>").join("");
    this.sheet.querySelector("#shPresets").innerHTML = PRESETS.map(({ id, label, hint }) =>
      `<button data-shoot="preset" data-preset="${id}" aria-pressed="false" title="${esc(hint)}">${esc(label)}</button>`).join("");
    this.panel.querySelector("#shProvider").innerHTML = Object.entries(PROVIDERS).map(([id, { label }]) => `<option value="${id}">${label}</option>`).join("");
    // ключ — по мере ввода; в настройки (localStorage apartment-3d-shoot) не попадает
    this.panel.querySelector("#shKey").addEventListener("input", (event) => {
      this.keys.set(this.prefs.ai.provider, event.target.value.trim(), this.panel.querySelector("#shRemember").checked);
      this.drawAi();
    });
    this.draw();
    document.addEventListener("click", (event) => this.click(event));
    document.addEventListener("toggle", (event) => {
      const id = event.target.dataset?.vars;
      if (id) event.target.open ? this.opened.add(id) : this.opened.delete(id);
    }, true);
    document.addEventListener("change", (event) => this.change(event));
    this.sheet.querySelector("#shPrompt").addEventListener("input", (event) => {
      const group = this.batch?.groups.get(this.tab);
      if (group) group.edited[this.prefs.lang] = event.target.value;
      this.drawEdited(group);
      this.keepLater();
    });
    // ответ нейросети: Ctrl+V — кадру под мышью (в мини-галерее — открытому), файлы — перетаскиванием
    this.sheet.addEventListener("pointerover", (event) => {
      const row = event.target.closest("[data-row]");
      if (row && row.dataset.row !== this.target) this.aim(row.dataset.row);
    });
    document.addEventListener("paste", (event) => this.paste(event));
    this.sheet.addEventListener("dragover", (event) => {
      if (![...event.dataTransfer.types].includes("Files")) return;
      event.preventDefault();
      const cell = event.target.closest("[data-answer]");
      for (const el of this.sheet.querySelectorAll(".sh-answer.over")) if (el !== cell) el.classList.remove("over");
      cell?.classList.add("over");
    });
    this.sheet.addEventListener("dragleave", (event) => event.target.closest?.("[data-answer]")?.classList.remove("over"));
    this.sheet.addEventListener("drop", (event) => this.drop(event));
    this.viewer = this.sheet.querySelector("#shView");
    this.viewer.addEventListener("click", (event) => event.target === this.viewer && this.view(null)); // клик мимо кадра — закрыть
    // Мини-галерея перехватывает свои клавиши раньше всех (захват): ←/→ — соседний кадр, ↑/↓ — кадр или ответ,
    // пробел — «Выбран», Esc — закрыть. Пробел глотается и на отпускании: иначе он ещё раз нажал бы кнопку под фокусом.
    window.addEventListener("keyup", (event) => {
      if (!this.viewer.hidden && event.code === "Space") (event.preventDefault(), event.stopPropagation());
    }, true);
    window.addEventListener("keydown", (event) => {
      if (!this.viewer.hidden && /^(Escape|Arrow(Left|Right|Up|Down)|Space)$/.test(event.code)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.code === "Escape") this.view(null);
        else if (event.code === "Space") this.pick(this.viewing);
        else if (event.code === "ArrowUp" || event.code === "ArrowDown") this.flip(null, event.code === "ArrowUp" ? -1 : 1);
        else this.step(event.code === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (event.code !== "Escape") return;
      if (this.busy) this.stop = true;
      else if (!this.sheet.hidden && !event.target.closest?.("textarea, input[type=text], input[type=search]")) this.show(false); // в тексте Esc — его
    }, true);
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.prefs));
    } catch { /* выбор просто не запомнится */ }
  }

  /** Что снять, по порядку: текущий вид (null) — первым, пока камера на месте, затем отмеченные камеры по комнатам. */
  get picked() {
    const off = new Set(this.prefs.off);
    const cams = this.app.data.rooms.flatMap((room) => this.camsOf(room.id)).filter((cam) => !off.has(cam.id));
    return this.prefs.view ? [null, ...cams] : cams;
  }

  camsOf(room) {
    return this.app.shots.filter((cam) => this.app.roomOfCam(cam) === room);
  }

  camLabel(id) {
    const cam = this.app.shots.find((c) => c.id === id);
    return cam ? `${this.app.data.rooms.find((r) => r.id === this.app.roomOfCam(cam))?.label} — ${short(cam)}` : id;
  }

  /** Панель раздела: настройки кадра, текущий вид и камеры, «Мои фото». */
  draw() {
    const { data } = this.app, off = new Set(this.prefs.off);
    this.panel.querySelector(`input[name=shLight][value=${this.prefs.light}]`).checked = true;
    this.panel.querySelector("input[name=shLight][value=day]").disabled = !data.light;
    this.panel.querySelector("#shDayRow").title = data.light ? `Дневной — свет запечён ${data.light.date}: солнце из окон, небо и лампы. Студийный — ровный, цвета ближе к материалам` : "Свет не запечён: только студийный";
    this.panel.querySelector("#shPatterns").checked = this.prefs.patterns;
    const opened = new Set([...this.panel.querySelectorAll("details[open]")].map((box) => box.dataset.shootRoom));
    const view = `<label class="opt shoot-view" title="Кадр оттуда, где стоишь, тем же объективом в 16:9. В ходьбе — комната под камерой, с «Макета» — вид снаружи">`
      + `<input type="checkbox" class="check" data-shoot-view${this.prefs.view ? " checked" : ""}><span>Текущий вид</span><span class="n">где стоишь</span></label>`;
    this.panel.querySelector("#shCams").innerHTML = view + data.rooms.map((room) => {
      const cams = this.camsOf(room.id), on = cams.filter((cam) => !off.has(cam.id)).length;
      const rows = cams.map((cam) => `<label class="opt"><input type="checkbox" class="check" data-shoot-cam="${esc(cam.id)}"${off.has(cam.id) ? "" : " checked"}><span>${esc(short(cam))}</span></label>`);
      return `<details class="cams shoot" data-shoot-room="${esc(room.id)}"${opened.has(room.id) ? " open" : ""}><summary>`
        + `<input type="checkbox" class="check" data-shoot-all="${esc(room.id)}" aria-label="Все камеры: ${esc(room.label)}"${on === cams.length ? " checked" : ""}>`
        + `${esc(room.label)}<span class="n">${on}/${cams.length}</span></summary>${rows.join("")}</details>`;
    }).join("");
    for (const box of this.panel.querySelectorAll("[data-shoot-all]")) {
      const cams = this.camsOf(box.dataset.shootAll), on = cams.filter((cam) => !off.has(cam.id)).length;
      box.indeterminate = on > 0 && on < cams.length;
    }
    const n = this.picked.length, go = this.panel.querySelector("[data-shoot=go]");
    go.textContent = !n ? "Ничего не отмечено" : `${this.byKey ? "Снять и обработать" : "Снять отмеченные"} — ${n} ${plural(n, FRAMES)}`;
    go.disabled = !n || this.busy;
    this.drawAi();
    const open = this.panel.querySelector("[data-shoot=open]"), count = this.batch?.frames.length ?? 0;
    open.hidden = !count;
    open.textContent = `Кадры съёмки — ${count}`;
    this.drawMine();
  }

  // --- нейросеть по ключу ---

  get byKey() {
    return this.prefs.ai.mode === "key";
  }

  /** Провайдер, модель и качество, как выбраны сейчас. */
  get ai() {
    const { provider, models, quality } = this.prefs.ai;
    return { provider, model: models[provider] || PROVIDERS[provider].model, quality };
  }

  /** Оценка цены n кадров словами: «≈ $0,050 за кадр, за 8 — ≈ $0,40»; модели нет в таблице — так и сказать. */
  costOf(n) {
    const { model, quality } = this.ai, one = price(model, quality);
    if (one == null) return "цена этой модели неизвестна — смотри у провайдера";
    return `≈ ${dollars(one)} за кадр${n > 1 ? `, за ${n} — ≈ ${dollars(one * n)}` : ""}`;
  }

  /** Блок «Обработка» в панели: «Сам» / «По ключу», провайдер, модель, качество, ключ, цена. */
  drawAi() {
    const { panel } = this, { provider, model, quality } = this.ai, info = PROVIDERS[provider];
    panel.querySelector(`input[name=shAi][value=${this.prefs.ai.mode}]`).checked = true;
    panel.querySelector("#shAiBox").hidden = !this.byKey;
    if (!this.byKey) return;
    panel.querySelector("#shProvider").value = provider;
    // модель — список провайдера и «Другая…»: своя — в поле под списком (выбрана «Другая…» или модели нет в списке)
    const models = provider === "openrouter" && this.routed?.length ? [...new Set([...info.models, ...this.routed])] : info.models;
    const own = this.ownModel === provider || !models.includes(model), select = panel.querySelector("#shModel");
    select.innerHTML = models.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("") // первая — по умолчанию
      + '<option value="">Другая…</option>';
    select.value = own ? "" : model;
    const row = panel.querySelector("#shModelOwn"), field = row.querySelector("input");
    row.hidden = !own;
    if (document.activeElement !== field) field.value = models.includes(model) ? "" : model;
    panel.querySelector(`input[name=shQuality][value=${quality}]`).checked = true;
    const key = this.keys.get(provider), box = panel.querySelector("#shKey");
    if (document.activeElement !== box) box.value = key;
    panel.querySelector("#shRemember").checked = this.keys.remembered(provider);
    panel.querySelector("[data-shoot=forget]").disabled = !key;
    const n = this.picked.length;
    panel.querySelector("#shAiNote").innerHTML = `${esc(this.costOf(n))}. Каждый кадр — платный запрос: лучше отдельный ключ с лимитом трат `
      + `(<a href="${info.keys}" target="_blank" rel="noopener">где взять ключ ${info.label}</a>). Ключ уходит только в ${info.label} — `
      + "не в ссылки, сохранения и файлы; без «Запомнить» он забудется, когда закроешь вкладку. Промпт — открытой вкладки языка в окне кадров.";
  }

  /** Кадры ids — нейросети: в очередь, по PARALLEL сразу. → обещание, что все они дошли (ответом или ошибкой). */
  process(ids) {
    const { provider } = this.ai;
    if (!this.keys.get(provider)) {
      this.app.toast(`Нужен ключ ${PROVIDERS[provider].label}: «Съёмка» → «Обработка» → «Ключ»`);
      return Promise.resolve();
    }
    const waits = [];
    for (const id of ids) {
      const frame = this.batch?.frames.find((f) => f.id === id);
      if (!frame || this.running.has(frame) || this.queue.some((q) => q.frame === frame)) continue;
      frame.ai = { state: "wait" };
      waits.push(new Promise((done) => this.queue.push({ frame, done })));
    }
    this.pump();
    if (!this.sheet.hidden) this.drawSheet();
    return Promise.all(waits);
  }

  pump() {
    while (this.running.size < PARALLEL && this.queue.length) {
      const { frame, done } = this.queue.shift();
      this.running.add(frame);
      this.send(frame).finally(() => {
        this.running.delete(frame);
        done();
        this.pump();
      });
    }
    clearInterval(this.ticker);
    if (this.running.size) this.ticker = setInterval(() => this.tick(), 1000); // секунды «рисует…» в ячейках
  }

  tick() {
    for (const el of this.sheet.querySelectorAll("[data-ai-time]")) {
      const frame = this.batch?.frames.find((f) => f.id === el.dataset.aiTime);
      if (frame?.ai?.started) el.textContent = `${Math.round((Date.now() - frame.ai.started) / 1000)} с`;
    }
  }

  /** Один кадр — нейросети; ответ ложится, как присланный руками (answer: выравнивание по кадру). Ключ не подошёл или
   *  кончились деньги — остальные кадры очереди не отправляются: им та же ошибка. */
  async send(frame) {
    if (!this.batch?.frames.includes(frame)) return;
    const { id } = frame, { provider, model, quality } = this.ai, key = this.keys.get(provider), group = this.batch.groups.get(frame.key);
    frame.ai = { state: "busy", started: Date.now(), provider };
    if (!this.sheet.hidden) this.drawSheet();
    try {
      if (!this.checked.has(key)) {
        await check({ provider, key });
        if (provider === "openai") this.checked.add(key);
      }
      const { blob, cost } = await edit({ provider, key, model, quality, image: frame.blob, prompt: this.promptOf(group, this.prefs.lang) });
      if (!this.batch?.frames.includes(frame)) return; // съёмку заменили, пока рисовалось
      delete frame.ai;
      const ext = { "image/jpeg": "jpg", "image/webp": "webp" }[blob.type] ?? "png";
      await this.answer(id, new File([blob], `${frame.id}-${provider}.${ext}`, { type: blob.type }), { provider, model, cost });
    } catch (error) {
      frame.ai = { state: "error", message: error.message };
      if (error.fatal) {
        for (const { frame: rest, done } of this.queue.splice(0)) {
          rest.ai = { state: "error", message: `не отправлен: ${error.message}` };
          done();
        }
      }
      if (!this.sheet.hidden) this.drawSheet();
    }
  }

  /** Кадры без ответа и не в работе — для «Обработать по ключу». */
  get unanswered() {
    return (this.batch?.frames ?? []).filter((frame) => !frame.answer && !this.running.has(frame) && !this.queue.some((q) => q.frame === frame));
  }

  /** Пачка — с подтверждением и ценой; один кадр («Обработать», «Ещё раз») — без. */
  confirmSend(n) {
    const { provider, model } = this.ai;
    return confirm(`Отправить ${n} ${plural(n, FRAMES)} в ${PROVIDERS[provider].label} (${model})? Это платно: ${this.costOf(n)}.`);
  }

  /** Варианты отделки, где показывается своё фото: строкой «в проекции: как в Blender», по клику — метки всех вариантов
   *  комнаты (нажатая — фото показывается в этом варианте). last — последнюю метку не снимать (из «Мои фото» убирает ✕). */
  chips(photo, last = false) {
    if (!photo.room) return "";
    const variants = this.app.variants(photo.room), open = this.opened.has(photo.id);
    const shown = variants.filter(({ key }) => photo.variants.includes(key)).map(({ label }) => label).join(", ") || "нигде";
    const chips = variants.map(({ key, label }) => {
      const on = photo.variants.includes(key);
      return `<button class="chip" data-mine-variant="${esc(key)}" data-photo-id="${esc(photo.id)}" aria-pressed="${on}"${on && last && photo.variants.length === 1 ? " disabled" : ""}`
        + ` title="${esc(label)}: ${on ? "фото показывается в этом варианте; снять — не показывать" : "показывать это фото и в этом варианте"}">${esc(label)}</button>`;
    }).join("");
    return `<details class="mine-vars" data-vars="${esc(photo.id)}"${open ? " open" : ""}><summary title="В каких вариантах отделки комнаты фото показывается в проекции и в «Фото с этой точки»">`
      + `в проекции: <b>${esc(shown)}</b></summary><div class="mine-chips">${chips}</div></details>`;
  }

  /** «Мои фото» в панели: миниатюра, камера (у неразобранного — выбор), метки вариантов, ✕. */
  drawMine() {
    const list = this.mine.list, box = this.panel.querySelector("#mineList");
    this.panel.querySelector("#mineCount").textContent = list.length || "";
    const cams = this.app.shots.map((cam) => `<option value="${esc(cam.id)}">${esc(this.camLabel(cam.id))}</option>`).join("");
    box.innerHTML = list.length ? list.map((photo) => `<div class="mine-row">
        <img src="${this.mine.url(photo)}" alt="" title="${esc(photo.name ?? "")}">
        <div class="mine-main">${photo.cam ? `<b>${esc(this.camLabel(photo.cam))}</b>`
          : `<select data-mine-cam="${esc(photo.id)}" aria-label="Камера фото"><option value="">Какая камера?</option>${cams}</select>`}
          ${this.chips(photo, true)}</div>
        <button class="btn btn-icon btn-quiet" data-mine-remove="${esc(photo.id)}" aria-label="Убрать фото" title="Убрать фото из этого браузера">${icon("x")}</button></div>`).join("")
      : '<p class="sync-note">Пока пусто. Ответ нейросети — в окне кадров, кнопка «В проекцию»; фото с устройства — «загрузить».</p>';
  }

  click(event) {
    const el = event.target.closest("[data-shoot], [data-frame], [data-mine-variant], [data-mine-remove], [data-answer-act]");
    if (!el || !(this.panel.contains(el) || this.sheet.contains(el) || this.cover.contains(el))) return;
    const row = el.closest("[data-row]");
    if (row) this.aim(row.dataset.row);
    const act = el.dataset.shoot;
    if (act === "go") this.run(this.picked, { ai: this.byKey });
    else if (act === "stop") this.stop = true;
    else if (act === "all" || act === "none") {
      this.prefs.off = act === "all" ? [] : this.app.shots.map((cam) => cam.id);
      this.save();
      this.draw();
    } else if (act === "open") this.show(true);
    else if (act === "close") this.show(false);
    else if (act === "clear") this.clear();
    else if (act === "zip") this.zip(this.batch.frames);
    else if (act === "zip-picked") this.zip(this.batch.frames.filter((frame) => frame.picked), "-picked");
    else if (act === "prev" || act === "next") this.step(act === "prev" ? -1 : 1);
    else if (act === "view-close") this.view(null);
    else if (act === "view-frame" || act === "view-answer" || act === "view-mix") this.flip(act.slice(5));
    else if (act === "view-copy" || act === "view-save") this.frameAct(this.viewing, act.slice(5), this.side === "answer");
    else if (act === "copy") this.copyText();
    else if (act === "ai-all") {
      const ids = this.unanswered.map((frame) => frame.id);
      if (ids.length && this.keys.get(this.ai.provider) && !this.confirmSend(ids.length)) return;
      this.process(ids);
    } else if (act === "ai-one") this.process([el.dataset.frame]);
    else if (act === "forget") {
      this.keys.forget(this.prefs.ai.provider);
      this.panel.querySelector("#shKey").value = "";
      this.drawAi();
      this.app.toast(`Ключ ${PROVIDERS[this.prefs.ai.provider].label} стёрт из браузера`);
    }
    else if (act === "upload") this.panel.querySelector("#mineFile").click();
    else if (act === "rebuild") {
      delete this.batch.groups.get(this.tab).edited[this.prefs.lang];
      this.drawSheet();
      this.keepLater();
    } else if (act === "preset") {
      this.prefs.options = preset(el.dataset.preset);
      this.save();
      this.drawSheet();
    } else if (act === "info") {
      const note = this.sheet.querySelector("#shInfo");
      note.hidden = !note.hidden;
    } else if (act === "tab") {
      this.tab = el.dataset.key;
      this.drawSheet();
    } else if (el.dataset.mineVariant) {
      const photo = this.mine.list.find((p) => p.id === el.dataset.photoId);
      if (photo) this.mine.bind(photo.id, el.dataset.mineVariant, !photo.variants.includes(el.dataset.mineVariant));
    } else if (el.dataset.mineRemove) this.mine.remove(el.dataset.mineRemove);
    else if (el.dataset.answerAct) this.answerAct(el.dataset.frame, el.dataset.answerAct, el);
    else if (el.dataset.act === "open") this.view(el.dataset.frame, el.dataset.side ?? "frame");
    else if (el.dataset.frame) this.frameAct(el.dataset.frame, el.dataset.act);
  }

  change(event) {
    const el = event.target;
    if (!(this.panel.contains(el) || this.sheet.contains(el))) return;
    if (el.name === "shLight") this.prefs.light = el.value;
    else if (el.id === "shPatterns") this.prefs.patterns = el.checked;
    else if (el.name === "shLang") {
      this.prefs.lang = el.value;
      this.drawSheet();
    } else if (el.dataset.framePick || el.id === "shViewPick") {
      const frame = this.batch.frames.find((f) => f.id === (el.dataset.framePick ?? this.viewing));
      frame.picked = el.checked;
      this.drawPicked();
      return this.keepLater();
    } else if (el.id === "shPickAll") {
      for (const frame of this.batch.frames) if (frame.key === this.tab) frame.picked = el.checked;
      this.drawPicked();
      return this.keepLater();
    } else if (el.dataset.answerFile) {
      const file = imageOf(el);
      if (file) this.answer(el.dataset.answerFile, file);
      el.value = "";
      return;
    } else if (el.id === "mineFile") {
      this.upload([...el.files]);
      el.value = "";
      return;
    } else if (el.dataset.mineCam) {
      const cam = el.value;
      if (cam) {
        const room = this.app.roomOfCam(this.app.shots.find((c) => c.id === cam));
        this.mine.place(el.dataset.mineCam, cam, room).then(() => this.mine.bind(el.dataset.mineCam, this.app.variant(room), true));
      }
      return;
    } else if (el.dataset.shootOption) {
      this.prefs.options[el.dataset.shootOption] = el.checked;
      this.drawSheet();
    } else if (el.name === "shAi") {
      this.prefs.ai.mode = el.value;
      this.draw();
      if (!this.sheet.hidden) this.drawSheet();
    } else if (el.id === "shProvider") {
      this.prefs.ai.provider = el.value;
      if (el.value === "openrouter" && !this.routed) routerModels().then((models) => (this.routed = models, this.drawAi()));
      this.draw();
    } else if (el.id === "shModel") {
      const { provider } = this.prefs.ai;
      this.ownModel = el.value ? null : provider; // «Другая…» — поле своей модели, пока не выбрана модель из списка
      if (el.value) this.prefs.ai.models[provider] = el.value;
      this.draw();
      if (!el.value) this.panel.querySelector("#shModelOwn input").focus();
    } else if (el.closest("#shModelOwn")) {
      this.prefs.ai.models[this.prefs.ai.provider] = el.value.trim() || undefined; // пусто — модель по умолчанию
      this.draw();
    } else if (el.name === "shQuality") {
      this.prefs.ai.quality = el.value;
      this.drawAi();
    } else if (el.id === "shRemember") {
      const { provider } = this.prefs.ai;
      this.keys.set(provider, this.keys.get(provider), el.checked);
      return this.drawAi();
    } else if ("shootView" in el.dataset) {
      this.prefs.view = el.checked;
      this.draw();
    } else if (el.dataset.shootCam || el.dataset.shootAll) {
      const ids = el.dataset.shootCam ? [el.dataset.shootCam] : this.camsOf(el.dataset.shootAll).map((cam) => cam.id);
      const off = new Set(this.prefs.off);
      for (const id of ids) el.checked ? off.delete(id) : off.add(id);
      this.prefs.off = [...off];
      this.draw();
    } else return;
    this.save();
  }

  /** Снять по очереди; null в списке — текущий вид. Каждая съёмка — новая: прежние кадры и ответы уходят (если среди
   *  ответов есть не отправленные в проекцию — сначала спросить). Пока идёт съёмка, сцена закрыта шторкой с последним
   *  кадром; Esc или «Стоп» — остановить, снятое останется. */
  async run(cams, { ai: byKey = false } = {}) { // byKey — «Снять и обработать»: после съёмки кадры уходят нейросети по ключу
    if (this.busy || !cams.length) return;
    if (byKey && !this.keys.get(this.ai.provider)) {
      this.app.toast(`Нужен ключ ${PROVIDERS[this.ai.provider].label} — или «Обработка» → «Сам»`);
      return this.panel.querySelector("#shKey").focus();
    }
    if (byKey && !this.confirmSend(cams.length)) return;
    const loose = this.batch?.frames.filter((frame) => frame.answer && !this.photoOf(frame)).length ?? 0;
    if (loose && !confirm(`В прошлой съёмке ${loose} ${plural(loose, ["ответ", "ответа", "ответов"])} нейросети не в проекции — после новой съёмки их здесь не будет. Снять заново?`)) return;
    const { app } = this, daylight = this.prefs.light === "day", patterns = this.prefs.patterns;
    const room = cams.includes(null) ? app.here() : null; // комната текущего вида — до того, как камера уйдёт в точки съёмки
    this.stop = false;
    this.busy = true;
    this.draw();
    const made = [], copy = Object.assign(document.createElement("canvas"), { width: 1920, height: 1080 }), last = this.cover.querySelector("img");
    const pen = copy.getContext("2d");
    pen.imageSmoothingQuality = "high"; // кадр с запасом ужимается до Full HD — это и есть сглаживание
    this.cover.hidden = false;
    const scene = await app.scene({ daylight, patterns, scale: this.scale });
    try {
      for (const [i, cam] of cams.entries()) {
        if (this.stop) break;
        const what = cam ? this.camLabel(cam.id).replace(" — ", ", ") : "текущий вид";
        this.cover.querySelector("#shootStep").textContent = cams.length > 1 ? `Кадр ${i + 1} из ${cams.length}: ${what}` : "Снимаю…";
        pen.drawImage(scene.frame(cam), 0, 0, 1920, 1080); // холст жив только сразу после кадра
        const blob = await new Promise((resolve) => copy.toBlob(resolve, "image/png"));
        if (!blob) continue;
        URL.revokeObjectURL(last.src);
        last.src = URL.createObjectURL(blob);
        made.push({ cam, blob });
      }
    } finally {
      scene.done();
      this.cover.hidden = true;
      URL.revokeObjectURL(last.src);
      last.removeAttribute("src");
      this.busy = false;
    }
    if (made.length) this.keep(made, { room, daylight });
    if (this.stop) app.toast(`Съёмка остановлена: ${made.length} ${plural(made.length, FRAMES)}`);
    this.draw();
    if (byKey && made.length) await this.process(this.batch.frames.map((frame) => frame.id));
  }

  /** Кадры — в новую съёмку. Группа комнаты помнит отделку и расстановку на момент съёмки (painter.table — новый объект
   *  на каждую перекраску, поэтому ссылка на него и есть снимок): по ним собирается промпт, а фото «в проекцию»
   *  пропускает то, что перекрасили или переставили после съёмки. */
  keep(made, { room, daylight }) {
    const { app } = this, table = app.table(), moves = structuredClone(app.moves()), time = new Date();
    this.clear(true);
    this.batch = { time, groups: new Map(), frames: [] };
    for (const { cam, blob } of made) {
      const key = cam ? app.roomOfCam(cam) : room ?? OUTSIDE.id;
      const place = app.data.rooms.find((r) => r.id === key) ?? OUTSIDE;
      if (!this.batch.groups.has(key)) {
        this.batch.groups.set(key, { key, label: place.label, folder: place.gallery, room: key === OUTSIDE.id ? null : key, table, moves, sun: daylight, edited: {} });
      }
      const id = cam ? cam.id : `view-${stamp(time, true).slice(11)}`;
      this.batch.frames.push({ id, key, cam: cam?.id ?? null, label: cam ? short(cam) : "текущий вид", blob, url: URL.createObjectURL(blob) });
    }
    this.tab = this.batch.frames[0].key;
    this.keepNow();
    this.show(true);
  }

  // --- хранение съёмки: переживает перезагрузку, пока не новая съёмка и не «Очистить» ---

  async keepNow() {
    clearTimeout(this.timer);
    const batch = this.batch;
    if (!batch) return this.store.remove("batch", "last");
    const frames = batch.frames.map(({ url, answer, ai, ...frame }) => ({ ...frame, answer: answer && (({ url: _, ...rest }) => rest)(answer) }));
    await this.store.put("batch", { id: "last", time: batch.time, tab: this.tab, groups: [...batch.groups.values()], frames });
  }

  keepLater() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.keepNow(), 400);
  }

  async restore() {
    const saved = await this.store.get("batch", "last");
    if (!saved || this.batch) return;
    this.batch = { time: saved.time, groups: new Map(saved.groups.map((group) => [group.key, group])),
                   frames: saved.frames.map((frame) => ({ ...frame, url: URL.createObjectURL(frame.blob),
                                                          answer: frame.answer && { ...frame.answer, url: URL.createObjectURL(frame.answer.image) } })) };
    this.tab = saved.tab;
  }

  clear(quiet = false) {
    for (const { done } of this.queue.splice(0)) done(); // очередь этой съёмки не отправляется; что уже рисуется — не ляжет
    for (const frame of this.batch?.frames ?? []) {
      URL.revokeObjectURL(frame.url);
      if (frame.answer) URL.revokeObjectURL(frame.answer.url);
    }
    this.batch = null;
    this.target = null;
    this.view(null);
    if (!quiet) {
      this.keepNow();
      this.show(false);
      this.draw();
    }
  }

  show(open) {
    this.sheet.hidden = !open || !this.batch;
    if (!this.sheet.hidden) {
      this.drawSheet();
      this.app.opened?.();
    }
  }

  /** Промпт группы на языке lang: правленый руками — как есть, иначе собранный по галочкам. */
  promptOf(group, lang) {
    if (group.edited[lang] != null) return group.edited[lang];
    const { app } = this;
    return prompts({ room: group.room, table: group.table, data: app.data, library: app.library, sun: group.sun, options: this.prefs.options })[lang];
  }

  /** «Собрать заново» и строка о правке: правленый текст галочки не меняют. */
  drawEdited(group) {
    const edited = group && this.prefs.lang in group.edited;
    this.sheet.querySelector("[data-shoot=rebuild]").disabled = !edited;
    this.sheet.querySelector("#shEdited").hidden = !edited;
  }

  /** Своё фото, сделанное из ответа на кадр, если оно ещё есть. */
  photoOf(frame) {
    return frame.answer?.photo ? this.mine.list.find((photo) => photo.id === frame.answer.photo) ?? null : null;
  }

  /** Ячейка ответа: пустая — куда класть (по ключу — и «Обработать»); в работе — сколько рисуется; ошибка нейросети;
   *  с ответом — картинка, как уложена, «в проекцию» или метки вариантов, по ключу — «ещё раз». */
  answerCell(frame) {
    const id = esc(frame.id), answer = frame.answer, ai = frame.ai, label = PROVIDERS[this.ai.provider].label;
    const busy = ai && ai.state !== "error";
    const doing = busy && (ai.state === "busy" ? `<b>${esc(PROVIDERS[ai.provider].label)} рисует…</b> <small data-ai-time="${id}">${Math.round((Date.now() - ai.started) / 1000)} с</small>`
      : `<b>В очереди к нейросети</b><small>по ${PARALLEL} кадра сразу</small>`);
    if (!answer && busy) return `<div class="sh-answer sh-drop sh-busy" data-answer="${id}">${icon("sparkles")}${doing}</div>`;
    const send = (text, title) => `<button class="btn${text ? "" : " btn-icon btn-quiet"}" data-shoot="ai-one" data-frame="${id}" title="${esc(title)}"`
      + `${text ? "" : ` aria-label="${esc(title)}"`}>${icon("sparkles")}${text}</button>`;
    const error = ai?.state === "error" ? `<p class="sh-err" title="${esc(ai.message)}">${esc(ai.message)}</p>` : "";
    if (!answer) {
      const go = this.byKey ? send(error ? "Ещё раз" : `Обработать — ${label}`, `Кадр и промпт — в ${label} по ключу; платно: ${this.costOf(1)}`) : "";
      return `<div class="sh-answer"><label class="sh-drop" data-answer="${id}" title="Ответ нейросети на этот кадр: перетащи файл сюда, выбери его или наведи мышь и нажми Ctrl+V">
        <input type="file" accept="image/*" data-answer-file="${id}" hidden>${icon("upload")}<b>Ответ нейросети</b>
        <small>перетащи файл, выбери или Ctrl+V</small></label>${error}${go}</div>`;
    }
    const photo = this.photoOf(frame), how = howOf(answer) ? ` · ${howOf(answer)}` : "";
    const via = answer.via ? ` · ${PROVIDERS[answer.via.provider]?.label ?? answer.via.provider}${answer.via.cost != null ? ` ${dollars(answer.via.cost)}` : ""}` : "";
    const again = busy ? `<span class="n sh-again">${doing.replace(/<\/?b>/g, "")}</span>`
      : this.byKey ? send("", `Ещё раз в ${label}: новый ответ заменит этот (своё фото в проекции останется); платно: ${this.costOf(1)}`) : "";
    const into = !frame.cam ? '<span class="n" title="Проекция — только с точек съёмки: у текущего вида её нет">без проекции</span>'
      : photo ? this.chips(photo)
      : `<button class="btn btn-primary" data-frame="${id}" data-answer-act="project" title="Показывать ответ в проекции и в «Фото с этой точки» — в варианте отделки, выбранном в комнате">В проекцию</button>`;
    return `<figure class="sh-answer" data-answer="${id}">
      <button class="sh-open" data-frame="${id}" data-act="open" data-side="answer" title="Открыть ответ целиком"><img src="${answer.url}" alt=""></button>
      <figcaption><span title="${esc([answer.name, answer.via?.model].filter(Boolean).join(" · "))}">ответ${via}${how}</span>${again}
        <button class="btn btn-icon btn-quiet" data-frame="${id}" data-answer-act="save" title="Скачать ответ как прислан" aria-label="Скачать ответ">${icon("download")}</button>
        <button class="btn btn-icon btn-quiet" data-frame="${id}" data-answer-act="remove" title="Убрать ответ (своё фото в проекции останется)" aria-label="Убрать ответ">${icon("x")}</button>
      </figcaption>${error}${into}</figure>`;
  }

  /** Кадры съёмки: вкладки комнат, галочки и промпт открытой, её кадры с ответами. */
  drawSheet() {
    const { batch } = this;
    if (!batch) return;
    const groups = [...batch.groups.values()];
    if (!batch.groups.has(this.tab)) this.tab = groups[0]?.key;
    const group = batch.groups.get(this.tab), frames = batch.frames.filter((frame) => frame.key === this.tab);
    const answered = batch.frames.filter((frame) => frame.answer).length;
    this.sheet.querySelector("#shSum").textContent = `${batch.frames.length} ${plural(batch.frames.length, FRAMES)}${answered ? `, ответов ${answered}` : ""} · `
      + batch.time.toLocaleString("ru", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
    const rest = this.byKey ? this.unanswered.length : 0, all = this.sheet.querySelector("[data-shoot=ai-all]");
    all.hidden = !rest;
    all.querySelector("span").textContent = `Обработать по ключу — ${rest}`;
    this.sheet.querySelector("#shTabs").innerHTML = groups.map((g) => {
      const n = batch.frames.filter((frame) => frame.key === g.key).length;
      return `<button data-shoot="tab" data-key="${esc(g.key)}" aria-pressed="${g.key === this.tab}">${esc(g.label)} <span class="n">${n}</span></button>`;
    }).join("");
    this.sheet.querySelector(`input[name=shLang][value=${this.prefs.lang}]`).checked = true;
    const options = this.prefs.options, outside = !group.room;
    const groupOf = Object.fromEntries(OPTIONS.map((o) => [o.id, o.group]));
    for (const box of this.sheet.querySelectorAll("[data-shoot-option]")) {
      const id = box.dataset.shootOption;
      box.checked = options[id];
      // снаружи «Материалов» нет; без блока «Материалы» его подробности не действуют
      box.disabled = (outside && (id === "materials" || groupOf[id] === "materials")) || (!options.materials && groupOf[id] === "materials");
    }
    const chosen = presetOf(options);
    for (const chip of this.sheet.querySelectorAll("[data-preset]")) chip.setAttribute("aria-pressed", String(chip.dataset.preset === chosen));
    this.sheet.querySelector("#shPresetSum").textContent = chosen ? "" : "свой";
    this.sheet.querySelector("#shOptionsSum").textContent = `${OPTIONS.filter(({ id }) => options[id]).length} из ${OPTIONS.length}`;
    const area = this.sheet.querySelector("#shPrompt"), text = this.promptOf(group, this.prefs.lang);
    if (area.value !== text) area.value = text;
    this.drawEdited(group);
    this.sheet.querySelector("#shRows").innerHTML = frames.map((frame) => `<div class="sh-row${frame.id === this.target ? " target" : ""}" data-row="${esc(frame.id)}">
      <figure class="sh-frame" data-of="${esc(frame.id)}"><button class="sh-open" data-frame="${esc(frame.id)}" data-act="open" title="Открыть кадр целиком"><img src="${frame.url}" alt=""></button>
        <label class="sh-pick" title="Выбрать кадр — для «Скачать выделенные»"><input type="checkbox" class="check" data-frame-pick="${esc(frame.id)}" aria-label="Выбрать кадр"></label>
        <figcaption><span>${esc(frame.label)}</span>
          <button class="btn btn-icon btn-quiet" data-frame="${esc(frame.id)}" data-act="copy" title="Копировать кадр — потом Ctrl+V в чате нейросети" aria-label="Копировать кадр">${icon("copy")}</button>
          <button class="btn btn-icon btn-quiet" data-frame="${esc(frame.id)}" data-act="save" title="Скачать кадр, PNG 1920×1080" aria-label="Скачать кадр">${icon("download")}</button>
        </figcaption></figure>${this.answerCell(frame)}</div>`).join("");
    this.drawPicked();
    if (this.viewing) this.view(this.viewing, this.side);
  }

  /** Отметки кадров: галочки и рамки в сетке, «Все кадры комнаты», «Скачать выделенные — N», галочка мини-галереи. */
  drawPicked() {
    const frames = this.batch?.frames ?? [], room = frames.filter((frame) => frame.key === this.tab), n = frames.filter((frame) => frame.picked).length;
    for (const frame of room) {
      const box = this.sheet.querySelector(`[data-of="${CSS.escape(frame.id)}"]`);
      box?.classList.toggle("picked", Boolean(frame.picked));
      const input = box?.querySelector("[data-frame-pick]");
      if (input) input.checked = Boolean(frame.picked);
    }
    const all = this.sheet.querySelector("#shPickAll"), on = room.filter((frame) => frame.picked).length;
    all.checked = room.length > 0 && on === room.length;
    all.indeterminate = on > 0 && on < room.length;
    const button = this.sheet.querySelector("[data-shoot=zip-picked]");
    button.disabled = !n;
    button.querySelector("span").textContent = n ? `Скачать выделенные — ${n}` : "Скачать выделенные";
    const viewed = frames.find((frame) => frame.id === this.viewing);
    if (viewed) this.viewer.querySelector("#shViewPick").checked = Boolean(viewed.picked);
  }

  /** Кадр, которому пойдёт Ctrl+V: подсветка строки. */
  aim(id) {
    this.target = id;
    for (const row of this.sheet.querySelectorAll("[data-row]")) row.classList.toggle("target", row.dataset.row === id);
  }

  /** Мини-галерея: кадр id целиком поверх окна кадров (side "answer" — его ответ, "mix" — ответ полупрозрачно поверх
   *  кадра: видно, совпали ли контуры); null — закрыть. Листает все кадры съёмки, вкладка идёт следом. */
  view(id, side = this.side) {
    const frames = this.batch?.frames ?? [], i = frames.findIndex((frame) => frame.id === id);
    this.viewing = i < 0 ? null : id;
    this.viewer.hidden = i < 0;
    if (i < 0) return;
    const frame = frames[i], group = this.batch.groups.get(frame.key);
    this.side = side !== "frame" && frame.answer ? side : "frame";
    const img = this.viewer.querySelector("img"), over = this.viewer.querySelector(".sh-over"), url = this.side === "answer" ? frame.answer.url : frame.url;
    if (img.getAttribute("src") !== url) img.src = url;
    over.hidden = this.side !== "mix";
    if (this.side === "mix" && over.getAttribute("src") !== frame.answer.url) over.src = frame.answer.url;
    this.viewer.querySelector("#shViewLabel").textContent = `${group.label} — ${frame.label}${{ frame: "", answer: " · ответ", mix: " · ответ поверх кадра" }[this.side]}`;
    this.viewer.querySelector("#shViewPos").textContent = `${i + 1} / ${frames.length}`;
    this.viewer.querySelector("[data-shoot=prev]").disabled = i === 0;
    this.viewer.querySelector("[data-shoot=next]").disabled = i === frames.length - 1;
    for (const side of SIDES) {
      const button = this.viewer.querySelector(`[data-shoot=view-${side}]`);
      button.setAttribute("aria-pressed", String(side === this.side));
      button.disabled = side !== "frame" && !frame.answer;
    }
    this.aim(frame.id);
    if (this.tab !== frame.key) {
      this.tab = frame.key;
      this.drawSheet();
    } else this.drawPicked();
  }

  /** Кадр, ответ или наложение в мини-галерее; без side — следующий по кругу (delta −1 — предыдущий). */
  flip(side, delta = 1) {
    this.view(this.viewing, side ?? SIDES[(SIDES.indexOf(this.side) + delta + SIDES.length) % SIDES.length]);
  }

  /** Снять или поставить отметку кадра. */
  pick(id) {
    const frame = this.batch?.frames.find((f) => f.id === id);
    if (!frame) return;
    frame.picked = !frame.picked;
    this.drawPicked();
    this.keepLater();
  }

  step(delta) {
    const frames = this.batch?.frames ?? [], i = frames.findIndex((frame) => frame.id === this.viewing) + delta;
    if (i >= 0 && i < frames.length) this.view(frames[i].id);
  }

  async copyText() {
    const group = this.batch?.groups.get(this.tab);
    try {
      await navigator.clipboard.writeText(this.promptOf(group, this.prefs.lang));
      this.app.toast("Промпт в буфере обмена");
    } catch {
      this.app.toast("Буфер обмена недоступен: выдели текст и скопируй сам");
    }
  }

  async frameAct(id, act, answer = false) {
    const frame = this.batch?.frames.find((f) => f.id === id);
    if (!frame) return;
    const blob = answer && frame.answer ? frame.answer.blob : frame.blob;
    if (act === "save") return download(blob, answer ? this.answerName(frame) : `${id}.png`);
    try {
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      this.app.toast(answer ? "Ответ в буфере обмена" : "Кадр в буфере: вставь его в чат — Ctrl+V");
    } catch {
      this.app.toast("Буфер обмена не принял картинку: скачай её");
    }
  }

  answerName(frame) {
    return `${frame.id}-ai.${{ "image/jpeg": "jpg", "image/webp": "webp" }[frame.answer.blob.type] ?? "png"}`;
  }

  // --- ответы нейросети ---

  /** Ответ на кадр id: картинка как прислана и она же кадром 16:9 для проекции, выровненным по кадру (myphotos.fitImage:
   *  нейросеть чуть увеличивает, сдвигает и меняет пропорции — участок ответа подбирается по контурам). Прежний ответ
   *  заменяется; своё фото из него, если было, остаётся. */
  async answer(id, file, via = null) {
    const frame = this.batch?.frames.find((f) => f.id === id);
    if (!frame) return;
    const fit = await fitImage(file, frame.blob);
    if (frame.answer) URL.revokeObjectURL(frame.answer.url);
    delete frame.ai; // ответ, положенный руками, снимает и ошибку нейросети
    frame.answer = { blob: file, ...fit, name: file.name || "из буфера", via, time: Date.now(), url: URL.createObjectURL(fit.image) };
    this.keepNow();
    this.drawSheet();
    if (fit.score < LOOSE) this.app.toast("Ответ мало похож на кадр: нейросеть изменила геометрию — проекция будет двоиться. Попроси её не менять ракурс и предметы");
  }

  /** Ответы, выровненные старой версией (или не выровненные), — выровнять заново; своё фото из такого ответа обновляется
   *  в проекции. */
  async realign() {
    const old = this.batch?.frames.filter((frame) => frame.answer && (frame.answer.fit ?? 0) < FIT) ?? [];
    for (const frame of old) {
      const fit = await fitImage(frame.answer.blob, frame.blob);
      URL.revokeObjectURL(frame.answer.url);
      Object.assign(frame.answer, fit, { url: URL.createObjectURL(fit.image) });
      const photo = this.photoOf(frame);
      if (photo) await this.mine.update(photo.id, { image: fit.image, how: fit.how });
    }
    if (!old.length) return;
    this.keepNow();
    if (!this.sheet.hidden) this.drawSheet();
    this.app.toast(`Ответы выровнены по кадрам: ${old.length}`);
  }

  /** Ctrl+V с картинкой — ответ кадру под мышью (в мини-галерее — открытому). Текст в поле промпта вставляется как обычно. */
  paste(event) {
    if (this.sheet.hidden || !this.batch || event.target.closest?.("textarea, input")) return;
    const file = imageOf(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    const tab = this.batch.frames.filter((frame) => frame.key === this.tab);
    const id = this.viewing ?? this.target ?? (tab.length === 1 ? tab[0].id : null);
    if (!id) return this.app.toast("Наведи мышь на кадр и нажми Ctrl+V ещё раз");
    this.pasted = this.answer(id, file).then(() => this.viewing === id && this.flip("answer")); // проверки ждут его
  }

  /** Файлы, брошенные на ячейку ответа, — ей; брошенные мимо — кадрам по именам файлов (id камеры в имени). */
  async drop(event) {
    const files = [...(event.dataTransfer?.files ?? [])].filter((file) => file.type.startsWith("image/"));
    if (!files.length || !this.batch) return;
    event.preventDefault();
    const cell = event.target.closest("[data-answer]");
    cell?.classList.remove("over");
    if (cell) return this.answer(cell.dataset.answer, files[0]);
    const ids = this.batch.frames.map((frame) => frame.id);
    let missed = 0;
    for (const file of files) {
      const id = camOf(file.name, ids);
      if (id) await this.answer(id, file);
      else missed++;
    }
    if (missed) this.app.toast(`Не нашлось кадра по имени файла: ${missed}. Брось файл на ячейку ответа нужного кадра`);
  }

  async answerAct(id, act) {
    const frame = this.batch?.frames.find((f) => f.id === id);
    if (!frame?.answer) return;
    if (act === "save") return download(frame.answer.blob, this.answerName(frame));
    if (act === "remove") {
      URL.revokeObjectURL(frame.answer.url);
      delete frame.answer;
      if (this.viewing === id) this.side = "frame";
      this.keepNow();
      return this.drawSheet();
    }
    if (act === "project") {
      const group = this.batch.groups.get(frame.key), room = group.room;
      const photo = { id: uid(), cam: frame.cam, room, variants: [], image: frame.answer.image, original: frame.answer.blob, how: frame.answer.how,
                      size: frame.answer.size, source: "answer", look: lookOf(group.table), moves: group.moves, name: frame.answer.name, time: Date.now() };
      frame.answer.photo = photo.id;
      this.keepNow();
      await this.mine.add(photo, this.app.variant(room));
      this.app.toast(`В проекции: ${this.camLabel(frame.cam)}, ${this.app.variants(room).find((v) => v.key === this.app.variant(room))?.label}`);
    }
  }

  /** Фото с устройства — в «Мои фото»: камера по имени файла, иначе — точка съёмки, где стоим (если файл один), иначе —
   *  выбрать в списке. Привязка — к варианту, выбранному в комнате камеры; пропорции не 16:9 — обрезка по центру. */
  async upload(files) {
    const ids = this.app.shots.map((cam) => cam.id), here = files.length === 1 ? this.app.standing() : null;
    let loose = 0;
    for (const file of files.filter((f) => f.type.startsWith("image/"))) {
      const cam = camOf(file.name, ids) ?? here?.id ?? null, room = cam ? this.app.roomOfCam(this.app.shots.find((c) => c.id === cam)) : null;
      const frame = this.batch?.frames.find((f) => f.cam && f.cam === cam); // кадр этой камеры в съёмке — выровнять по нему
      const { image, how, size } = await fitImage(file, frame?.blob);
      await this.mine.add({ id: uid(), cam, room, variants: [], image, original: file, how, size, source: "upload", name: file.name, time: Date.now() },
                         cam ? this.app.variant(room) : null);
      if (!cam) loose++;
    }
    this.app.toast(loose ? `Загружено; у ${loose} не нашлась камера — выбери её в «Мои фото»` : "Загружено в «Мои фото»");
  }

  /** Кадры одним zip: <папка комнаты>/<id камеры>.png и промпты их комнат prompt-ru.txt, prompt-en.txt (по галочкам
   *  или правленые), ответы нейросети — рядом, <id камеры>-ai.<как прислан>. Имя кадра — id камеры: по нему ответы потом
   *  встанут на свои точки съёмки. */
  async zip(frames, suffix = "") {
    const files = {};
    for (const frame of frames) {
      const folder = this.batch.groups.get(frame.key).folder;
      files[`${folder}/${frame.id}.png`] = new Uint8Array(await frame.blob.arrayBuffer());
      if (frame.answer) files[`${folder}/${this.answerName(frame)}`] = new Uint8Array(await frame.answer.blob.arrayBuffer());
    }
    for (const key of new Set(frames.map((frame) => frame.key))) {
      const group = this.batch.groups.get(key);
      for (const lang of ["ru", "en"]) files[`${group.folder}/prompt-${lang}.txt`] = strToU8(this.promptOf(group, lang));
    }
    download(new Blob([zipSync(files, { level: 0 })], { type: "application/zip" }), `photos-${stamp(this.batch.time)}${suffix}.zip`);
  }
}
