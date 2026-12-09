// Свои фото: ответы нейросети на кадры съёмки и фото с устройства — для проекции и «Фото с этой точки». Живут только в этом
// браузере (IndexedDB): на сайт, в ссылку #s= и в файл сохранений не идут. Фото привязано к камере и к вариантам отделки
// её комнаты ("current" — как в Blender, "designer", id пресета): на камеру в варианте — одно фото.
// Чистая логика — сверху (tests/web/myphotos.test.mjs), картинки и хранилище — внизу, только в браузере.

export const ASPECT = 16 / 9;
export const FIT = 3; // версия выравнивания ответа: ответы старой версии выравниваются заново (shoot.realign)

/** Камера по имени файла: id камеры в имени целиком — «kitchen-cam-hob.png», «kitchen-cam-hob-gpt-2.jpg»,
 *  «ChatGPT kitchen-cam-hob.webp»; совпало несколько — самое длинное. Нет — null. */
export function camOf(name, ids) {
  const base = name.toLowerCase().replace(/\.[a-z0-9]+$/, "");
  const hit = (id) => {
    for (let at = base.indexOf(id); at >= 0; at = base.indexOf(id, at + 1)) {
      const before = base[at - 1], after = base[at + id.length];
      if (!/[a-z0-9-]/.test(before ?? " ") && !/[a-z0-9]/.test(after ?? " ")) return true;
    }
    return false;
  };
  return ids.filter(hit).sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Как уложить картинку w×h в кадр 16:9: как есть, сжать целиком или обрезать по центру — прямоугольники источника.
 *  Нейросеть отдаёт 3:2 по-разному: то тот же кадр сжатым, то обрезанным (как в pipeline/photo_match.py); это старты
 *  для align, без кадра — обрезка по центру. */
export function fits(w, h) {
  if (Math.abs(w / h - ASPECT) <= 0.02) return [{ how: "as-is", sx: 0, sy: 0, sw: w, sh: h }];
  const cw = Math.min(w, Math.round(h * ASPECT)), ch = Math.min(h, Math.round(w / ASPECT));
  return [{ how: "squash", sx: 0, sy: 0, sw: w, sh: h }, { how: "crop", sx: (w - cw) / 2, sy: (h - ch) / 2, sw: cw, sh: ch }];
}

/** Рёбра картинки: модуль градиента яркости, дважды сглаженный 3×3 (шире ложбина поиска), нормированный. NaN в яркости —
 *  за краем ответа: там и рядом рёбер нет (NaN). lum — яркости w×h построчно. */
export function edgesOf(lum, w, h) {
  const grad = new Float32Array(w * h).fill(NaN);
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      grad[i] = Math.hypot(lum[i + 1] - lum[i], lum[i + w] - lum[i]); // NaN за краем ответа сам даёт NaN
    }
  }
  let out = grad;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(w * h).fill(NaN);
    for (let y = 1; y < h - 2; y++) {
      for (let x = 1; x < w - 2; x++) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += out[(y + dy) * w + x + dx];
        next[y * w + x] = sum / 9;
      }
    }
    out = next;
  }
  let n = 0, mean = 0, sq = 0;
  for (const v of out) if (!Number.isNaN(v)) (n++, (mean += v));
  mean /= n || 1;
  for (const v of out) if (!Number.isNaN(v)) sq += (v - mean) ** 2;
  const sd = Math.sqrt(sq / (n || 1)) || 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - mean) / sd;
  return out;
}

/** Участок rect картинки src (sw×sh; rect — доли её ширины и высоты: x, y — левый верхний угол, w, h — размер) в сетке
 *  w×h: яркости билинейно, за краем картинки — NaN. */
export function warp(src, sw, sh, rect, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = (rect.y + ((y + 0.5) / h) * rect.h) * sh - 0.5, y0 = Math.floor(v), fy = v - y0;
    for (let x = 0; x < w; x++) {
      const u = (rect.x + ((x + 0.5) / w) * rect.w) * sw - 0.5, x0 = Math.floor(u), fx = u - x0;
      if (x0 < 0 || y0 < 0 || x0 + 1 >= sw || y0 + 1 >= sh) {
        out[y * w + x] = NaN;
        continue;
      }
      const i = y0 * sw + x0;
      out[y * w + x] = (src[i] * (1 - fx) + src[i + 1] * fx) * (1 - fy) + (src[i + sw] * (1 - fx) + src[i + sw + 1] * fx) * fy;
    }
  }
  return out;
}

