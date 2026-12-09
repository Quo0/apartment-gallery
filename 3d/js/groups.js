// Группы поверхностей для выделения, без three.js и DOM: готовые (тот же тип в предмете, предмет, тип в комнате,
// материал) и свои — именованные наборы id, которые живут в этом браузере.
import { roomOf } from "./looks.js";
import { key } from "./object.js";
import { tileOf } from "./splits.js";

const KEY = key("apartment-3d-groups"); // у каждого объекта свои (web/3d/js/object.js)
const KINDS = {
  front: "Фасады", furniture: "Мебель", wall: "Стены", floor: "Полы", ceiling: "Потолки", plinth: "Цоколи", skirting: "Плинтусы",
  handle: "Ручки", seams: "Швы", equipment: "Техника", fixture: "Светильники", sanitary: "Сантехника", frame: "Рамы", reveal: "Откосы",
  art: "Картины", curtain: "Шторы", sill: "Подоконники", threshold: "Пороги", plant: "Растения", glass: "Стёкла", leaf: "Полотна дверей",
  trim: "Наличники", mirror: "Зеркала", panel: "Панели", dishes: "Посуда", decor: "Декор", shelves: "Полки", back: "Задники ниш",
};
// В «предмет целиком» не входят: перекрась их в цвет фасадов — пропадут швы, техника и стекло станут фасадом.
const SERVICE = new Set(["seams", "equipment", "glass", "fixture"]);

/** Предмет поверхности: самый длинный собственный префикс id (по дефисам, не короче двух частей), который сам —
 *  поверхность, и так до корня. kitchen-tall-front-2 → kitchen-tall; у стены и пола предмет — она сама. */
export function itemOf(id, objects) {
  const parts = id.split("-");
  for (let n = parts.length - 1; n >= 2; n--) {
    const head = parts.slice(0, n).join("-");
    if (head in objects) return itemOf(head, objects);
  }
  return id;
}

/** «Кухня — пеналы, корпус» → «пеналы». */
export const itemName = (id, objects) => (objects[id].label.split(" — ")[1] ?? objects[id].label).split(",")[0];
const cap = (text) => text[0].toUpperCase() + text.slice(1);
const lower = (text) => text[0].toLowerCase() + text.slice(1);

/** Комната или подзона словами: у подзоны (kitchen) — самое частое начало подписей её поверхностей. */
function placeName(room, data) {
  const known = data.rooms.find((r) => r.id === room);
  if (known) return known.label;
  const tally = {};
  for (const object of Object.values(data.objects)) if (object.room === room) tally[object.label.split(" — ")[0]] = (tally[object.label.split(" — ")[0]] ?? 0) + 1;
  return Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0] ?? room;
}

/** Готовые группы поверхности id для меню «Выделить», от узкой к широкой: { label, ids, title? }.
 *  Группы из одной поверхности и повторы (тот же набор id) выкидываются. У плитки секции, разрезанной по плитке
 *  (data.tiles), первыми — её ряд, столбец и все плитки части. */
export function autoGroups(id, data, table) {
  const objects = data.objects, me = objects[id], item = itemOf(id, objects), all = Object.keys(table);
  const kind = KINDS[me.kind] ?? me.kind, name = itemName(item, objects), material = table[id].material, room = roomOf(id, data);
  const inItem = all.filter((other) => itemOf(other, objects) === item);
  const tile = tileOf(id), mates = (tile && data.tiles?.[tile.home]) || [], near = (pick) => mates.filter((other) => { const t = tileOf(other); return t.facet === tile.facet && pick(t); });
  const rows = [
    ...(mates.length ? [{ label: "Плитки: ряд", ids: near((t) => t.j === tile.j) }, { label: "Плитки: столбец", ids: near((t) => t.i === tile.i) }, { label: "Плитки части", ids: mates }] : []),
    { label: `${kind}: ${name}`, ids: inItem.filter((other) => objects[other].kind === me.kind) },
    { label: `${cap(name)} целиком`, ids: inItem.filter((other) => !SERVICE.has(objects[other].kind)) },
    { label: `${kind}: ${lower(placeName(me.room, data))}`, ids: all.filter((other) => objects[other].kind === me.kind && objects[other].room === me.room) },
    { label: "Тот же материал в комнате", ids: all.filter((other) => table[other].material === material && roomOf(other, data) === room), title: material },
    { label: "Тот же материал везде", ids: all.filter((other) => table[other].material === material), title: material },
  ];
  const seen = new Set();
  return rows.filter(({ ids }) => {
    const key = [...ids].sort().join();
    if (ids.length < 2 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// --- свои группы: [{ id, label, ids }] ---

/** Знакома ли поверхность: known — объекты модели или правило id → да / нет (редактор считает знакомыми и секции
 *  разрезанных стен: их нет в модели, пока разрез не применён). */
const knows = (known) => (typeof known === "function" ? known : (id) => id in known);

/** Группы из браузера; id, которых больше нет в модели, отбрасываются. */
export function loadGroups(known) {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]").map((group) => ({ ...group, ids: group.ids.filter(knows(known)) }));
  } catch {
    return [];
  }
}

export function saveGroups(groups) {
  try {
    localStorage.setItem(KEY, JSON.stringify(groups));
  } catch { /* закрытое хранилище: группы живут до перезагрузки */ }
}

/** Группы из файла сохранений: добавляются незнакомые id; поверхности, которых нет в модели, отбрасываются,
 *  группа без поверхностей пропускается. Вернуть группы и число добавленных. */
export function mergeGroups(groups, list, known) {
  const have = new Set(groups.map((group) => group.id));
  const fresh = (Array.isArray(list) ? list : [])
    .filter((group) => group && typeof group.id === "string" && typeof group.label === "string" && Array.isArray(group.ids) && !have.has(group.id))
    .map((group) => ({ id: group.id, label: group.label, ids: [...new Set(group.ids.filter(knows(known)))] }))
    .filter((group) => group.ids.length);
  return { groups: [...groups, ...fresh], added: fresh.length };
}

export const addGroup =(groups, label, ids) => [...groups, { id: `g${Date.now().toString(36)}${groups.length}`, label, ids: [...new Set(ids)] }];
export const renameGroup = (groups, id, label) => groups.map((group) => (group.id === id ? { ...group, label } : group));
export const removeGroup = (groups, id) => groups.filter((group) => group.id !== id);
export const groupsOf = (groups, id) => groups.filter((group) => group.ids.includes(id));

/** Все ids уже в группе — убрать их оттуда, иначе — добавить недостающие. */
export function toggleGroup(groups, id, ids) {
  return groups.map((group) => {
    if (group.id !== id) return group;
    const inside = ids.every((other) => group.ids.includes(other));
    return { ...group, ids: inside ? group.ids.filter((other) => !ids.includes(other)) : [...new Set([...group.ids, ...ids])] };
  });
}
