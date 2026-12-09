// Нейросеть по своему ключу API (съёмка, этап 3): кадр и промпт — провайдеру, назад — картинка. OpenAI, Gemini, OpenRouter
// прямо из браузера (CORS все три пускают — разведка 2026-12-04, plan/3d-site.md). Без DOM: fetch и хранилища можно
// подменить — tests/web/ai.test.mjs.
// Ключ уходит только провайдеру: не в консоль, не в сохранения, ссылки и пакеты; хранится до закрытия вкладки
// (sessionStorage), с «запомнить» — ещё и в localStorage. В тексте ошибки ключ закрывается точками.

export const PROVIDERS = {
  gemini: { label: "Gemini", keys: "https://aistudio.google.com/apikey", model: "gemini-nano-banana-2.1",
            models: ["gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3-pro-image"] },
  openai: { label: "OpenAI", keys: "https://platform.openai.com/api-keys", model: "gpt-image-2.5-sunburst",
            models: ["gpt-image-2.5-sunburst", "gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-flare", "gpt-image-2", "gpt-image-1.5"] },
  openrouter: { label: "OpenRouter", keys: "https://openrouter.ai/settings/keys", model: "google/gemini-nano-banana-2.1",
                models: ["google/gemini-nano-banana-2.1", "google/gemini-3.1-flash-image", "google/gemini-3-pro-image", "openai/gpt-image-2.5-sunburst", "openai/gpt-image-2.6-sunburst"] },
};
// Цена кадра в долларах: [высокое качество, обычное] — по прайсам 2026-12-04. Gemini: 2K и 1K; OpenAI: 2048×1152 high
// и medium по формуле токенов gpt-image-2 (входная картинка сверху, сколько — OpenAI не пишет). OpenRouter — те же цены.
const PRICES = { "gemini-nano-banana-2.1": [0.0504, 0.0336], "gemini-3.1-flash-image": [0.101, 0.067], "gemini-3-pro-image": [0.134, 0.134], "gpt-image": [0.17, 0.042] };
const OPENAI_SIZE = "2048x1152"; // свой размер OpenAI — кратный 16, 1920×1080 нельзя; ближайший больший 16:9

/** Оценка цены кадра, $; null — модели нет в таблице. */
export function price(model, quality = "high") {
  const name = model.replace(/^(google|openai)\//, ""), row = PRICES[name] ?? (name.startsWith("gpt-image") ? PRICES["gpt-image"] : null);
  return row ? row[quality === "high" ? 0 : 1] : null;
}

export class AiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
  /** Ключ или счёт: следующие кадры с этим ключом упадут так же — их не отправлять. */
  get fatal() {
    return [401, 402, 403].includes(this.status);
  }
}

const WORDS = { 400: "запрос не принят", 401: "ключ не подошёл", 402: "на счёте нет денег", 403: "нет доступа: ключ, регион или модель", 404: "нет такой модели",
                413: "кадр слишком большой", 429: "лимит запросов или трат", 500: "ошибка у провайдера", 502: "провайдер не отвечает", 503: "провайдер перегружен — попробуй позже" };
/** Ключ в тексте — точками (на случай, если провайдер его повторил). */
export const mask = (text, key) => (key && key.length > 6 ? String(text).split(key).join("•••") : String(text));

async function fail(response, key) {
  let text = "";
  try {
    const body = await response.json();
    text = body.error?.message ?? body.message ?? (typeof body.error === "string" ? body.error : "");
  } catch { /* тело не JSON */ }
  text = mask(text, key).trim().slice(0, 300);
  const status = response.status === 400 && /API key not valid|API_KEY_INVALID/i.test(text) ? 401 : response.status; // так Gemini отвечает на неверный ключ
  throw new AiError(`${WORDS[status] ?? `ошибка ${status}`}${text ? `: ${text}` : ""}`, status);
}

/** fetch с понятной ошибкой сети: у OpenAI так выглядит и неверный ключ (ответ 401 без CORS-заголовка). */
async function call(fetch, url, init, key) {
  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new AiError("нет ответа от провайдера: нет сети, или браузер не пропустил ответ (у OpenAI так выглядит неверный ключ)");
  }
  if (!response.ok) await fail(response, key);
  return response.json();
}

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Картинка из base64; тип — по первым байтам, если не сказан. */
function imageOf(data, type) {
  const text = atob(data), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  type ??= data.startsWith("/9j/") ? "image/jpeg" : data.startsWith("UklGR") ? "image/webp" : "image/png";
  return new Blob([bytes], { type });
}

