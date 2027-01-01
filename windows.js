import { createId } from "./browser-compat.js";
import {
  BESTIARY_WINDOW_PREFIX, GAME_BAR_HEIGHT, GAME_WINDOW_PREFIX, GAMES, mobile, OBR, PANEL_IDS, SPELL_MOVE_CHANNEL,
  urlParams, WORKSPACE_TABS
} from "./context.js";
import { attachDragPreview, bestiaryWindowHeight, bindWindowDrag } from "./floating-drag.js";

export function panelWindowOptions(mode, width, height, left, top, draft = {}, id = PANEL_IDS[mode]) {
  const url = new URL(window.location.href);
  url.search = new URLSearchParams({ mode, left, top, ...draft });
  return {
    id,
    url: url.href,
    width,
    height,
    anchorReference: "POSITION",
    anchorPosition: { left, top },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    hidePaper: true,
    disableClickAway: true
  };
}

export async function openPanel(mode, draft = {}) {
  const [viewportWidth, viewportHeight] = await Promise.all([
    OBR.viewport.getWidth(),
    OBR.viewport.getHeight()
  ]);
  const workspace = Object.prototype.hasOwnProperty.call(WORKSPACE_TABS, mode);
  const width = Math.min(mode === "bestiary" ? 520 : workspace ? 440 : 360, Math.max(1, viewportWidth - 32));
  const preferredHeight = { settings: mobile ? 380 : 300, bestiary: 320, snake: 485 }[mode] ?? (workspace ? 420 : 260);
  const initialHeight = mode === "bestiary"
    ? bestiaryWindowHeight(viewportHeight, 0, preferredHeight)
    : Math.min(preferredHeight, Math.max(1, viewportHeight - 32));
  const top = mode === "bestiary"
    ? Math.max(0, Math.floor((viewportHeight - bestiaryWindowHeight(viewportHeight, 0, viewportHeight)) / 2))
    : (viewportHeight - initialHeight) / 2;
  const height = mode === "bestiary"
    ? bestiaryWindowHeight(viewportHeight, top, initialHeight) : initialHeight;
  const instance = mode === "bestiary" && (draft.creature || draft.create) ? createId() : null;
  await OBR.popover.open(panelWindowOptions(
    mode, width, height, (viewportWidth - width) / 2, top,
    mode === "bestiary" ? { ...draft, expandedHeight: height, ...(instance ? { instance } : {}) } : draft,
    instance ? BESTIARY_WINDOW_PREFIX + instance : PANEL_IDS[mode]
  ));
}

export function initPanelDrag(mode, heading, readDraft, onError, id = PANEL_IDS[mode]) {
  if (mobile) return;
  const bestiary = mode === "bestiary";
  const spellLibrary = mode === "spell-library";
  const edgeResize = bestiary || spellLibrary;
  bindWindowDrag(OBR, heading, {
    async geometry() {
      const [viewWidth, viewHeight] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
      const width = window.innerWidth;
      const height = window.innerHeight;
      const anchorTop = Number(urlParams.get("top"));
      const origin = urlParams.get("originY");
      const minimumHeight = bestiary ? bestiaryWindowHeight(viewHeight, 0, 0) : spellLibrary ? 58 : height;
      return {
        left: Number(urlParams.get("left")),
        top: anchorTop - (origin === "BOTTOM" ? height : origin === "CENTER" ? height / 2 : 0),
        width, height, viewHeight, maxLeft: viewWidth - width,
        maxTop: viewHeight - minimumHeight - (edgeResize ? 20 : 0),
        visibleHeight: edgeResize ? (top) => Math.min(height, bestiaryWindowHeight(viewHeight, top, height)) : undefined
      };
    },
    async commit({ left, top }, bounds, preview) {
      const { left: previousLeft, top: previousTop, width, height, viewHeight } = bounds;
      const draft = readDraft();
      const libraryHeight = spellLibrary ? bestiaryWindowHeight(viewHeight, top, viewHeight) : undefined;
      const nextHeight = spellLibrary && !draft.collapsed ? libraryHeight : bounds.visibleHeight?.(top) ?? height;
      const nextDraft = bestiary
        ? { ...draft, expandedHeight: bestiaryWindowHeight(viewHeight, top, draft.expandedHeight) }
        : spellLibrary ? { ...draft, floatingHeight: libraryHeight } : draft;
      await OBR.broadcast.sendMessage(SPELL_MOVE_CHANNEL, {
        id,
        next: attachDragPreview(panelWindowOptions(mode, width, nextHeight, left, top, nextDraft, id), preview),
        previous: attachDragPreview(panelWindowOptions(mode, width, height, previousLeft, previousTop, draft, id), preview)
      }, { destination: "LOCAL" });
    },
    onError(error) {
      console.error(error);
      onError();
    }
  });
}

