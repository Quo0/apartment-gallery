// История правок одного окна — без DOM и без знания, что именно правят: состояния целиком, шаг назад и вперёд.
// Окно «Раскладка» (tiler.js) держит свою историю отдельно от истории сцены (editor.history): пока окно открыто, в сцене
// ничего не меняется, а «Применить» кладёт в историю сцены одну запись.
//
// Состояние — любое значение; его сравнивают по подписи sign(state): равные подписи — одно и то же состояние. В подпись
// входит только то, что считается правкой; попутное (выбор, заготовка) хранится при состоянии и возвращается вместе с
// ним, но шагом не становится.

export class History {
  /** sign(state) → строка; label(before, after) → подпись шага словами; limit — сколько шагов помнить. */
  constructor({ sign, label = () => "", limit = 200 }) {
    Object.assign(this, { sign, label, limit });
    this.reset(null);
  }

  /** Начать заново: шагов нет; state — исходное состояние (null — его даст первый note). */
  reset(state) {
    this.past = []; // шаги назад: { state — состояние до шага, sign, label — что сделал шаг }
    this.future = []; // шаги вперёд: { state — состояние после шага, sign, label }
    this.now = state === null ? null : { state, sign: this.sign(state) };
    this.run = null; // ключ идущей серии
  }

  /** Состояние после действия. Подпись та же — шага нет, попутное запомнено при нынешнем состоянии. Иначе — новый шаг;
   *  key — серия: правки подряд с одним ключом (цифры в одном поле, щелчки колеса над одной линией) — один шаг, пока
   *  серию не прервали (stop, другое действие, отмена). Серия, вернувшаяся к исходному состоянию, шага не оставляет.
   *  Вернуть, изменилось ли состояние. */
  note(state, key = null) {
    const sign = this.sign(state), was = this.now;
    this.now = { state, sign };
    if (!was || was.sign === sign) return false;
    const merged = key !== null && key === this.run && this.past.length > 0;
    if (!merged) this.past.push({ ...was, label: this.label(was.state, state) });
    else this.past.at(-1).label = this.label(this.past.at(-1).state, state); // подпись серии — по тому, к чему она пришла
    this.run = key;
    if (merged && this.past.at(-1).sign === sign) { // серия пришла туда, откуда вышла
      this.past.pop();
      this.run = null;
    }
    this.future = [];
    if (this.past.length > this.limit) this.past.shift();
    return true;
  }

  /** Серия кончилась: следующая правка — новый шаг, даже с тем же ключом. */
  stop() {
    this.run = null;
  }

  /** Шаг назад: { state — что вернуть, label — что отменено }; шагов нет — null. */
  undo() {
    const step = this.past.pop();
    if (!step) return null;
    this.future.push({ ...this.now, label: step.label });
    this.now = { state: step.state, sign: step.sign };
    this.run = null;
    return step;
  }

  /** Шаг вперёд: { state — что вернуть, label — что возвращено }; шагов нет — null. */
  redo() {
    const step = this.future.pop();
    if (!step) return null;
    this.past.push({ ...this.now, label: step.label });
    this.now = { state: step.state, sign: step.sign };
    this.run = null;
    return step;
  }

  /** Что отменит шаг назад (подпись) — или null, если отменять нечего. */
  get back() {
    return this.past.length ? this.past.at(-1).label : null;
  }

  /** Что вернёт шаг вперёд — или null. */
  get forth() {
    return this.future.length ? this.future.at(-1).label : null;
  }
}