/** То же, что warp, но точка сетки w×h сначала уходит по map(x, y) → (x', y') той же сетки (доводка flow). */
export function remapGrey(src, sw, sh, rect, map, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [mx, my] = map(x + 0.5, y + 0.5);
      const u = (rect.x + (mx / w) * rect.w) * sw - 0.5, v = (rect.y + (my / h) * rect.h) * sh - 0.5, x0 = Math.floor(u), y0 = Math.floor(v);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= sw || y0 + 1 >= sh) {
        out[y * w + x] = NaN;
        continue;
      }
      const fx = u - x0, fy = v - y0, i = y0 * sw + x0;
      out[y * w + x] = (src[i] * (1 - fx) + src[i + 1] * fx) * (1 - fy) + (src[i + sw] * (1 - fx) + src[i + sw + 1] * fx) * fy;
    }
  }
  return out;
}

/** Сходство рёбер: корреляция там, где рёбра есть у обоих; если общей части меньше 60 % — −1. */
function agree(a, b) {
  let n = 0, sa = 0, sb = 0;
  for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i]) && !Number.isNaN(b[i])) (n++, (sa += a[i]), (sb += b[i]));
  if (n < a.length * 0.6) return -1;
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(a[i]) || Number.isNaN(b[i])) continue;
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Какой участок ответа нейросети ложится на кадр сайта. Нейросеть «улучшает» кадр: чуть увеличивает, сдвигает, меняет
 *  пропорции — и проекция двоится. Ищется участок rect ответа (центр, ширина и высота независимо), чьи рёбра лучше всего
 *  совпали с рёбрами кадра. Карты рёбер считаются один раз, дальше двигается карта рёбер ответа. Сначала перебор
 *  увеличения 0,7–1,1 и сдвига ±15 % от каждого старта на грубом уровне, затем покоординатный спуск от трёх лучших —
 *  грубо и точно. Поворот и перспективу (выпрямленный широкоугольник) не правит.
 *  levels — пирамида [{ ref, w, h, src, sw, sh }] (яркости кадра и ответа) от грубой к точной; starts — участки-старты.
 *  → { rect, score } — rect в долях ответа (может выходить за край), score — сходство рёбер на точном уровне. */
export function align(levels, starts) {
  const refs = levels.map(({ ref, w, h }) => edgesOf(ref, w, h)), srcs = levels.map(({ src, sw, sh }) => edgesOf(src, sw, sh));
  const toRect = (p) => ({ x: p.cx - p.w / 2, y: p.cy - p.h / 2, w: p.w, h: p.h });
  const scoreAt = (level, p) => {
    const { w, h, sw, sh } = levels[level];
    return agree(refs[level], warp(srcs[level], sw, sh, toRect(p), w, h));
  };
  const seeds = [];
  for (const start of starts) {
    const cx = start.x + start.w / 2, cy = start.y + start.h / 2;
    for (let z = 0.7; z <= 1.1001; z += 0.05) {
      for (let dx = -0.15; dx <= 0.1501; dx += 0.025) {
        for (let dy = -0.15; dy <= 0.1501; dy += 0.025) {
          const p = { cx: cx + dx, cy: cy + dy, w: start.w * z, h: start.h * z };
          seeds.push({ p, score: scoreAt(0, p) });
        }
      }
    }
  }
  seeds.sort((a, b) => b.score - a.score);
  // спуск — от трёх лучших точек перебора и от самих стартов: ответ, уже лёгший ровно, так и останется
  const tops = [...seeds.slice(0, 3), ...starts.map((r) => ({ p: { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h } }))];
  let best = null;
  for (const seed of tops) {
    let p = seed.p, score = -Infinity;
    for (const [level, from, to] of levels.map((_, i) => [i, i === 0 ? 0.02 : 0.006, i === 0 ? 0.005 : 0.001])) {
      score = scoreAt(level, p);
      for (let step = from; step >= to; step /= 2) {
        for (let moved = true, guard = 0; moved && guard < 40; guard++) {
          moved = false;
          for (const key of ["cx", "cy", "w", "h"]) {
            for (const sign of [1, -1]) {
              const q = { ...p, [key]: p[key] + sign * step };
              if (q.w < 0.5 || q.h < 0.4 || q.w > 1.5 || q.h > 1.5) continue;
              const s = scoreAt(level, q);
              if (s > score + 1e-4) [p, score, moved] = [q, s, true];
            }
          }
        }
      }
    }
    if (!best || score > best.score) best = { rect: toRect(p), score };
  }
  return best;
}

