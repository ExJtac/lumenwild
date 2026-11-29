/**
 * @file First-person input. Desktop uses pointer lock with WASD, space and
 * shift; touch gets a left-half virtual stick, a right-half look-drag zone and
 * an on-screen jump button, tracked by `pointerId` so all three work at once.
 * @module player/controls
 */

/** Maximum absolute pitch, in radians. @type {number} */
const PITCH_LIMIT = Math.PI / 2 - 0.01;
/** Radians of rotation per pixel of locked mouse movement. @type {number} */
const MOUSE_SENSITIVITY = 0.0022;
/** Radians of rotation per pixel of touch look-drag. @type {number} */
const TOUCH_SENSITIVITY = 0.004;
/** Virtual stick travel, in CSS pixels, that reads as full deflection. @type {number} */
const STICK_RADIUS = 56;
/** Normalised deflection below which a stick axis reads as centred. @type {number} */
const STICK_DEADZONE = 0.3;
/** Normalised deflection past which the virtual stick also requests sprint. @type {number} */
const STICK_SPRINT = 0.85;
/** Sentinel for "no pointer assigned to this role". @type {number} */
const NO_POINTER = -1;

/**
 * Reads keyboard, mouse and touch input into a flat `input` record plus a
 * clamped yaw/pitch pair, and drives the supplied camera's rotation.
 */
export class Controls {
  /**
   * @param {import('three').PerspectiveCamera} camera Camera to rotate.
   * @param {HTMLElement} domElement Element owning pointer lock and touch.
   */
  constructor(camera, domElement) {
    /** @type {import('three').PerspectiveCamera} */
    this.camera = camera;
    /** @type {HTMLElement} */
    this.domElement = domElement;
    /** True while input is consumed: pointer locked, or touch in use. @type {boolean} */
    this.enabled = false;
    /** Movement intent, read by the player each frame. @type {{forward:boolean,back:boolean,left:boolean,right:boolean,jump:boolean,sprint:boolean}} */
    this.input = { forward: false, back: false, left: false, right: false, jump: false, sprint: false };

    this._yaw = camera.rotation.y;
    this._pitch = camera.rotation.x;
    camera.rotation.order = 'YXZ';

    this._listeners = [];
    this._stickId = this._lookId = this._jumpId = NO_POINTER;
    this._stickOx = this._stickOy = this._lookX = this._lookY = 0;
    this._touchMode = false;
    this._prevTouchAction = domElement.style.touchAction;
    domElement.style.touchAction = 'none';

    this._jumpButton = this._buildJumpButton();
    this._bind();
    this._applyToCamera();
  }

  /** Horizontal look angle, in radians. @returns {number} Current yaw. */
  get yaw() {
    return this._yaw;
  }

  /** @param {number} value New yaw, in radians. */
  set yaw(value) {
    this._yaw = value;
    this._applyToCamera();
  }

  /** Vertical look angle, clamped to +/- (PI/2 - 0.01). @returns {number} Current pitch. */
  get pitch() {
    return this._pitch;
  }