// Interactive popovers can share this control without implementing resize or drag again.
export function bindFloatingPanel(mode, heading, content, readDraft, id = PANEL_IDS[mode], sizing) {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.textContent = "_";
  const close = heading.lastElementChild;
  const actions = document.createElement("span");
  actions.className = "floating-window-actions";
  close.before(actions);
  actions.append(toggle, close);
  let expanded = Number(urlParams.get("floatingHeight")) || window.innerHeight;
  const spellLibrary = mode === "spell-library";
  let sizingTask = Promise.resolve();
  const fit = () => {
    if ((!sizing && !spellLibrary) || mobile || toggle.disabled || content.hidden) return;
    sizingTask = sizingTask.then(async () => {
      if (toggle.disabled || content.hidden) return;
      const viewportHeight = await OBR.viewport.getHeight();
      if (toggle.disabled || content.hidden) return;
      const available = Math.max(58, viewportHeight - (Number(urlParams.get("top")) || 0) - 20);
      const height = spellLibrary ? bestiaryWindowHeight(viewportHeight, Number(urlParams.get("top")) || 0, viewportHeight) :
        Math.min(available, Math.max(58, Math.ceil(sizing.measure())));
      if (height === expanded) return;
      await OBR.popover.setHeight(id, height);
      expanded = height;
    }).catch(console.error);
  };
  const render = (collapsed) => {
    content.hidden = collapsed;
    if (collapsed && spellLibrary) {
      for (const popup of content.parentElement.querySelectorAll(":popover-open")) popup.hidePopover();
    }
    const label = collapsed ? "Rozbalit okno" : "Sbalit okno";
    toggle.title = label;
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("aria-expanded", String(!collapsed));
  };
  render(urlParams.get("collapsed") === "1");
  if (sizing && !mobile) {
    const observer = new ResizeObserver(fit);
    for (const element of sizing.observe) observer.observe(element);
  }
  if ((sizing || spellLibrary) && !mobile) {
    window.addEventListener("resize", fit);
    fit();
  }
  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    try {
      await sizingTask;
      if (!content.hidden) expanded = await OBR.popover.getHeight(id) ?? expanded;
      await OBR.popover.setHeight(id, content.hidden ? expanded : Math.min(expanded, 58));
      render(!content.hidden);
    } catch (error) {
      console.error(error);
    } finally {
      toggle.disabled = false;
      fit();
    }
  });
  initPanelDrag(mode, heading, () => ({
    ...readDraft(), collapsed: Number(content.hidden), floatingHeight: expanded
  }), () => OBR.notification.show("Okno se nepodařilo přesunout.").catch(console.error), id);
}

export function sizeToPanelContent(section) {
  const body = section.querySelector(".display-settings");
  return { observe: [body], measure: () => body.offsetHeight + 20 };
}

let spellWindowOffset = 0;

export async function openSpellLookup(query) {
  const [viewportWidth, viewportHeight] = await Promise.all([
    OBR.viewport.getWidth(),
    OBR.viewport.getHeight()
  ]);
  const width = Math.min(480, Math.max(1, viewportWidth - 32));
  const height = Math.min(500, Math.max(1, viewportHeight - 32));
  const offset = spellWindowOffset * 24;
  const left = Math.min((viewportWidth - width) / 2 + offset, (viewportWidth - width) - 16);
  const top = Math.min((viewportHeight - height) / 2 + offset, (viewportHeight - height) - 16);
  const id = `com.custom.screenchat.spell.${createId()}`;
  const url = new URL("spell.html", window.location.href);
  url.search = new URLSearchParams({ q: query, id, left, top, height });
  await OBR.popover.open({
    id,
    url: url.href,
    width,
    height,
    anchorReference: "POSITION",
    anchorPosition: { left, top },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    hidePaper: true,
    disableClickAway: true
  });
  spellWindowOffset = (spellWindowOffset + 1) % 5;
}

export async function openGame(key) {
  const [viewportWidth, viewportHeight] = await Promise.all([
    OBR.viewport.getWidth(),
    OBR.viewport.getHeight()
  ]);
  const game = GAMES[key];
  const width = Math.min(game.width, Math.max(1, viewportWidth - 32));
  const height = Math.min(mobile ? GAME_BAR_HEIGHT : game.height, Math.max(1, viewportHeight - 32));
  await OBR.popover.open(gameWindowOptions(key, width, height,
    (viewportWidth - width) / 2, (viewportHeight - height) / 2, false));
}

export function gameWindowOptions(key, width, expandedHeight, left, top, collapsed) {
  const url = new URL(window.location.href);
  url.search = new URLSearchParams({
    mode: "game", game: key, width, height: expandedHeight, left, top, collapsed: Number(collapsed)
  });
  return {
    id: GAME_WINDOW_PREFIX + key,
    url: url.href,
    width,
    height: collapsed ? Math.min(GAME_BAR_HEIGHT, expandedHeight) : expandedHeight,
    anchorReference: "POSITION",
    anchorPosition: { left, top },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    hidePaper: true,
    disableClickAway: true
  };
}