/** Доводка по сетке: нейросеть искажает кадр неравномерно (край широкоугольника сжат сильнее середины) — после общего
 *  выравнивания у каждой клетки сетки свой небольшой сдвиг. ref и mov — рёбра кадра и выровненного ответа (edgesOf) w×h.
 *  Окно win вокруг центра клетки ищется в mov в пределах ±radius; клетка без рёбер или с плохим совпадением — сдвиг от
 *  надёжных соседей, затем медиана 3×3. → { dx, dy, gw, gh, cell } — сдвиги в пикселях сетки w×h, клетки gw×gh:
 *  ответ берётся из точки x + d(x). */
export function flow(ref, mov, w, h, { cell = 16, win = 32, radius = 10 } = {}) {
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), dx = new Float32Array(gw * gh), dy = new Float32Array(gw * gh), sure = new Uint8Array(gw * gh);
  const half = win / 2;
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const cx = Math.round((gx + 0.5) * cell), cy = Math.round((gy + 0.5) * cell);
      // окно кадра: среднее и разброс рёбер; ровное место (стена) — не опора
      const pts = [];
      for (let y = cy - half; y < cy + half; y++) for (let x = cx - half; x < cx + half; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h || Number.isNaN(ref[y * w + x])) continue;
        pts.push(y * w + x);
      }
      if (pts.length < win * win * 0.5) continue;
      let mr = 0;
      for (const i of pts) mr += ref[i];
      mr /= pts.length;
      let vr = 0;
      for (const i of pts) vr += (ref[i] - mr) ** 2;
      if (vr / pts.length < 0.3) continue;
      let best = -Infinity, bx = 0, by = 0;
      const tryAt = (sx, sy) => {
          let n = 0, sm = 0;
          for (const i of pts) {
            const x = (i % w) + sx, y = Math.floor(i / w) + sy;
            if (x < 0 || y < 0 || x >= w || y >= h) continue;
            const v = mov[y * w + x];
            if (!Number.isNaN(v)) (n++, (sm += v));
          }
          if (n < pts.length * 0.8) return;
          const mm = sm / n;
          let num = 0, dm = 0;
          for (const i of pts) {
            const x = (i % w) + sx, y = Math.floor(i / w) + sy;
            if (x < 0 || y < 0 || x >= w || y >= h) continue;
            const v = mov[y * w + x];
            if (Number.isNaN(v)) continue;
            num += (ref[i] - mr) * (v - mm);
            dm += (v - mm) ** 2;
          }
          const score = dm ? num / Math.sqrt(vr * dm) : 0;
          if (score > best + 1e-6 || (Math.abs(score - best) <= 1e-6 && Math.hypot(sx, sy) < Math.hypot(bx, by))) [best, bx, by] = [score, sx, sy];
      };
      for (let sy = -radius; sy <= radius; sy += 2) for (let sx = -radius; sx <= radius; sx += 2) tryAt(sx, sy); // грубо, через пиксель
      const [cx0, cy0] = [bx, by];
      for (let sy = cy0 - 1; sy <= cy0 + 1; sy++) for (let sx = cx0 - 1; sx <= cx0 + 1; sx++) if (Math.abs(sx) <= radius && Math.abs(sy) <= radius) tryAt(sx, sy);
      if (best < 0.35) continue;
      const k = gy * gw + gx;
      [dx[k], dy[k], sure[k]] = [bx, by, 1];
    }
  }
  // ненадёжные клетки — средним надёжных соседей, расширяя круг; надёжных нет вовсе — без доводки
  if (!sure.some(Boolean)) return { dx, dy, gw, gh, cell };
  for (let ring = 1; sure.some((v) => !v) && ring < Math.max(gw, gh); ring++) {
    const known = sure.slice();
    for (let k = 0; k < gw * gh; k++) {
      if (known[k]) continue;
      const gx = k % gw, gy = Math.floor(k / gw);
      let n = 0, sx = 0, sy = 0;
      for (let y = gy - ring; y <= gy + ring; y++) for (let x = gx - ring; x <= gx + ring; x++) {
        if (x < 0 || y < 0 || x >= gw || y >= gh || !known[y * gw + x]) continue;
        n++;
        sx += dx[y * gw + x];
        sy += dy[y * gw + x];
      }
      if (n) [dx[k], dy[k], sure[k]] = [sx / n, sy / n, 1];
    }
  }
  const median = (field) => field.map((_, k) => {
    const gx = k % gw, gy = Math.floor(k / gw), around = [];
    for (let y = gy - 1; y <= gy + 1; y++) for (let x = gx - 1; x <= gx + 1; x++) if (x >= 0 && y >= 0 && x < gw && y < gh) around.push(field[y * gw + x]);
    return around.sort((a, b) => a - b)[Math.floor(around.length / 2)];
  });
  const mean = (field) => field.map((_, k) => {
    const gx = k % gw, gy = Math.floor(k / gw);
    let n = 0, sum = 0;
    for (let y = gy - 1; y <= gy + 1; y++) for (let x = gx - 1; x <= gx + 1; x++) if (x >= 0 && y >= 0 && x < gw && y < gh) (n++, (sum += field[y * gw + x]));
    return sum / n;
  });
  return { dx: mean(median(dx)), dy: mean(median(dy)), gw, gh, cell }; // медиана убирает выбросы, среднее — волны на прямых
}

