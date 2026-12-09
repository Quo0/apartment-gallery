// Навигация: «макет» (облёт снаружи) и «ходьба» — свободная камера, как Shift+` в Blender.
// Ходьба: W A S D — по взгляду и вбок, Q / E — вниз / вверх, Shift — быстрее, колесо — скорость,
// пробел — перенестись к точке под прицелом. Клавиши читаются по event.code: раскладка не важна.
// Мышь в ходьбе свободна (курсор: клик — выбор, протяжка — обзор) или захвачена (F, двойной клик: обзор мышью, прицел).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";

export const EYE = 1.6; // высота глаз, м
const UP = new THREE.Vector3(0, 1, 0);
const BUTTONS = /^(checkbox|radio|range|button|submit|reset|color|file|image)$/;
/** В элемент печатают текст: клавиша-буква там — буква, а не команда. */
const TYPING = (el) => Boolean(el.isContentEditable || el.closest?.("textarea, select") || (el.tagName === "INPUT" && !BUTTONS.test(el.type)));

/** Объектив Blender (мм, матрица 36 мм по большей стороне кадра) → вертикальный угол камеры three.js. */
export function lensToFov(lens, aspect) {
  const half = 18 / lens;
  return THREE.MathUtils.radToDeg(2 * Math.atan(aspect >= 1 ? half / aspect : half));
}

/** Поворот камеры, смотрящей из точки вдоль направления (без крена). */
export function facing(direction) {
  const matrix = new THREE.Matrix4().lookAt(new THREE.Vector3(), direction, UP);
  return new THREE.Quaternion().setFromRotationMatrix(matrix);
}

