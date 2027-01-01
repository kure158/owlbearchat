import { initTokenMenus } from "./bestiary.js";
import { createChatFeed } from "./chat-feed.js";
import { listenForChess } from "./chess-game.js";
import {
  BESTIARY_WINDOW_PREFIX, DEFAULT_LAYOUT, GAME_WINDOW_PREFIX, LAYOUT_KEY, META_KEY, normalizeLayout, OBR,
  OVERLAY_ERROR_CHANNEL, OVERLAY_ID, PANEL_IDS, readStorage, SPELL_LIBRARY_WINDOW_PREFIX, SPELL_MOVE_CHANNEL
} from "./context.js";
import { listenForD20Effects } from "./critical-hit.js";
import { listenForDiceRolls } from "./dice.js";
import { chatMessages, clearRoomMessages, publishMessage } from "./messages.js";
import { initMobileHost } from "./mobile-host.js";
import { LAYOUT_CHANNEL, TYPICO_CHANNEL } from "./mobile-protocol.js";
import { playTypico } from "./roll-sound.js";
import { watchForUpdate } from "./updates.js";
import { openPanel } from "./windows.js";

export async function start() {
  listenForD20Effects(OBR);
  watchForUpdate(() => {
    OBR.notification.show("Screen Chat má novou verzi. Obnov stránku, ať se načte.", "INFO").catch(console.error);
  });
  OBR.broadcast.onMessage(TYPICO_CHANNEL, () => {
    playTypico().catch((error) => {
      console.error(error);
      OBR.notification.show("Prohlížeč nepovolil přehrát zvuk Typico.").catch(console.error);
    });
  });
  listenForDiceRolls(OBR);
  listenForChess(OBR).catch(console.error);
  initTokenMenus(OBR, (token) => openPanel("token-picker", { token })).catch(console.error);
  const feed = createChatFeed(OBR, META_KEY, { serveSnapshots: true });
  const clearMessages = async (isConnected) => {
    await clearRoomMessages(isConnected);
    feed.clear();
  };
  initMobileHost(OBR, publishMessage, chatMessages, clearMessages, feed).catch(console.error);
  const movingWindows = new Set();
  OBR.broadcast.onMessage(SPELL_MOVE_CHANNEL, async ({ data }) => {
    if (!data || movingWindows.has(data.id)) return;
    const { id, next, previous } = data;
    const spellPage = new URL("spell.html", window.location.href);
    const panelMode = Object.keys(PANEL_IDS).find((key) => PANEL_IDS[key] === id);
    const panelPage = new URL(window.location.href);
    if (panelMode) panelPage.search = new URLSearchParams({ mode: panelMode });
    const gamePage = new URL(window.location.href);
    gamePage.search = "?mode=game";
    const valid = [next, previous].every((options) => {
      if (panelMode) return options?.id === id && options.url?.startsWith(panelPage.href + "&");
      if (typeof id === "string" && id.startsWith(BESTIARY_WINDOW_PREFIX)) {
        const bestiaryPage = new URL(window.location.href);
        bestiaryPage.search = "?mode=bestiary";
        return options?.id === id && options.url?.startsWith(bestiaryPage.href + "&") &&
          new URL(options.url).searchParams.get("instance") === id.slice(BESTIARY_WINDOW_PREFIX.length);
      }
      if (typeof id === "string" && id.startsWith(SPELL_LIBRARY_WINDOW_PREFIX)) {
        const page = new URL(window.location.href);
        page.search = "?mode=spell-library";
        return options?.id === id && options.url?.startsWith(page.href + "&") &&
          new URL(options.url).searchParams.get("instance") === id.slice(SPELL_LIBRARY_WINDOW_PREFIX.length);
      }
      if (typeof id === "string" && id.startsWith("com.custom.screenchat.chess.")) {
        const chessPage = new URL(window.location.href);
        chessPage.search = "?mode=chess";
        return options?.id === id && options.url?.startsWith(chessPage.href + "&") &&
          new URL(options.url).searchParams.get("id") === id.slice("com.custom.screenchat.chess.".length);
      }
      if (typeof id === "string" && id.startsWith(GAME_WINDOW_PREFIX)) {
        return options?.id === id && options.url?.startsWith(gamePage.href + "&") &&
          new URL(options.url).searchParams.get("game") === id.slice(GAME_WINDOW_PREFIX.length);
      }
      return options?.id?.startsWith("com.custom.screenchat.spell.") &&
        options.url?.startsWith(spellPage.href + "?");
    });
    if (!valid || previous.id !== id) return;

    movingWindows.add(id);
    try {
      await OBR.popover.close(id);
      // Give Owlbear a separate render cycle to remove the previous iframe.
      await new Promise((resolve) => setTimeout(resolve, 50));
      try {
        await OBR.popover.open(next);
      } catch (error) {
        await OBR.popover.open(previous);
        throw error;
      }
    } catch (error) {
      console.error(error);
    } finally {
      movingWindows.delete(id);
    }
  });

  let layout = normalizeLayout(readStorage(LAYOUT_KEY, DEFAULT_LAYOUT));
  let openLayout;
  let expiryTimer;
  let updates = Promise.resolve();

  const refresh = () => {
    updates = updates.then(async () => {
      clearTimeout(expiryTimer);
      const messages = feed.messages();
      if (!messages.length) {
        if (openLayout) {
          await OBR.popover.close(OVERLAY_ID);
          openLayout = undefined;
        }
        return;
      }

      const lastExpiry = Math.max(...messages.map((message) => message.deliveredAt + message.duration));
      if (messages.every((message) => message.duration > 0)) {
        expiryTimer = setTimeout(refresh, Math.max(0, lastExpiry - Date.now()));
      }

      if (openLayout === layout) return;
      if (openLayout) {
        await OBR.popover.close(OVERLAY_ID);
        openLayout = undefined;
      }
      const nextLayout = layout;
      try {
        await openOverlay(nextLayout);
      } catch (error) {
        await OBR.broadcast.sendMessage(OVERLAY_ERROR_CHANNEL, null, { destination: "LOCAL" });
        throw error;
      }
      openLayout = nextLayout;
    }).catch(console.error);
  };

  OBR.broadcast.onMessage(LAYOUT_CHANNEL, ({ data }) => {
    layout = normalizeLayout(data);
    refresh();
  });

  feed.subscribe(refresh);
}

async function openOverlay(layout) {
  const [viewportWidth, viewportHeight] = await Promise.all([
    OBR.viewport.getWidth(),
    OBR.viewport.getHeight()
  ]);
  const gap = 16;
  const width = Math.min(layout.width, Math.max(1, viewportWidth - 2 * gap));
  const height = Math.min(layout.height, Math.max(1, viewportHeight - 2 * gap));
  const [vertical, horizontal] = layout.position.split("-");
  const left = horizontal === "left" ? gap : horizontal === "right"
    ? viewportWidth - width - gap : (viewportWidth - width) / 2;
  const top = vertical === "top" ? gap : vertical === "bottom"
    ? viewportHeight - gap : viewportHeight / 2;
  const originY = vertical === "bottom" ? "BOTTOM" : vertical === "top" ? "TOP" : "CENTER";
  const url = new URL(window.location.href);
  url.search = new URLSearchParams({ mode: "overlay", size: layout.size, align: layout.align, maxHeight: height });

  await OBR.popover.open({
    id: OVERLAY_ID,
    url: url.href,
    width,
    height: Math.min(height, 80),
    anchorReference: "POSITION",
    anchorPosition: { left, top },
    transformOrigin: { horizontal: "LEFT", vertical: originY },
    hidePaper: true,
    disableClickAway: true
  });
}