/** Поле flow, разложенное по всем точкам сетки w×h: [dx, dy] на точку — для быстрой перекладки картинки. */
export function dense(field, w, h) {
  const out = new Float32Array(w * h * 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [dx, dy] = shiftAt(field, x + 0.5, y + 0.5);
    out[(y * w + x) * 2] = dx;
    out[(y * w + x) * 2 + 1] = dy;
  }
  return out;
}

/** Сдвиг поля flow в точке (x, y) сетки w×h — билинейно между центрами клеток. */
export function shiftAt(field, x, y) {
  const { dx, dy, gw, gh, cell } = field;
  const u = Math.min(Math.max(x / cell - 0.5, 0), gw - 1), v = Math.min(Math.max(y / cell - 0.5, 0), gh - 1);
  const x0 = Math.min(Math.floor(u), gw - 2 < 0 ? 0 : gw - 2), y0 = Math.min(Math.floor(v), gh - 2 < 0 ? 0 : gh - 2);
  const x1 = Math.min(x0 + 1, gw - 1), y1 = Math.min(y0 + 1, gh - 1), fx = u - x0, fy = v - y0;
  const mix = (f) => (f[y0 * gw + x0] * (1 - fx) + f[y0 * gw + x1] * fx) * (1 - fy) + (f[y1 * gw + x0] * (1 - fx) + f[y1 * gw + x1] * fx) * fy;
  return [mix(dx), mix(dy)];
}

/** Привязать фото id к варианту (on) или отвязать. На камеру в варианте — одно фото: у других фото этой камеры вариант
 *  снимается. Фото с камерой и без вариантов уходят (неразобранные — без камеры — остаются). → { list, gone: [id] } */
export function bind(list, id, variant, on) {
  const me = list.find((photo) => photo.id === id);
  if (!me) return { list, gone: [] };
  const next = list.map((photo) => {
    if (photo.id === id) return { ...photo, variants: on ? [...new Set([...photo.variants, variant])] : photo.variants.filter((v) => v !== variant) };
    if (on && photo.cam === me.cam && photo.variants.includes(variant)) return { ...photo, variants: photo.variants.filter((v) => v !== variant) };
    return photo;
  });
  const gone = next.filter((photo) => photo.cam && !photo.variants.length).map((photo) => photo.id);
  return { list: next.filter((photo) => !gone.includes(photo.id)), gone };
}

