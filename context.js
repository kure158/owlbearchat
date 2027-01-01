import { DICE_INITIATIVE_ID, MESSAGE_DURATIONS } from "./mobile-protocol.js";

// index.html has already read the address and put the right window in the page.
export const { params: urlParams, mode, mobile, mobileWindow, detachedEditor, workspaceTab } = window.screenChat;

// Set once by index.html before any window starts.
export let OBR;
export function useOwlbear(client) {
  OBR = client;
}

export const META_KEY = "com.custom.screenchat.activeMessages";
export const SPELL_MOVE_CHANNEL = "com.custom.screenchat.spellMove";
export const OVERLAY_ERROR_CHANNEL = "com.custom.screenchat.overlayError";
export const OVERLAY_ID = "com.custom.screenchat.feed";
export const SETTINGS_ID = "com.custom.screenchat.settings";
export const MOBILE_INVITES_ID = "com.custom.screenchat.mobileInvites";
export const WORKSPACE_TABS = { "tab-chat": "Chat", "tab-dice": "Kostky", "tab-bestiary": "Bestiář" };
export const PANEL_IDS = { settings: SETTINGS_ID, "mobile-invites": MOBILE_INVITES_ID,
  bestiary: "com.custom.screenchat.bestiary", initiative: DICE_INITIATIVE_ID,
  snake: "com.custom.screenchat.snake",
  ...Object.fromEntries(Object.keys(WORKSPACE_TABS).map((tab) => [tab, `com.custom.screenchat.${tab}`])),
  "token-picker": "com.custom.screenchat.tokenPicker" };
export const BESTIARY_WINDOW_PREFIX = PANEL_IDS.bestiary + ".";
export const SPELL_LIBRARY_WINDOW_PREFIX = "com.custom.screenchat.spellLibrary.";
export const GAME_WINDOW_PREFIX = "com.custom.screenchat.game.";
export const GAME_BAR_HEIGHT = 48;
export const GAMES = {
  doom: { name: "DOOM", url: "https://archive.org/embed/msdos_DOOM_1993", width: 780, height: 560 },
  mario: { name: "Super Mario Bros.", url: "https://retrogamespace.com/games/super-mario-bros", width: 780, height: 560 },
  flappy: { name: "Flappy Bird", url: "https://nolanjp.github.io/flappybird-web/", width: 420, height: 560 },
  pacman: { name: "Pac-Man", url: "https://masonicgit.github.io/pacman/", width: 480, height: 560 }
};
export const LAYOUT_KEY = "obr_screenchat_layout_v3";
export const DIMENSION_LIMITS = { width: [120, 600], height: [180, 380] };
export const DEFAULT_LAYOUT = {
  size: "medium",
  width: 440,
  height: 260,
  align: "flex-end",
  position: "bottom-left",
  rollPosition: "bottom-right"
};

export function readStorage(key, fallback, storageName = "localStorage") {
  try {
    return JSON.parse(window[storageName].getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function normalizeLayout(value) {
  const choices = {
    size: ["small", "medium", "large"],
    align: ["flex-start", "flex-end"],
    position: ["top-left", "top-right", "center", "bottom-left", "bottom-right"],
    rollPosition: ["top-left", "top-right", "center", "bottom-left", "bottom-right"]
  };
  const layout = Object.fromEntries(Object.entries(choices).map(([key, options]) => {
    const selected = options.find((option) => String(option) === String(value?.[key]));
    return [key, selected ?? DEFAULT_LAYOUT[key]];
  }));
  for (const [key, [min, max]] of Object.entries(DIMENSION_LIMITS)) {
    const size = Number(value?.[key] ?? DEFAULT_LAYOUT[key]);
    layout[key] = Number.isFinite(size)
      ? Math.min(max, Math.max(min, Math.round(size)))
      : DEFAULT_LAYOUT[key];
  }
  return layout;
}

export function composerSettingsKey() {
  return `com.custom.screenchat.composerSettings.${OBR.player.id}`;
}

export function normalizeComposer(value) {
  const duration = Number(value?.duration ?? 10000);
  return {
    duration: MESSAGE_DURATIONS.includes(duration) ? duration : 10000,
    color: /^#[0-9a-f]{6}$/i.test(value?.color) ? value.color : null
  };
}