/** b64_json или data-адрес из data[0] ответа OpenAI и OpenRouter. */
function first(body) {
  const item = body.data?.[0];
  if (item?.b64_json) return imageOf(item.b64_json);
  const url = item?.url ?? "";
  if (url.startsWith("data:")) return imageOf(url.slice(url.indexOf(",") + 1), url.slice(5, url.indexOf(";")));
  throw new AiError("нейросеть не вернула картинку");
}

/** Проверка ключа OpenAI до правки: неверный ключ на /images/edits браузер видит сетевой ошибкой, а /models отвечает
 *  читаемым 401. У Gemini и OpenRouter ошибка ключа читается из самого ответа — проверять заранее не нужно. */
export async function check({ provider, key, fetch = globalThis.fetch }) {
  if (provider !== "openai") return;
  await call(fetch, "https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } }, key);
}

/** Кадр image (PNG) и промпт — провайдеру; → { blob, cost } (cost — у OpenRouter: сколько списано, $). quality —
 *  "high" | "normal". */
export async function edit({ provider, key, model, quality = "high", image, prompt, fetch = globalThis.fetch, signal }) {
  const high = quality === "high";
  if (provider === "openai") {
    const form = new FormData();
    form.append("model", model);
    form.append("prompt", prompt);
    form.append("image[]", image, "frame.png");
    form.append("size", OPENAI_SIZE);
    form.append("quality", high ? "high" : "medium");
    const body = await call(fetch, "https://api.openai.com/v1/images/edits", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal }, key);
    return { blob: first(body), cost: null };
  }
  if (provider === "gemini") {
    const request = { contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: image.type || "image/png", data: await base64(image) } }] }],
                      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: high ? "2K" : "1K" } } };
    const body = await call(fetch, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
                            { method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify(request), signal }, key);
    const candidate = body.candidates?.[0], parts = candidate?.content?.parts ?? [];
    const part = parts.findLast((p) => (p.inlineData ?? p.inline_data)?.data), data = part && (part.inlineData ?? part.inline_data);
    if (data) return { blob: imageOf(data.data, data.mimeType ?? data.mime_type), cost: null };
    // картинки нет: отказ по правилам или только текст
    const said = parts.map((p) => p.text).filter(Boolean).join(" ").trim();
    const why = body.promptFeedback?.blockReason ?? (candidate?.finishReason && candidate.finishReason !== "STOP" ? candidate.finishReason : "");
    throw new AiError(`нейросеть не вернула картинку${why ? ` (${why})` : ""}${said ? `: ${said.slice(0, 300)}` : ""}`);
  }
  if (provider === "openrouter") {
    const request = { model, prompt, aspect_ratio: "16:9", input_references: [{ type: "image_url", image_url: { url: `data:${image.type || "image/png"};base64,${await base64(image)}` } }],
                      ...(model.startsWith("openai/") ? { quality: high ? "high" : "medium" } : { resolution: high ? "2K" : "1K" }) };
    const body = await call(fetch, "https://openrouter.ai/api/v1/images", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
                                                                           body: JSON.stringify(request), signal }, key);
    return { blob: first(body), cost: body.usage?.cost ?? null };
  }
  throw new AiError(`неизвестный провайдер: ${provider}`);
}

/** Модели картинок OpenRouter (открытый список, без ключа) — подсказки в поле «Модель»; не вышло — пусто. */
export async function routerModels(fetch = globalThis.fetch) {
  try {
    const body = await (await fetch("https://openrouter.ai/api/v1/images/models")).json();
    return (body.data ?? []).map((m) => m.id).filter((id) => typeof id === "string");
  } catch {
    return [];
  }
}

/** Ключи по провайдерам: { gemini: "…", … } в sessionStorage (до закрытия вкладки) и, с «запомнить», в localStorage. */
export class Keys {
  static NAME = "apartment-3d-ai-key";
  constructor(local = globalThis.localStorage, session = globalThis.sessionStorage) {
    this.stores = { local, session };
  }
  read(where) {
    try {
      return JSON.parse(this.stores[where]?.getItem(Keys.NAME) ?? "{}");
    } catch {
      return {};
    }
  }
  write(where, provider, key) {
    const all = this.read(where);
    if (key) all[provider] = key;
    else delete all[provider];
    try {
      if (Object.keys(all).length) this.stores[where]?.setItem(Keys.NAME, JSON.stringify(all));
      else this.stores[where]?.removeItem(Keys.NAME);
    } catch { /* хранилище закрыто: ключ живёт до перезагрузки в поле */ }
  }
  get(provider) {
    return this.read("session")[provider] ?? this.read("local")[provider] ?? "";
  }
  remembered(provider) {
    return Boolean(this.read("local")[provider]);
  }
  set(provider, key, remember) {
    this.write("session", provider, key);
    this.write("local", provider, remember ? key : "");
  }
  forget(provider) {
    this.write("session", provider, "");
    this.write("local", provider, "");
  }
}