/** Своё фото камеры в варианте или null. */
export const photoFor = (list, cam, variant) => list.find((photo) => photo.cam === cam && photo.variants.includes(variant)) ?? null;

/** Снимок отделки для фото: id объекта → её запись строкой (номер отделки комнаты scope не в счёт). */
export const lookOf = (table) => Object.fromEntries(Object.entries(table).map(([id, { scope, ...entry }]) => [id, JSON.stringify(entry)]));

/** Что перекрашено после съёмки: id, чья отделка в table не та, что в снимке look; объекта не было в снимке — тоже. */
export function repainted(look, table) {
  const out = new Set();
  for (const [id, { scope, ...entry }] of Object.entries(table)) if (look[id] !== JSON.stringify(entry)) out.add(id);
  return out;
}

/** Что переставлено после съёмки: корни предметов, чья запись расстановки (moves: id → { at, quat }) не та, что была. */
export function moved(then, now) {
  const out = new Set();
  for (const id of new Set([...Object.keys(then ?? {}), ...Object.keys(now ?? {})])) {
    if (JSON.stringify(then?.[id] ?? null) !== JSON.stringify(now?.[id] ?? null)) out.add(id);
  }
  return out;
}

// --- браузер: картинки ---

/** Яркости картинки (или её части rect в пикселях) в сетке w×h. */
function grey(bitmap, rect, w = 96, h = 54) {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h }), pen = canvas.getContext("2d", { willReadFrequently: true });
  const { sx = 0, sy = 0, sw = bitmap.width, sh = bitmap.height } = rect ?? {};
  pen.drawImage(bitmap, sx, sy, sw, sh, 0, 0, w, h);
  const { data } = pen.getImageData(0, 0, w, h), out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  return out;
}

/** Картинка → кадр 16:9 Full HD (JPEG) для проекции. reference — исходный кадр съёмки: тогда ответ выравнивается по нему —
 *  сначала целиком (align: участок ответа, чьи контуры совпали с кадром; старты — «сжать целиком» и «обрезать по центру»),
 *  затем доводится по сетке (flow: свой сдвиг у клетки); из «как есть», «выровнен» и «доведён» берётся лучший по
 *  совпадению — ровный ответ не портится. Где ответ уже кадра — остаётся сам кадр. Без кадра — обрезка по центру. → { image, how ("tuned" | "aligned" | как уложен), size, rect?, score?, plain?, fit } */
