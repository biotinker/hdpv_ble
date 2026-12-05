/**
 * PowerView top-down/bottom-up (TDBU) shade card for Home Assistant.
 *
 * Bundled with the hunterdouglas_powerview_ble integration and loaded
 * automatically as a frontend module. Plain custom element, no build step,
 * no external imports.
 *
 * Config:
 *   type: custom:powerview-tdbu-card
 *   bottom_entity: cover.xxx_bottom_rail   (required)
 *   top_entity: cover.xxx_top_rail         (required)
 *   name: Living room                      (optional, title of the controls card)
 *   invert_bottom: false                   (optional)
 *   invert_top: false                      (optional)
 *
 * This card shows only the draggable window drawing. A second card,
 * custom:powerview-tdbu-controls-card, takes the same config and adds a
 * title, the position of each rail and raise / stop / lower buttons.
 *
 * Coordinate model: the drawing uses "y" from 0 (top of the glass) to 100
 * (sill). Before inversion, bottom rail position 0 = at the sill, 100 = at the
 * top; top rail position 0 = at the top, 100 = at the sill. Physically the top
 * rail can never be below the bottom rail (top y <= bottom y), which is the
 * same as top_position + bottom_position <= 100. Moving one rail past the
 * other pushes the other rail along (if it is controllable) and leaves it
 * where it was pushed to; on release the pushed rail is commanded first so
 * the firmware never sees crossing rails.
 */

const CARD_TAG = "powerview-tdbu-card";
const CONTROLS_CARD_TAG = "powerview-tdbu-controls-card";
const INTEGRATION_DOMAIN = "hunterdouglas_powerview_ble";

const PENDING_TIMEOUT_MS = 45000; // keep showing a requested target this long at most
const KEY_COMMIT_DELAY_MS = 700; // debounce for keyboard adjustments
const KEY_STEP = 5;
const KEY_PAGE_STEP = 20;
const GRAB_TOLERANCE_PX = 16; // how close a pointer must be to grab a rail
const AMBIGUOUS_PX = 6; // rails closer than this: decide by drag direction
const DIRECTION_THRESHOLD_PX = 4;

// CoverEntityFeature bits
const FEAT_OPEN = 1;
const FEAT_CLOSE = 2;
const FEAT_SET_POSITION = 4;
const FEAT_STOP = 8;

const RAILS = ["top", "bottom"];
const RAIL_LABEL = { top: "Top rail", bottom: "Bottom rail" };

// Material Design Icons paths (mdi:arrow-up, mdi:arrow-down, mdi:stop)
const ICON_PATH = {
  up: "M13,20H11V8L5.5,13.5L4.08,12.08L12,4.16L19.92,12.08L18.5,13.5L13,8V20Z",
  down: "M11,4H13V16L18.5,10.5L19.92,11.92L12,19.84L4.08,11.92L5.5,10.5L11,16V4Z",
  stop: "M18,18H6V6H18V18Z",
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const otherRail = (rail) => (rail === "top" ? "bottom" : "top");
const icon = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICON_PATH[name]}"></path></svg>`;

