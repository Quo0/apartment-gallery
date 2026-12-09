// Что устарело: производное (фото-кадр, запечённый свет, чекпоинт) помнит отпечатки версии, из которой сделано;
// сайт сравнивает их с отпечатками нынешнего экспорта (data.rev). Сами отпечатки считает только Python
// (pipeline/rev.py: aged и REASONS — те же правила и слова). План — plan/site-sync.md.

export const REASONS = { camera: "камеру сдвинули", shape: "стены или мебель менялись", layout: "мебель переставлена",
                         look: "отделка набора менялась", lamps: "свет менялся" };

/** Чем кадр со штампом mark устарел против отпечатков rev: список ключей REASONS, пустой — подходит.
 *  set — набор кадра: его отделка комнаты сейчас — rev.looks; у набора нет стека — отделка не сверяется. Нет штампа — причин нет. */
export function aged(mark, rev, set) {
  if (!mark || !rev) return [];
  const room = rev.rooms?.[mark.room] ?? {};
  const now = { camera: rev.cameras?.[mark.cam], shape: room.shape, layout: room.layout, look: rev.looks?.[mark.room]?.[set] ?? mark.look, lamps: rev.lamps };
  return Object.keys(REASONS).filter((key) => mark[key] !== now[key]);
}

export const told = (reasons) => reasons.map((key) => REASONS[key]).join(", ");

/** Кадр не ляжет на сцену: камера, стены или расстановка уже другие — проекция его не берёт. */
export const misfit = (reasons) => reasons.some((key) => key === "camera" || key === "shape" || key === "layout");

/** Запечённый свет снят с другой сцены: формы и расстановка, лампы или стёкла с тех пор менялись. */
export const dimmed = (light, rev) => Boolean(light?.rev && rev && ["geometry", "lamps", "glass"].some((key) => light.rev[key] !== rev[key]));

/** Комнаты, где после сохранения чекпоинта менялись формы или расстановка. saved — отпечатки комнат в чекпоинте, rooms — нынешние. */
export const shifted = (saved, rooms) => (saved && rooms ? Object.keys(rooms).filter((room) => saved[room]
  && (saved[room].shape !== rooms[room].shape || saved[room].layout !== rooms[room].layout)) : []);