export async function fitImage(blob, reference) {
  const bitmap = await createImageBitmap(blob), options = fits(bitmap.width, bitmap.height);
  const canvas = Object.assign(document.createElement("canvas"), { width: 1920, height: 1080 }), pen = canvas.getContext("2d");
  pen.imageSmoothingQuality = "high";
  let how, rect, score, plain;
  if (reference) {
    const frame = await createImageBitmap(reference), sw = 384, sh = Math.max(2, Math.round((384 * bitmap.height) / bitmap.width));
    const src = grey(bitmap, null, sw, sh), coarse = grey(bitmap, null, 192, Math.max(2, Math.round(sh / 2)));
    const levels = [{ ref: grey(frame, null, 96, 54), w: 96, h: 54, src: coarse, sw: 192, sh: Math.max(2, Math.round(sh / 2)) },
                    { ref: grey(frame, null, 192, 108), w: 192, h: 108, src, sw, sh }];
    const starts = options.map(({ sx, sy, sw: w, sh: h }) => ({ x: sx / bitmap.width, y: sy / bitmap.height, w: w / bitmap.width, h: h / bitmap.height }));
    // три кандидата — как есть (лучший из стартов), выровненный целиком и доведённый по сетке: берётся лучший по совпадению
    const edges = edgesOf(levels[1].ref, 192, 108);
    const plainOf = starts.map((r, i) => ({ rect: r, how: options[i].how, score: agree(edges, edgesOf(warp(src, sw, sh, r, 192, 108), 192, 108)) }))
      .sort((a, b) => b.score - a.score)[0];
    plain = plainOf.score;
    ({ rect, score } = align(levels, starts));
    how = "aligned";
    if (score <= plain) ({ rect, score, how } = plainOf);
    // доводка по сетке: свой сдвиг у каждой клетки 16×16 сетки 192×108 (≈ 160 px кадра), не больше ±10 (≈ 100 px)
    const field = flow(edges, edgesOf(warp(src, sw, sh, rect, 192, 108), 192, 108), 192, 108);
    const tuned = (x, y) => { const [ddx, ddy] = shiftAt(field, x, y); return [x + ddx, y + ddy]; };
    const after = agree(edges, edgesOf(remapGrey(src, sw, sh, rect, tuned, 192, 108), 192, 108));
    if (after > score + 0.01) {
      score = after;
      how = "tuned";
    }
    pen.drawImage(frame, 0, 0, 1920, 1080); // где ответ уже кадра — сам кадр сайта, а не чёрная полоса
    if (how === "tuned") {
      // попиксельно: точка кадра → её место в ответе (общий участок rect и сдвиг клетки)
      const full = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height }).getContext("2d", { willReadFrequently: true });
      full.drawImage(bitmap, 0, 0);
      const from = full.getImageData(0, 0, bitmap.width, bitmap.height).data, out = pen.getImageData(0, 0, 1920, 1080), to = out.data;
      const k = 192 / 1920, grid = dense(field, 192, 108), bw = bitmap.width, bh = bitmap.height, row = bw * 4;
      // колонки кадра → клетка плотного поля и доля между соседними, один раз на ширину
      const cols = new Int32Array(1920), colT = new Float32Array(1920);
      for (let x = 0; x < 1920; x++) {
        const f = Math.min(Math.max((x + 0.5) * k - 0.5, 0), 191);
        cols[x] = Math.min(Math.floor(f), 190);
        colT[x] = f - cols[x];
      }
      for (let y = 0; y < 1080; y++) {
        const fy0 = Math.min(Math.max((y + 0.5) * k - 0.5, 0), 107), ry = Math.min(Math.floor(fy0), 106), ty = fy0 - ry, gy0 = (y + 0.5) * k;
        for (let x = 0; x < 1920; x++) {
          const rx = cols[x], tx = colT[x], a = (ry * 192 + rx) * 2, b = a + 384;
          const ddx = (grid[a] * (1 - tx) + grid[a + 2] * tx) * (1 - ty) + (grid[b] * (1 - tx) + grid[b + 2] * tx) * ty;
          const ddy = (grid[a + 1] * (1 - tx) + grid[a + 3] * tx) * (1 - ty) + (grid[b + 1] * (1 - tx) + grid[b + 3] * tx) * ty;
          const u = (rect.x + (((x + 0.5) * k + ddx) / 192) * rect.w) * bw - 0.5, v = (rect.y + ((gy0 + ddy) / 108) * rect.h) * bh - 0.5;
          const x0 = Math.floor(u), y0 = Math.floor(v);
          if (x0 < 0 || y0 < 0 || x0 + 1 >= bw || y0 + 1 >= bh) continue;
          const fx = u - x0, fy = v - y0, i = (y0 * bw + x0) * 4, j = (y * 1920 + x) * 4;
          const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
          to[j] = from[i] * w00 + from[i + 4] * w10 + from[i + row] * w01 + from[i + row + 4] * w11;
          to[j + 1] = from[i + 1] * w00 + from[i + 5] * w10 + from[i + row + 1] * w01 + from[i + row + 5] * w11;
          to[j + 2] = from[i + 2] * w00 + from[i + 6] * w10 + from[i + row + 2] * w01 + from[i + row + 6] * w11;
        }
      }
      pen.putImageData(out, 0, 0);
    } else pen.drawImage(bitmap, rect.x * bitmap.width, rect.y * bitmap.height, rect.w * bitmap.width, rect.h * bitmap.height, 0, 0, 1920, 1080);
  } else {
    const best = options.find((option) => option.how !== "squash") ?? options[0];
    how = best.how;
    pen.drawImage(bitmap, best.sx, best.sy, best.sw, best.sh, 0, 0, 1920, 1080);
  }
  const image = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  return { image, how, size: [bitmap.width, bitmap.height], rect, score, plain, fit: FIT };
}