  /** @param {number} value New pitch, in radians; clamped on assignment. */
  set pitch(value) {
    this._pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, value));
    this._applyToCamera();
  }

  /**
   * Requests pointer lock on the owning element. A no-op in touch mode or
   * where the API is unavailable; never throws.
   * @returns {void}
   */
  lock() {
    if (this._touchMode || !this.domElement || !this.domElement.requestPointerLock) return;
    const pending = this.domElement.requestPointerLock();
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  }

  /**
   * Releases pointer lock when this element holds it.
   * @returns {void}
   */
  unlock() {
    if (document.exitPointerLock && document.pointerLockElement === this.domElement) {
      document.exitPointerLock();
    }
  }

  /**
   * Removes every listener, restores the host element and deletes the
   * on-screen jump button this instance created.
   * @returns {void}
   */
  dispose() {
    this.unlock();
    for (const l of this._listeners) l.target.removeEventListener(l.type, l.fn, l.opts);
    this._listeners.length = 0;
    if (this._jumpButton && this._jumpButton.parentNode) this._jumpButton.remove();
    this._jumpButton = null;
    if (this.domElement) this.domElement.style.touchAction = this._prevTouchAction;
    this._resetInput();
    this.enabled = false;
    this.camera = null;
    this.domElement = null;
  }

  /** Registers a listener and remembers it for dispose(). @private */
  _on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this._listeners.push({ target, type, fn, opts });
  }

  /** Wires keyboard, pointer-lock and pointer listeners. @private */
  _bind() {
    const el = this.domElement;
    const stop = (e) => e.preventDefault();
    this._on(el, 'pointerdown', (e) => this._onPointerDown(e), { passive: false });
    this._on(el, 'contextmenu', stop, false);
    this._on(window, 'pointermove', (e) => this._onPointerMove(e), { passive: false });
    this._on(window, 'pointerup', (e) => this._onPointerUp(e), false);
    this._on(window, 'pointercancel', (e) => this._onPointerUp(e), false);
    this._on(window, 'keydown', (e) => this._onKey(e, true), false);
    this._on(window, 'keyup', (e) => this._onKey(e, false), false);
    this._on(window, 'blur', () => this._resetInput(), false);
    this._on(document, 'pointerlockchange', () => this._onLockChange(), false);
    this._on(document, 'mousemove', (e) => this._onMouseMove(e), false);
    this._on(this._jumpButton, 'pointerdown', (e) => this._onJumpDown(e), { passive: false });
    this._on(this._jumpButton, 'contextmenu', stop, false);
  }

  /** Creates the `.touch-jump` button, hidden until a touch pointer appears. @private */
  _buildJumpButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'touch-jump';
    btn.setAttribute('aria-label', 'Jump');
    btn.textContent = '▲';
    Object.assign(btn.style, {
      position: 'fixed',
      right: '20px',
      bottom: '24px',
      width: '84px',
      height: '84px',
      borderRadius: '50%',
      border: '2px solid rgba(212, 226, 255, 0.62)',
      background: 'rgba(22, 38, 76, 0.34)',
      color: '#eef4ff',
      font: '600 24px/1 system-ui, sans-serif',
      touchAction: 'none',
      userSelect: 'none',
      webkitUserSelect: 'none',
      webkitTapHighlightColor: 'transparent',
      zIndex: '30',
      display: 'none',
    });
    const host = (this.domElement && this.domElement.parentNode) || document.body;
    host.appendChild(btn);
    return btn;
  }

  /** Writes yaw and pitch onto the camera in YXZ order. @private */
  _applyToCamera() {
    if (this.camera) this.camera.rotation.set(this._pitch, this._yaw, 0);
  }

  /** Clears every movement flag. @private */
  _resetInput() {
    const i = this.input;
    i.forward = i.back = i.left = i.right = i.jump = i.sprint = false;
  }

  /** Applies a look delta of dx, dy pixels at the given radians-per-pixel scale. @private */
  _look(dx, dy, scale) {
    this._yaw -= dx * scale;
    this._pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this._pitch - dy * scale));
    this._applyToCamera();
  }

  /** Maps a keyboard event onto the input record. @private */
  _onKey(e, down) {
    if (!this.enabled || e.repeat) return;
    const i = this.input;
    switch (e.code) {
      case 'KeyW': case 'ArrowUp': i.forward = down; break;
      case 'KeyS': case 'ArrowDown': i.back = down; break;
      case 'KeyA': case 'ArrowLeft': i.left = down; break;
      case 'KeyD': case 'ArrowRight': i.right = down; break;
      case 'Space': i.jump = down; e.preventDefault(); break;
      case 'ShiftLeft': case 'ShiftRight': i.sprint = down; break;
      default: break;
    }
  }

  /** Tracks pointer-lock state and drops stale keys when lock is lost. @private */
  _onLockChange() {
    if (this._touchMode) return;
    this.enabled = document.pointerLockElement === this.domElement;
    if (!this.enabled) this._resetInput();
  }

  /** Locked-mouse look. @private */
  _onMouseMove(e) {
    if (!this.enabled || this._touchMode || document.pointerLockElement !== this.domElement) return;
    this._look(e.movementX || 0, e.movementY || 0, MOUSE_SENSITIVITY);
  }

  /** Claims a pointer for the stick, the look zone, or pointer lock. @private */
  _onPointerDown(e) {
    if (e.pointerType !== 'touch') {
      if (!this.enabled) this.lock();
      return;
    }
    this._enterTouchMode();
    e.preventDefault();
    const rect = this.domElement.getBoundingClientRect();
    const leftHalf = e.clientX - rect.left < rect.width * 0.5;
    if (leftHalf && this._stickId === NO_POINTER) {
      this._stickId = e.pointerId;
      this._stickOx = e.clientX;
      this._stickOy = e.clientY;
    } else if (!leftHalf && this._lookId === NO_POINTER) {
      this._lookId = e.pointerId;
      this._lookX = e.clientX;
      this._lookY = e.clientY;
    }
  }

  /** Feeds stick deflection and look-drag from moving touch pointers. @private */
  _onPointerMove(e) {
    if (e.pointerId === this._stickId) {
      e.preventDefault();
      this._updateStick(e.clientX - this._stickOx, e.clientY - this._stickOy);
    } else if (e.pointerId === this._lookId) {
      e.preventDefault();
      this._look(e.clientX - this._lookX, e.clientY - this._lookY, TOUCH_SENSITIVITY);
      this._lookX = e.clientX;
      this._lookY = e.clientY;
    }
  }

  /** Releases whichever role the lifted pointer held. @private */
  _onPointerUp(e) {
    if (e.pointerId === this._stickId) {
      this._stickId = NO_POINTER;
      this._updateStick(0, 0);
    } else if (e.pointerId === this._lookId) {
      this._lookId = NO_POINTER;
    } else if (e.pointerId === this._jumpId) {
      this._jumpId = NO_POINTER;
      this.input.jump = false;
    }
  }

  /** Holds jump while the on-screen button is pressed. @private */
  _onJumpDown(e) {
    e.preventDefault();
    e.stopPropagation();
    this._enterTouchMode();
    this._jumpId = e.pointerId;
    this.input.jump = true;
  }

  /** Switches to the touch scheme and reveals the jump button. @private */
  _enterTouchMode() {
    if (this._touchMode) return;
    this.unlock();
    this._touchMode = true;
    this.enabled = true;
    if (this._jumpButton) this._jumpButton.style.display = 'block';
  }

  /** Converts a stick offset in pixels into movement flags. @private */
  _updateStick(dx, dy) {
    let nx = dx / STICK_RADIUS;
    let ny = dy / STICK_RADIUS;
    const len = Math.hypot(nx, ny);
    if (len > 1) { nx /= len; ny /= len; }
    const i = this.input;
    i.forward = ny < -STICK_DEADZONE;
    i.back = ny > STICK_DEADZONE;
    i.left = nx < -STICK_DEADZONE;
    i.right = nx > STICK_DEADZONE;
    i.sprint = Math.min(len, 1) > STICK_SPRINT;
  }
}
