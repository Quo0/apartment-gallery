// Нагрузка на видеокарту: кадр рисуется, только когда в сцене что-то происходит, и «Лёгкая графика» для слабых видеокарт.
// Логика без three.js и DOM — тест tests/web/gfx.test.mjs; проводка — main.js.

/** Сколько после последнего действия рисовать каждый кадр, мс: догоняют затухание камеры, наведение, протяжки. */
export const AWAKE = 1500;
/** В покое — кадр раз в столько мс: подхватывает то, что меняется без мыши и камеры (догрузилась картинка, пришёл ответ). */
export const IDLE = 1000;

/** Решает, рисовать ли кадр. poke — что-то случилось (ввод, загрузка, смена размера); камера сдвинулась — тоже
 *  (сравнивается по матрицам). always — рисовать каждый кадр (браузер под управлением тестов: они ждут кадра после правки). */
export class Pacer {
  constructor({ always = false } = {}) {
    this.always = always;
    this.awake = -Infinity; // до какого времени рисовать каждый кадр
    this.drawn = -Infinity; // когда рисовали последний раз
    this.view = null; // матрицы камеры последнего кадра
  }
  poke(now) {
    this.awake = Math.max(this.awake, now + AWAKE);
  }
  /** now — время кадра, view — числа матриц камеры (мир и проекция). */
  due(now, view) {
    if (this.view && view && !same(this.view, view)) this.poke(now);
    this.view = view ? Array.from(view) : null;
    if (!this.always && now > this.awake && now - this.drawn < IDLE) return false;
    this.drawn = now;
    return true;
  }
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Графика: «auto» — полная, пока видеокарта успевает, иначе лёгкая; «full» — всегда полная; «light» — всегда лёгкая. */
export const MODES = ["auto", "full", "light"];
export const MODE_NAMES = { auto: "Авто", full: "Полная", light: "Лёгкая" };

/** Видеокарта не используется: WebGL рисует процессор (Chrome без аппаратного ускорения — SwiftShader, Linux — llvmpipe,
 *  Windows без драйвера — Microsoft Basic Render Driver). */
export const software = (name) => /swiftshader|llvmpipe|softpipe|basic render|software/i.test(name ?? "");

/** Медленно — медиана промежутков между подряд нарисованными кадрами больше SLOW мс (меньше ~22 кадров в секунду). */
export const SLOW = 45;
/** Сколько подряд нарисованных кадров нужно для решения. */
export const SAMPLES = 60;
/** Промежуток длиннее — не подряд (пауза, покой, тяжёлая работа на странице): в счёт не идёт. */
const GAP = 250;

/** Замер скорости в режиме «Авто»: frame(now) после каждого нарисованного кадра; slow — набралось SAMPLES кадров,
 *  и медиана промежутка больше SLOW. Замер начинается не раньше start (после загрузки страница ещё догружает). */
export class Meter {
  constructor(start = 0) {
    this.start = start;
    this.last = null;
    this.gaps = [];
  }
  frame(now) {
    const last = this.last;
    this.last = now;
    if (now < this.start || last === null) return false;
    const gap = now - last;
    if (gap > GAP) return false;
    this.gaps.push(gap);
    if (this.gaps.length > SAMPLES) this.gaps.shift();
    return this.slow;
  }
  get slow() {
    if (this.gaps.length < SAMPLES) return false;
    const sorted = [...this.gaps].sort((a, b) => a - b);
    return sorted[sorted.length >> 1] > SLOW;
  }
}

/** Настройка на этом устройстве: { mode, auto } — выбор пользователя и вердикт «Авто» (лёгкая, если раз не успела). */
export function readGfx(text) {
  try {
    const saved = JSON.parse(text);
    return { mode: MODES.includes(saved?.mode) ? saved.mode : "auto", auto: saved?.auto === "light" ? "light" : "full" };
  } catch {
    return { mode: "auto", auto: "full" };
  }
}
/** Лёгкая ли графика сейчас. */
export const isLight = (gfx) => gfx.mode === "light" || (gfx.mode === "auto" && gfx.auto === "light");