// --- браузер: хранилище ---

/** IndexedDB без библиотек: "photos" — свои фото (ключ id), "batch" — последняя съёмка (ключ "last"); stores — свои
 *  хранилища другой базы (own.js: "own"). Хранилище закрыто (приватное окно) — всё работает до закрытия вкладки, ошибки глотаются. */
export class Store {
  constructor(name = "apartment-3d-photos", stores = ["photos", "batch"]) {
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        for (const store of stores) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(() => null);
  }

  async run(store, mode, work) {
    const db = await this.db;
    if (!db) return undefined;
    return new Promise((resolve) => {
      const tx = db.transaction(store, mode), request = work(tx.objectStore(store));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = tx.onabort = () => resolve(undefined);
    });
  }

  all(store) {
    return this.run(store, "readonly", (s) => s.getAll()).then((list) => list ?? []);
  }

  get(store, id) {
    return this.run(store, "readonly", (s) => s.get(id));
  }

  put(store, value) {
    return this.run(store, "readwrite", (s) => s.put(value));
  }

  remove(store, id) {
    return this.run(store, "readwrite", (s) => s.delete(id));
  }
}

/** Свои фото в памяти и в хранилище. Фото: { id, cam, room, variants, image (кадр 16:9 для проекции), original (как прислали),
 *  how, size, source: "answer" | "upload", look? и moves? (отделка и расстановка на момент съёмки — у ответа на кадр сайта),
 *  name, time }. cam null — неразобранное фото с устройства: в проекцию не идёт, пока не выбрана камера. */
export class MyPhotos {
  constructor(store) {
    this.store = store;
    this.list = [];
    this.urls = new Map(); // id → адрес картинки image
    this.onChange = null;
  }

  async load() {
    this.list = (await this.store.all("photos")).sort((a, b) => a.time - b.time);
    this.onChange?.();
  }

  url(photo) {
    if (!this.urls.has(photo.id)) this.urls.set(photo.id, URL.createObjectURL(photo.image));
    return this.urls.get(photo.id);
  }

  for(cam, variant) {
    return photoFor(this.list, cam, variant);
  }

  byUrl(url) {
    for (const [id, own] of this.urls) if (own === url) return this.list.find((photo) => photo.id === id) ?? null;
    return null;
  }

  async add(photo, variant) {
    this.list.push(photo);
    await this.store.put("photos", photo);
    if (variant && photo.cam) await this.bind(photo.id, variant, true);
    else this.onChange?.();
  }

  /** Привязать к варианту или отвязать (bind): вытесненные и оставшиеся без вариантов фото уходят. */
  async bind(id, variant, on) {
    const before = new Map(this.list.map((photo) => [photo.id, photo])), { list, gone } = bind(this.list, id, variant, on);
    this.list = list;
    for (const photo of list) if (photo !== before.get(photo.id)) await this.store.put("photos", photo);
    for (const old of gone) await this.drop(old);
    this.onChange?.();
  }

  /** Заменить картинку фото (ответ выровняли заново). */
  async update(id, patch) {
    this.list = this.list.map((photo) => (photo.id === id ? { ...photo, ...patch } : photo));
    await this.store.put("photos", this.list.find((photo) => photo.id === id));
    if (this.urls.has(id)) URL.revokeObjectURL(this.urls.get(id));
    this.urls.delete(id);
    this.onChange?.();
  }

  /** Неразобранному фото — камера и комната; дальше его привязывают к варианту. */
  async place(id, cam, room) {
    this.list = this.list.map((photo) => (photo.id === id ? { ...photo, cam, room } : photo));
    await this.store.put("photos", this.list.find((photo) => photo.id === id));
  }

  async remove(id) {
    this.list = this.list.filter((photo) => photo.id !== id);
    await this.drop(id);
    this.onChange?.();
  }

  async drop(id) {
    await this.store.remove("photos", id);
    if (this.urls.has(id)) URL.revokeObjectURL(this.urls.get(id));
    this.urls.delete(id);
  }
}