export class Nav extends THREE.EventDispatcher {
  /** targets — меши, по которым работает прицел; home — { position, target } вида «макет». */
  constructor(camera, dom, targets, home) {
    super();
    Object.assign(this, { camera, dom, targets, home });
    this.mode = "orbit";
    this.speed = 1.5; // м/с
    this.eye = false; // идти на высоте глаз, а не лететь по взгляду
    this.lens = 18;
    this.keys = new Set();
    this.flight = null;
    this.raycaster = new THREE.Raycaster();

    this.orbit = new OrbitControls(camera, dom);
    Object.assign(this.orbit, { enableDamping: true, zoomToCursor: true, minDistance: 2, maxDistance: 60, maxPolarAngle: Math.PI / 2 - 0.05 });
    this.orbit.target.copy(home.target);
    camera.position.copy(home.position);
    this.orbit.update();

    this.look = new PointerLockControls(camera, dom);
    this.look.addEventListener("lock", () => this.dispatchEvent({ type: "lock" }));
    this.look.addEventListener("unlock", () => {
      this.keys.clear();
      this.dispatchEvent({ type: "lock" });
    });

    document.addEventListener("pointerlockerror", () => this.dispatchEvent({ type: "lockfail" }));

    // Ходьба со свободной мышью: клик выбирает поверхность под курсором (editor.js), протяжка — осмотреться,
    // двойной клик или F — захватить мышь («полёт»: обзор мышью, выбор по прицелу), Esc или F — отпустить.
    // hold — режим «Линейка»: два быстрых клика по сцене там — две точки, а не «войти в комнату» и не захват.
    dom.addEventListener("dblclick", (event) => {
      if (this.hold) return;
      if (this.mode === "orbit") this.enterAt(event);
      else if (!this.flight && !this.look.isLocked) this.look.lock();
    });
    // Осмотр протяжкой: с 4 пикселей хода нажатие — уже не клик, камера идёт за мышью, как при захвате.
    // busy — нажатие занято другим (ручка гизмо): узнаётся только в движении, его слушатель нажатия стоит позже.
    // Направление осмотра — «Настройки» → «Осмотр протяжкой»: "scene" — тащить сцену (по умолчанию), "view" — вести взгляд.
    this.drag = "scene";
    let drag = null;
    dom.addEventListener("pointerdown", (event) => {
      drag = this.mode === "walk" && !this.look.isLocked && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY, far: 0, on: false } : null;
    });
    dom.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      if (!(event.buttons & 1) || this.mode !== "walk" || this.look.isLocked || this.flight || this.busy?.()) return void (drag = null);
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      Object.assign(drag, { x: event.clientX, y: event.clientY, far: drag.far + Math.hypot(dx, dy) });
      if (!drag.on) {
        if (drag.far < 4) return;
        drag.on = true;
        dom.setPointerCapture(event.pointerId); // протяжка идёт и над панелями
        return;
      }
      const k = this.drag === "view" ? 1 : -1; // «тащить сцену»: тянешь вправо — поворот влево, как прокрутка
      this.turn(k * dx, k * dy);
    });
    for (const type of ["pointerup", "pointercancel"]) dom.addEventListener(type, () => (drag = null));
    dom.addEventListener("wheel", (event) => this.wheel(event), { passive: false });
    window.addEventListener("keydown", (event) => this.key(event, true));
    window.addEventListener("keyup", (event) => this.key(event, false));
    window.addEventListener("blur", () => this.keys.clear());
  }

  get locked() {
    return this.look.isLocked;
  }

  setLens(lens) {
    this.lens = lens;
    this.resize();
  }

  /** Вызвать после смены размера холста: угол камеры считается из объектива и пропорций. */
  resize() {
    this.camera.fov = lensToFov(this.lens, this.camera.aspect);
    this.camera.updateProjectionMatrix();
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.orbit.enabled = mode === "orbit";
    if (mode === "orbit") {
      if (this.look.isLocked) this.look.unlock();
      this.flyTo({ position: this.home.position, target: this.home.target, lens: 18 });
    }
    this.dispatchEvent({ type: "mode" });
  }

  /** Перелететь в точку. target — куда смотреть (тогда quaternion считается сам); seconds = 0 — сразу. */
  flyTo({ position, quaternion, target, lens = this.lens }, seconds = 0.6) {
    const q1 = quaternion ?? facing(target.clone().sub(position));
    this.flight = { t: 0, seconds, p0: this.camera.position.clone(), q0: this.camera.quaternion.clone(),
                    p1: position.clone(), q1, l0: this.lens, l1: lens, target };
    if (seconds === 0) this.update(0);
  }

  /** Встать в точку в режиме ходьбы; direction — куда смотреть. */
  walkTo(position, direction, lens = 18, seconds = 0.6) {
    this.walkPose(position, facing(direction), lens, seconds);
  }

  /** То же с готовым поворотом камеры (вид из чекпоинта или ссылки). */
  walkPose(position, quaternion, lens = 18, seconds = 0.6) {
    this.mode = "walk";
    this.orbit.enabled = false;
    this.flyTo({ position, quaternion, lens }, seconds);
    this.dispatchEvent({ type: "mode" });
  }

  /** Вид как есть — режим, положение, поворот, объектив и центр облёта; restore() возвращает его без перелёта. */
  pose() {
    return { mode: this.mode, position: this.camera.position.clone(), quaternion: this.camera.quaternion.clone(), lens: this.lens, target: this.orbit.target.clone() };
  }

  restore({ mode, position, quaternion, lens, target }) {
    this.flight = null;
    this.mode = mode;
    this.orbit.enabled = mode === "orbit";
    this.camera.position.copy(position);
    this.camera.quaternion.copy(quaternion);
    this.orbit.target.copy(target);
    this.setLens(lens);
    this.dispatchEvent({ type: "mode" });
  }

  /** Двойной клик по макету: встать туда, куда показал, лицом по ходу взгляда. */
  enterAt(event) {
    const rect = this.dom.getBoundingClientRect();
    const pointer = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.targets, false)[0];
    if (!hit) return;
    const ahead = this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    this.walkTo(new THREE.Vector3(hit.point.x, EYE, hit.point.z), ahead);
    this.look.lock();
  }

  /** Повернуть камеру на ход мыши в пикселях — та же формула, что у захваченной мыши (PointerLockControls). */
  turn(dx, dy) {
    const euler = new THREE.Euler(0, 0, 0, "YXZ").setFromQuaternion(this.camera.quaternion);
    euler.y -= dx * 0.002;
    euler.x = THREE.MathUtils.clamp(euler.x - dy * 0.002, -Math.PI / 2, Math.PI / 2);
    this.camera.quaternion.setFromEuler(euler);
  }

  /** F в ходьбе: захватить мышь или отпустить. */
  toggleLock() {
    if (this.look.isLocked) this.look.unlock();
    else if (!this.flight) this.look.lock();
  }

  key(event, down) {
    if (this.mode !== "walk" || this.frozen) return; // frozen — поверх сцены окно («Раскладка»): клавиши ходьбы молчат
    // F — и когда фокус на флажке или ползунке карточки: поправил отделку — и сразу дальше; в поле ввода это буква.
    if (event.code === "KeyF" && !(event.ctrlKey || event.metaKey || event.altKey) && !TYPING(event.target)) {
      event.preventDefault();
      if (down && !event.repeat) this.toggleLock();
      return;
    }
    if (event.target.closest?.("input, textarea, select")) return;
    if (!/^(Key[WASDQE]|Shift(Left|Right)|Space)$/.test(event.code)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return; // сочетания браузера не перехватываем
    event.preventDefault();
    if (event.code === "Space") {
      if (down && !event.repeat) this.teleport();
      return;
    }
    if (down) this.keys.add(event.code);
    else this.keys.delete(event.code);
  }

  wheel(event) {
    if (this.mode !== "walk") return;
    event.preventDefault();
    this.speed = THREE.MathUtils.clamp(this.speed * (event.deltaY < 0 ? 1.2 : 1 / 1.2), 0.2, 12);
    this.dispatchEvent({ type: "speed" });
  }

  /** Перенестись к точке под прицелом (центр экрана), не доходя до неё 40 см. */
  teleport() {
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hit = this.raycaster.intersectObjects(this.targets, false)[0];
    if (!hit) return;
    const position = hit.point.clone().addScaledVector(this.raycaster.ray.direction, -Math.min(0.4, hit.distance / 2));
    if (this.eye) position.y = EYE;
    this.flyTo({ position, quaternion: this.camera.quaternion.clone() }, 0.25);
  }

  update(delta) {
    const { camera, keys } = this;
    if (this.flight) {
      const f = this.flight;
      f.t = f.seconds > 0 ? Math.min(1, f.t + delta / f.seconds) : 1;
      const k = THREE.MathUtils.smootherstep(f.t, 0, 1);
      camera.position.lerpVectors(f.p0, f.p1, k);
      camera.quaternion.slerpQuaternions(f.q0, f.q1, k);
      this.setLens(THREE.MathUtils.lerp(f.l0, f.l1, k));
      if (f.t === 1) {
        this.flight = null;
        if (this.mode === "orbit") {
          this.orbit.target.copy(f.target);
          this.orbit.update();
        }
      }
      return;
    }
    if (this.mode === "orbit") {
      this.orbit.update(delta);
      return;
    }
    const pressed = (a, b) => Number(keys.has(a)) - Number(keys.has(b));
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    if (this.eye) ahead.setY(0).normalize();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0); // камера без крена: ось X горизонтальна
    const move = ahead.multiplyScalar(pressed("KeyW", "KeyS")).addScaledVector(right, pressed("KeyD", "KeyA"));
    if (!this.eye) move.addScaledVector(UP, pressed("KeyE", "KeyQ"));
    if (move.lengthSq() > 0) {
      const fast = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 3 : 1;
      camera.position.addScaledVector(move.normalize(), this.speed * fast * delta);
    }
    if (this.eye) camera.position.y = EYE;
  }
}