const STYLE = `
  :host {
    display: block;
    --pv-bg: var(--ha-card-background, var(--card-background-color, #fff));
    --pv-frame: color-mix(in srgb, var(--primary-text-color, #212121) 10%, var(--pv-bg));
    --pv-glass: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--pv-bg));
    --pv-fabric: color-mix(in srgb, var(--secondary-text-color, #727272) 38%, var(--pv-bg));
    --pv-pleat: color-mix(in srgb, var(--secondary-text-color, #727272) 55%, var(--pv-bg));
    --pv-rail: color-mix(in srgb, var(--primary-text-color, #212121) 75%, var(--pv-bg));
    --pv-button: color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent);
    --pv-button-hover: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
  }
  ha-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    height: 100%;
    box-sizing: border-box;
    padding: 12px;
    overflow: hidden;
  }
  .header {
    font-size: 16px;
    font-weight: 500;
    line-height: 24px;
    color: var(--primary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .body {
    flex: 1;
    display: flex;
    gap: 12px;
    min-height: 0;
  }

  /* ---- window drawing ---- */
  .win {
    position: relative;
    flex: 0 0 76px;
    min-height: 124px;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-tap-highlight-color: transparent;
    cursor: pointer;
  }
  .frame {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    border: 3px solid var(--divider-color, rgba(0, 0, 0, 0.12));
    border-radius: 6px;
    background: var(--pv-frame);
  }
  .glass {
    position: absolute;
    inset: 3px;
    border-radius: 2px;
    overflow: hidden;
    background:
      linear-gradient(135deg, transparent 0 55%, rgba(255, 255, 255, 0.18) 55% 62%, transparent 62%),
      var(--pv-glass);
  }
  .track {
    position: absolute;
    left: 0;
    right: 0;
    top: 4px;
    bottom: 4px;
  }
  .fabric {
    position: absolute;
    left: 0;
    right: 0;
    background:
      repeating-linear-gradient(to bottom, transparent 0 6px, var(--pv-pleat) 6px 7px),
      var(--pv-fabric);
  }
  .rail {
    position: absolute;
    left: -3px;
    right: -3px;
    height: 8px;
    transform: translateY(-50%);
    border-radius: 3px;
    background: var(--pv-rail);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
    cursor: ns-resize;
    outline: none;
  }
  .rail::after {
    content: "";
    position: absolute;
    left: 50%;
    top: 50%;
    width: 22px;
    height: 4px;
    transform: translate(-50%, -50%);
    border-radius: 2px;
    background: var(--primary-color, #03a9f4);
  }
  .rail:focus-visible {
    box-shadow: 0 0 0 2px var(--primary-color, #03a9f4);
  }
  .rail.disabled {
    background: var(--disabled-color, #bdbdbd);
    cursor: default;
  }
  .rail.disabled::after {
    display: none;
  }
  .ghost {
    position: absolute;
    left: 0;
    right: 0;
    height: 0;
    border-top: 2px dashed var(--secondary-text-color, #727272);
    opacity: 0.7;
    transform: translateY(-1px);
    pointer-events: none;
    display: none;
  }
  .ghost.show {
    display: block;
  }
  .rail, .fabric, .ghost {
    transition: top 0.35s ease, height 0.35s ease;
  }
  .dragging .rail, .dragging .fabric, .dragging .ghost {
    transition: none;
  }
  .dragging .win {
    cursor: ns-resize;
  }
  .win.inactive {
    cursor: default;
  }
  @media (prefers-reduced-motion: reduce) {
    .rail, .fabric, .ghost {
      transition: none;
    }
  }

  /* ---- rail controls ---- */
  .controls {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-around;
    gap: 8px;
  }
  .rc {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .rc-head {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }
  .label {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    font-size: 14px;
    line-height: 20px;
    text-align: start;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .label:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    border-radius: 2px;
  }
  .sub:not(:empty)::before {
    content: " \\00B7  ";
  }
  .sub {
    font-size: 12px;
  }
  .pct {
    flex: 0 0 auto;
    font-size: 16px;
    font-weight: 500;
    line-height: 20px;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .rc.unavailable .pct {
    color: var(--disabled-color, #bdbdbd);
  }
  .btns {
    display: flex;
    gap: 6px;
  }
  .btns button {
    flex: 1 1 0;
    min-width: 0;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: 8px;
    background: var(--pv-button);
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .btns button:hover:not(:disabled) {
    background: var(--pv-button-hover);
  }
  .btns button:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 1px;
  }
  .btns button:disabled {
    color: var(--disabled-color, #bdbdbd);
    cursor: default;
  }
  .btns svg {
    width: 20px;
    height: 20px;
    fill: currentColor;
  }

  /* ---- window only variant: the drawing fills the card ---- */
  ha-card.window-only .header,
  ha-card.window-only .controls {
    display: none;
  }
  ha-card.window-only .win {
    flex: 1 1 auto;
    min-height: 140px;
  }
`;

const railControlTemplate = (rail) => `
  <div class="rc" data-rail="${rail}">
    <div class="rc-head">
      <button type="button" class="label" data-rail="${rail}"><span class="lname">${RAIL_LABEL[rail]}</span><span class="sub"></span></button>
      <span class="pct"></span>
    </div>
    <div class="btns">
      <button type="button" data-rail="${rail}" data-action="up">${icon("up")}</button>
      <button type="button" data-rail="${rail}" data-action="stop">${icon("stop")}</button>
      <button type="button" data-rail="${rail}" data-action="down">${icon("down")}</button>
    </div>
  </div>
`;

class PowerViewTdbuControlsCard extends HTMLElement {
  constructor() {
    super();
    this._config = undefined;
    this._hass = undefined;
    this._seen = null; // last seen state objects, null = not rendered with hass yet
    // Local overrides per rail: `drag` = position while dragging / key
    // adjusting, `pending` = { pos, until } requested target after release.
    this._local = { top: { drag: null, pending: null }, bottom: { drag: null, pending: null } };
    this._drag = null;
    this._keyRail = null;
    this._keyOrig = null; // { top, bottom } display positions when key session started
    this._keyTimer = undefined;
    this._pendingTimer = undefined;
    this._pendingTimerAt = 0;
    this.attachShadow({ mode: "open" });
    this._build();
  }

  // ------------------------------------------------------------------ setup

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>${STYLE}</style>
      <ha-card>
        <div class="header"></div>
        <div class="body">
          <div class="win">
            <div class="frame">
              <div class="glass">
                <div class="track">
                  <div class="fabric"></div>
                  <div class="ghost" data-rail="top"></div>
                  <div class="ghost" data-rail="bottom"></div>
                  <div class="rail" data-rail="top" role="slider" tabindex="0"
                       aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100"
                       aria-label="${RAIL_LABEL.top}"></div>
                  <div class="rail" data-rail="bottom" role="slider" tabindex="0"
                       aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100"
                       aria-label="${RAIL_LABEL.bottom}"></div>
                </div>
              </div>
            </div>
          </div>
          <div class="controls">
            ${railControlTemplate("top")}
            ${railControlTemplate("bottom")}
          </div>
        </div>
      </ha-card>
    `;

    const q = (sel) => root.querySelector(sel);
    this._els = {
      card: q("ha-card"),
      header: q(".header"),
      win: q(".win"),
      track: q(".track"),
      fabric: q(".fabric"),
      rail: {},
      ghost: {},
      rc: {},
      pct: {},
      sub: {},
      label: {},
      btn: {},
    };
    for (const rail of RAILS) {
      const rc = q(`.rc[data-rail="${rail}"]`);
      this._els.rail[rail] = q(`.rail[data-rail="${rail}"]`);
      this._els.ghost[rail] = q(`.ghost[data-rail="${rail}"]`);
      this._els.rc[rail] = rc;
      this._els.pct[rail] = rc.querySelector(".pct");
      this._els.sub[rail] = rc.querySelector(".sub");
      this._els.label[rail] = rc.querySelector(".label");
      this._els.btn[rail] = {
        up: rc.querySelector('[data-action="up"]'),
        stop: rc.querySelector('[data-action="stop"]'),
        down: rc.querySelector('[data-action="down"]'),
      };

      const railEl = this._els.rail[rail];
      railEl.addEventListener("keydown", (ev) => this._onKeyDown(rail, ev));
      railEl.addEventListener("blur", () => {
        if (this._keyRail === rail) this._flushKey();
      });
      this._els.label[rail].addEventListener("click", () => this._moreInfo(rail));
      for (const action of ["up", "stop", "down"]) {
        this._els.btn[rail][action].addEventListener("click", () => this._onButton(rail, action));
      }
    }

    const win = this._els.win;
    win.addEventListener("pointerdown", (ev) => this._onPointerDown(ev));
    win.addEventListener("pointermove", (ev) => this._onPointerMove(ev));
    win.addEventListener("pointerup", (ev) => this._onPointerEnd(ev, true));
    win.addEventListener("pointercancel", (ev) => this._onPointerEnd(ev, false));
    win.addEventListener("lostpointercapture", (ev) => this._onPointerEnd(ev, false));
  }

  setConfig(config) {
    if (!config || typeof config !== "object") {
      throw new Error("Invalid configuration");
    }
    for (const key of ["bottom_entity", "top_entity"]) {
      const id = config[key];
      if (!id) throw new Error(`You need to define ${key}`);
      if (typeof id !== "string" || !id.startsWith("cover.")) {
        throw new Error(`${key} must be a cover entity`);
      }
    }
    this._config = {
      ...config,
      invert_bottom: Boolean(config.invert_bottom),
      invert_top: Boolean(config.invert_top),
    };
    // Any config change invalidates local drag / pending state.
    this._cancelLocal();
    this._seen = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config || !hass) return;
    const top = hass.states[this._config.top_entity];
    const bottom = hass.states[this._config.bottom_entity];
    // HA replaces state objects on change, so identity comparison suffices.
    if (this._seen && top === this._seen.top && bottom === this._seen.bottom) return;
    this._seen = { top, bottom };
    this._render();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    if (this._config && this._hass) this._render();
  }

  disconnectedCallback() {
    this._flushKey();
    if (this._drag) this._endDrag(false);
    clearTimeout(this._pendingTimer);
    this._pendingTimer = undefined;
    this._pendingTimerAt = 0;
  }

  getCardSize() {
    return 3;
  }

  getGridOptions() {
    return { columns: 6, rows: 3, min_columns: 6, min_rows: 3 };
  }

  static getStubConfig(hass) {
    const states = (hass && hass.states) || {};
    const registry = (hass && hass.entities) || {};
    const covers = Object.keys(states).filter((id) => id.startsWith("cover."));
    const ours = covers.filter((id) => registry[id] && registry[id].platform === INTEGRATION_DOMAIN);
    const pool = ours.length ? ours : covers;
    const text = (id) => `${id} ${(states[id] && states[id].attributes.friendly_name) || ""}`;

    let bottom = pool.find((id) => /bottom/i.test(text(id)));
    let top;
    if (bottom) {
      const device = registry[bottom] && registry[bottom].device_id;
      top =
        pool.find((id) => id === bottom.replace(/bottom/i, "top")) ||
        pool.find(
          (id) => id !== bottom && device && registry[id] && registry[id].device_id === device,
        ) ||
        pool.find((id) => id !== bottom && /top/i.test(text(id)));
    }
    if (!bottom) bottom = pool[0];
    if (!top) top = pool.find((id) => id !== bottom) || bottom;
    return {
      bottom_entity: bottom || "cover.shade_bottom_rail",
      top_entity: top || "cover.shade_top_rail",
    };
  }

  static getConfigForm() {
    const labels = {
      name: "Name",
      bottom_entity: "Bottom rail entity",
      top_entity: "Top rail entity",
      invert_bottom: "Invert bottom rail direction",
      invert_top: "Invert top rail direction",
    };
    const helpers = {
      invert_bottom: "Enable if the bottom rail moves the wrong way in the drawing",
      invert_top: "Enable if the top rail moves the wrong way in the drawing",
    };
    return {
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "bottom_entity", required: true, selector: { entity: { filter: { domain: "cover" } } } },
        { name: "top_entity", required: true, selector: { entity: { filter: { domain: "cover" } } } },
        {
          type: "grid",
          name: "",
          schema: [
            { name: "invert_bottom", selector: { boolean: {} } },
            { name: "invert_top", selector: { boolean: {} } },
          ],
        },
      ],
      computeLabel: (schema) => labels[schema.name],
      computeHelper: (schema) => helpers[schema.name],
    };
  }

  // ------------------------------------------------------------ model helpers

  _entityId(rail) {
    return rail === "top" ? this._config.top_entity : this._config.bottom_entity;
  }

  /** Map a position to drawing y (0 = top, 100 = sill). Self-inverse. */
  _mapPosY(rail, value) {
    const base = rail === "top" ? value : 100 - value;
    return this._config[`invert_${rail}`] ? 100 - base : base;
  }

  /** True if open_cover moves this rail up in the drawing. */
  _openMovesUp(rail) {
    return this._mapPosY(rail, 100) < this._mapPosY(rail, 0);
  }

  _railInfo(rail) {
    const id = this._entityId(rail);
    const st = this._hass && this._hass.states ? this._hass.states[id] : undefined;
    const available = Boolean(st) && st.state !== "unavailable";
    const features = st ? Number(st.attributes.supported_features) || 0 : 0;
    const raw = st ? st.attributes.current_position : undefined;
    const reported =
      typeof raw === "number" && Number.isFinite(raw) ? clamp(Math.round(raw), 0, 100) : null;
    const local = this._local[rail];
    let display = reported;
    if (local.drag !== null) display = local.drag;
    else if (local.pending) display = local.pending.pos;
    const can = (bit) => available && (features & bit) !== 0;
    return {
      id,
      st,
      available,
      features,
      reported,
      display,
      canSet: can(FEAT_SET_POSITION),
      canOpen: can(FEAT_OPEN),
      canClose: can(FEAT_CLOSE),
      canStop: can(FEAT_STOP),
    };
  }

  /** y of a rail as currently drawn. Unknown position: draw shade fully closed. */
  _displayY(rail, info = this._railInfo(rail)) {
    if (info.display === null) return rail === "top" ? 0 : 100;
    return this._mapPosY(rail, info.display);
  }

  _expirePending() {
    const now = Date.now();
    for (const rail of RAILS) {
      const pending = this._local[rail].pending;
      if (!pending) continue;
      const { reported } = this._railInfo(rail);
      if (now >= pending.until || (reported !== null && Math.abs(reported - pending.pos) <= 1)) {
        this._local[rail].pending = null;
      }
    }
  }

  _schedulePendingTimer() {
    let next = 0;
    for (const rail of RAILS) {
      const pending = this._local[rail].pending;
      if (pending && (!next || pending.until < next)) next = pending.until;
    }
    if (next === this._pendingTimerAt) return;
    clearTimeout(this._pendingTimer);
    this._pendingTimer = undefined;
    this._pendingTimerAt = next;
    if (next) {
      this._pendingTimer = setTimeout(() => {
        this._pendingTimer = undefined;
        this._pendingTimerAt = 0;
        this._render();
      }, Math.max(0, next - Date.now()) + 50);
    }
  }

  _cancelLocal() {
    clearTimeout(this._keyTimer);
    this._keyTimer = undefined;
    this._keyRail = null;
    this._drag = null;
    if (this._els) this._els.card.classList.remove("dragging");
    for (const rail of RAILS) this._local[rail] = { drag: null, pending: null };
  }

  // ------------------------------------------------------------------ render

  _name() {
    const cfg = this._config;
    if (cfg.name) return String(cfg.name);
    const hass = this._hass;
    if (!hass) return "";
    const id = cfg.bottom_entity;
    const entry = hass.entities && hass.entities[id];
    const device = entry && entry.device_id && hass.devices && hass.devices[entry.device_id];
    if (device && (device.name_by_user || device.name)) return device.name_by_user || device.name;
    const st = hass.states[id];
    const friendly = st && st.attributes.friendly_name;
    if (friendly) return friendly.replace(/[\s:-]*bottom[\s_]*rail\s*$/i, "") || friendly;
    return "Top-down/bottom-up shade";
  }

  _stateText(info) {
    if (!info.st) return "Not found";
    if (info.st.state === "unavailable") return this._formatState(info.st) || "Unavailable";
    if (info.reported !== null && info.display !== null && Math.abs(info.display - info.reported) > 1) {
      return `now ${info.reported}%`;
    }
    if (info.features === 0) return "Control disabled";
    if (info.st.state === "opening" || info.st.state === "closing" || info.st.state === "unknown") {
      return this._formatState(info.st);
    }
    return "";
  }

  _formatState(st) {
    const hass = this._hass;
    if (hass && typeof hass.formatEntityState === "function") {
      try {
        return hass.formatEntityState(st);
      } catch (_err) {
        // fall through
      }
    }
    return st.state.charAt(0).toUpperCase() + st.state.slice(1);
  }

  _render() {
    if (!this._config || !this._els) return;
    this._expirePending();
    const els = this._els;
    const info = { top: this._railInfo("top"), bottom: this._railInfo("bottom") };
    const y = { top: this._displayY("top", info.top), bottom: this._displayY("bottom", info.bottom) };

    setText(els.header, this._name());

    setStyle(els.fabric, "top", `${y.top}%`);
    setStyle(els.fabric, "height", `${Math.max(0, y.bottom - y.top)}%`);
    els.win.classList.toggle("inactive", !info.top.canSet && !info.bottom.canSet);

    for (const rail of RAILS) {
      const i = info[rail];
      const railEl = els.rail[rail];
      setStyle(railEl, "top", `${y[rail]}%`);
      railEl.classList.toggle("disabled", !i.canSet);
      setAttr(railEl, "tabindex", i.canSet ? "0" : "-1");
      setAttr(railEl, "aria-disabled", i.canSet ? "false" : "true");
      setAttr(railEl, "aria-valuenow", String(i.display === null ? 0 : i.display));
      setAttr(railEl, "aria-valuetext", i.display === null ? "unknown" : `${i.display}%`);

      const ghost = els.ghost[rail];
      const showGhost = i.reported !== null && i.display !== null && Math.abs(i.display - i.reported) > 1;
      ghost.classList.toggle("show", showGhost);
      if (showGhost) setStyle(ghost, "top", `${this._mapPosY(rail, i.reported)}%`);

      els.rc[rail].classList.toggle("unavailable", !i.available);
      setText(els.pct[rail], i.display === null ? "—" : `${i.display}%`);
      const stateText = this._stateText(i);
      setText(els.sub[rail], stateText);
      // full text as tooltip, the label is truncated on narrow cards
      setAttr(els.label[rail], "title", stateText ? `${RAIL_LABEL[rail]} - ${stateText}` : RAIL_LABEL[rail]);

      const upIsOpen = this._openMovesUp(rail);
      const btn = els.btn[rail];
      btn.up.disabled = !(upIsOpen ? i.canOpen : i.canClose);
      btn.down.disabled = !(upIsOpen ? i.canClose : i.canOpen);
      btn.stop.disabled = !i.canStop;
      const label = RAIL_LABEL[rail];
      setAttr(btn.up, "title", `Raise ${label.toLowerCase()} (${upIsOpen ? "open" : "close"})`);
      setAttr(btn.down, "title", `Lower ${label.toLowerCase()} (${upIsOpen ? "close" : "open"})`);
      setAttr(btn.stop, "title", `Stop ${label.toLowerCase()}`);
      setAttr(btn.up, "aria-label", btn.up.title);
      setAttr(btn.down, "aria-label", btn.down.title);
      setAttr(btn.stop, "aria-label", btn.stop.title);
    }

    this._schedulePendingTimer();
  }

  // ---------------------------------------------------------------- actions

  _callService(rail, service, data = {}) {
    if (!this._hass) return Promise.resolve();
    // hass.callService shows its own error toast; we only need to clean up.
    const hass = this._hass;
    const serviceData = { entity_id: this._entityId(rail), ...data };
    return new Promise((resolve) => resolve(hass.callService("cover", service, serviceData)));
  }

  /**
   * Run service calls strictly in order, awaiting each before the next.
   * steps: [{ rail, service, data, pending }] where `pending` is the target
   * position to display until the state catches up (null = show real state).
   * If a call fails, the remaining steps are dropped.
   */
  _runSequence(steps) {
    if (!steps.length) {
      this._render();
      return;
    }
    const until = Date.now() + PENDING_TIMEOUT_MS;
    for (const step of steps) {
      step.pendingObj = step.pending === null ? null : { pos: step.pending, until };
      this._local[step.rail].pending = step.pendingObj;
    }
    this._render();
    const clearFrom = (index) => {
      for (const step of steps.slice(index)) {
        if (step.pendingObj && this._local[step.rail].pending === step.pendingObj) {
          this._local[step.rail].pending = null;
        }
      }
      this._render();
    };
    (async () => {
      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i];
        try {
          await this._callService(step.rail, step.service, step.data);
        } catch (_err) {
          clearFrom(i);
          return;
        }
      }
    })();
  }

  /**
   * Commit a drag / key gesture: `orig` holds both rails' displayed
   * positions at gesture start, the local `drag` values the new ones.
   * A pushed rail is sent first, then the rail the user moved.
   */
  _commitGesture(rail, orig) {
    const other = otherRail(rail);
    const pos = this._local[rail].drag;
    const otherPos = this._local[other].drag;
    this._local[rail].drag = null;
    this._local[other].drag = null;
    const steps = [];
    if (otherPos !== null && otherPos !== orig[other]) {
      steps.push({ rail: other, service: "set_cover_position", data: { position: otherPos }, pending: otherPos });
    }
    if (pos !== null && pos !== orig[rail]) {
      steps.push({ rail, service: "set_cover_position", data: { position: pos }, pending: pos });
    }
    if (steps.some((step) => !this._railInfo(step.rail).canSet)) {
      this._render();
      return;
    }
    this._runSequence(steps);
  }

  _revertGesture() {
    for (const rail of RAILS) this._local[rail].drag = null;
    this._render();
  }

  _gestureOrigin() {
    return { top: this._railInfo("top").display, bottom: this._railInfo("bottom").display };
  }

  _onButton(rail, action) {
    const info = this._railInfo(rail);
    let service;
    if (action === "stop") {
      if (!info.canStop) return;
      service = "stop_cover";
    } else {
      const open = (action === "up") === this._openMovesUp(rail);
      if (open ? !info.canOpen : !info.canClose) return;
      service = open ? "open_cover" : "close_cover";
    }
    if (this._keyRail) {
      clearTimeout(this._keyTimer);
      this._keyRail = null;
      for (const r of RAILS) this._local[r].drag = null;
    }
    const steps = [];
    if (action !== "stop") {
      // Full travel to an end stop: push the other rail out of the way first
      // if this rail would cross it (only possible towards the other rail).
      const other = otherRail(rail);
      const targetY = action === "up" ? 0 : 100;
      const otherY = this._displayY(other);
      const crosses = rail === "top" ? targetY > otherY : targetY < otherY;
      const push = crosses ? this._endStopStep(other, targetY) : null;
      if (push) steps.push(push);
    }
    // The moved rail shows its real state from now on.
    steps.push({ rail, service, data: {}, pending: null });
    this._runSequence(steps);
  }

  /** Step that sends a rail to the end stop at drawing y 0 or 100, or null. */
  _endStopStep(rail, targetY) {
    const info = this._railInfo(rail);
    const position = this._mapPosY(rail, targetY); // 0 or 100
    if (position === 100 && info.canOpen) return { rail, service: "open_cover", data: {}, pending: 100 };
    if (position === 0 && info.canClose) return { rail, service: "close_cover", data: {}, pending: 0 };
    if (info.canSet) return { rail, service: "set_cover_position", data: { position }, pending: position };
    return null;
  }

  _moreInfo(rail) {
    this.dispatchEvent(
      new CustomEvent("hass-more-info", {
        bubbles: true,
        composed: true,
        detail: { entityId: this._entityId(rail) },
      }),
    );
  }

  // ------------------------------------------------------- pointer dragging

  /** Pointer position in drawing units (may be outside 0..100). */
  _pointerY(ev) {
    const rect = this._els.track.getBoundingClientRect();
    if (!rect.height) return null;
    return ((ev.clientY - rect.top) / rect.height) * 100;
  }

  /**
   * Move a rail to drawing y during a gesture. If it would cross the other
   * rail, the other rail is pushed along and stays at the furthest point it
   * was pushed to when the gesture moves back (sticky push). If the other
   * rail is not controllable the moved rail is clamped at it instead.
   */
  _applyY(rail, yValue) {
    const other = otherRail(rail);
    // Integer y keeps both positions integral and exactly equal when pushing.
    let y = clamp(Math.round(yValue), 0, 100);
    const otherY = this._displayY(other); // includes an earlier push
    const crosses = rail === "top" ? y > otherY : y < otherY;
    if (crosses) {
      if (this._railInfo(other).canSet) {
        this._local[other].drag = this._mapPosY(other, y);
      } else {
        y = otherY;
      }
    }
    this._local[rail].drag = this._mapPosY(rail, y);
    this._render();
  }

  _onPointerDown(ev) {
    if (this._drag || !this._config || !this._hass) return;
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    if (!ev.isPrimary) return;
    const py = this._pointerY(ev);
    if (py === null) return;

    this._flushKey();
    const info = { top: this._railInfo("top"), bottom: this._railInfo("bottom") };
    if (!info.top.canSet && !info.bottom.canSet) return;

    const heightPx = this._els.track.getBoundingClientRect().height;
    const unitsToPx = heightPx / 100;
    const yTop = this._displayY("top", info.top);
    const yBottom = this._displayY("bottom", info.bottom);
    const dTop = Math.abs(py - yTop) * unitsToPx;
    const dBottom = Math.abs(py - yBottom) * unitsToPx;
    const nearTop = dTop <= GRAB_TOLERANCE_PX;
    const nearBottom = dBottom <= GRAB_TOLERANCE_PX;

    let rail = null; // null = decide by first movement direction
    let jump = false;
    if (nearTop && nearBottom) {
      if (Math.abs(dTop - dBottom) > AMBIGUOUS_PX) rail = dTop < dBottom ? "top" : "bottom";
    } else if (nearTop) {
      rail = "top";
    } else if (nearBottom) {
      rail = "bottom";
    } else {
      // Click on the glass / fabric: move the matching rail there.
      jump = true;
      if (py < yTop) rail = "top";
      else if (py > yBottom) rail = "bottom";
      else rail = dTop <= dBottom ? "top" : "bottom";
    }
    if (rail && !info[rail].canSet) return;

    ev.preventDefault();
    try {
      this._els.win.setPointerCapture(ev.pointerId);
    } catch (_err) {
      // capture is best effort (e.g. synthetic events)
    }
    this._drag = {
      pointerId: ev.pointerId,
      startClientY: ev.clientY,
      startPointerY: py,
      rail: null,
      anchorPointerY: 0,
      anchorRailY: 0,
      orig: null,
    };
    this._els.card.classList.add("dragging");
    if (rail) this._grab(rail, py, jump);
  }

  _grab(rail, pointerY, jump) {
    const drag = this._drag;
    drag.rail = rail;
    drag.orig = this._gestureOrigin();
    drag.anchorPointerY = pointerY;
    drag.anchorRailY = jump ? pointerY : this._displayY(rail);
    this._els.rail[rail].focus({ preventScroll: true });
    this._applyY(rail, drag.anchorRailY);
  }

  _onPointerMove(ev) {
    const drag = this._drag;
    if (!drag || ev.pointerId !== drag.pointerId) return;
    const py = this._pointerY(ev);
    if (py === null) return;
    if (!drag.rail) {
      const dyPx = ev.clientY - drag.startClientY;
      if (Math.abs(dyPx) < DIRECTION_THRESHOLD_PX) return;
      // Rails on top of each other: dragging up takes the top rail, dragging
      // down the bottom rail, so the pair separates instead of pushing.
      const rail = dyPx < 0 ? "top" : "bottom";
      if (!this._railInfo(rail).canSet) {
        this._endDrag(false);
        return;
      }
      this._grab(rail, drag.startPointerY, false);
    }
    this._applyY(drag.rail, drag.anchorRailY + (py - drag.anchorPointerY));
  }

  _onPointerEnd(ev, commit) {
    const drag = this._drag;
    if (!drag || ev.pointerId !== drag.pointerId) return;
    this._endDrag(commit);
  }

  _endDrag(commit) {
    const drag = this._drag;
    if (!drag) return;
    this._drag = null;
    this._els.card.classList.remove("dragging");
    try {
      if (this._els.win.hasPointerCapture(drag.pointerId)) {
        this._els.win.releasePointerCapture(drag.pointerId);
      }
    } catch (_err) {
      // ignore
    }
    if (drag.rail && commit) this._commitGesture(drag.rail, drag.orig);
    else this._revertGesture();
  }

  // --------------------------------------------------------------- keyboard

  _onKeyDown(rail, ev) {
    let target;
    const curY = () => this._displayY(rail);
    switch (ev.key) {
      case "ArrowUp":
        target = () => curY() - KEY_STEP;
        break;
      case "ArrowDown":
        target = () => curY() + KEY_STEP;
        break;
      case "PageUp":
        target = () => curY() - KEY_PAGE_STEP;
        break;
      case "PageDown":
        target = () => curY() + KEY_PAGE_STEP;
        break;
      case "Home":
        target = () => 0;
        break;
      case "End":
        target = () => 100;
        break;
      default:
        return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    if (this._drag) return;
    const info = this._railInfo(rail);
    if (!info.canSet) return;
    if (this._keyRail !== rail) {
      this._flushKey();
      this._keyRail = rail;
      this._keyOrig = this._gestureOrigin();
    }
    this._applyY(rail, target());
    clearTimeout(this._keyTimer);
    this._keyTimer = setTimeout(() => this._flushKey(), KEY_COMMIT_DELAY_MS);
  }

  _flushKey() {
    clearTimeout(this._keyTimer);
    this._keyTimer = undefined;
    const rail = this._keyRail;
    if (!rail) return;
    this._keyRail = null;
    this._commitGesture(rail, this._keyOrig);
  }
}

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function setAttr(el, name, value) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function setStyle(el, prop, value) {
  if (el.style[prop] !== value) el.style[prop] = value;
}

/** The plain card: only the window drawing, no header, percentages or buttons. */
class PowerViewTdbuCard extends PowerViewTdbuControlsCard {
  _build() {
    super._build();
    this._els.card.classList.add("window-only");
    this._els.win.setAttribute("role", "group");
  }

  _render() {
    super._render();
    // no visible title, so name the drawing for assistive technology
    if (this._config && this._els) setAttr(this._els.win, "aria-label", this._name());
  }

  getGridOptions() {
    return { columns: 3, rows: 3, min_columns: 2, min_rows: 3 };
  }

  static getConfigForm() {
    const form = super.getConfigForm();
    return { ...form, schema: form.schema.filter((item) => item.name !== "name") };
  }
}

const CARDS = [
  {
    type: CARD_TAG,
    element: PowerViewTdbuCard,
    name: "PowerView Top-Down/Bottom-Up",
    description:
      "Control both rails of a Hunter Douglas PowerView top-down/bottom-up shade by dragging them in a window drawing.",
  },
  {
    type: CONTROLS_CARD_TAG,
    element: PowerViewTdbuControlsCard,
    name: "PowerView Top-Down/Bottom-Up with controls",
    description:
      "The window drawing of a Hunter Douglas PowerView top-down/bottom-up shade plus title, rail positions and raise / stop / lower buttons.",
  },
];

window.customCards = window.customCards || [];
for (const { type, element, name, description } of CARDS) {
  if (!customElements.get(type)) customElements.define(type, element);
  if (!window.customCards.some((card) => card.type === type)) {
    window.customCards.push({
      type,
      name,
      description,
      preview: true,
      documentationURL: "https://github.com/patman15/hdpv_ble",
    });
  }
}
