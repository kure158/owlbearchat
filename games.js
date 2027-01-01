import {
  GAME_BAR_HEIGHT, GAME_WINDOW_PREFIX, GAMES, mobile, mode, OBR, PANEL_IDS, readStorage, SPELL_MOVE_CHANNEL, urlParams
} from "./context.js";
import { attachDragPreview, bindWindowDrag } from "./floating-drag.js";
import { publishMessage } from "./messages.js";
import { bindFloatingPanel, gameWindowOptions } from "./windows.js";

export async function start() {
  if (mode === "chess") {
    const { initChessWindow } = await import("./chess-game.js");
    await initChessWindow(OBR, urlParams, bindFloatingPanel);
  } else if (mode === "snake") {
    await initSnakeWindow();
  } else {
    initGameWindow(urlParams.get("game"));
  }
}

async function initSnakeWindow() {
  const { initSnake, submitSnakeScore, snakeLeaderboard } = await import("./snake.js");
  const shell = document.getElementById("snake-ui");
  const content = document.getElementById("snake-content");
  const id = PANEL_IDS.snake;
  const key = `screenchat.snakeDraft.${OBR.room.id}`;
  const resume = urlParams.get("resume") === "1" ? readStorage(key, null, "sessionStorage") : null;
  const snapshot = initSnake({
    content, resume,
    readLeaderboard: async () => snakeLeaderboard(await OBR.room.getMetadata()),
    watchLeaderboard: (receive) => OBR.room.onMetadataChange((metadata) => receive(snakeLeaderboard(metadata))),
    submit: (score) => submitSnakeScore(OBR, score, ({ name, score }) => publishMessage({
      sender: "Snake", senderId: OBR.player.id, duration: 10000, color: "#ffdb57",
      text: `Nejvyšší skóre ${score} nyní drží ${name}. Napiš /snake do chatu a poraž ho!`
    }))
  });
  document.getElementById("snake-close").addEventListener("click", () => OBR.popover.close(id).catch(console.error));
  bindFloatingPanel("snake", shell.querySelector("header"), content, () => {
    sessionStorage.setItem(key, JSON.stringify(snapshot()));
    return { resume: "1" };
  });
}

function initGameWindow(key) {
  const id = GAME_WINDOW_PREFIX + key;
  const game = GAMES[key];
  document.getElementById("game-title").textContent = game.name;
  document.getElementById("game-link").href = game.url;
  const toggle = document.getElementById("game-toggle");
  let busy = false;
  document.getElementById("game-close-btn").addEventListener("click", () => {
    if (!busy) OBR.popover.close(id).catch(console.error);
  });
  const frame = document.getElementById("game-frame");
  frame.title = game.name;
  if (mobile) {
    frame.hidden = true;
    toggle.hidden = true;
    return;
  }
  frame.hidden = urlParams.get("collapsed") === "1";
  frame.src = game.url;
  const header = document.querySelector("#game-ui header");
  const width = Number(urlParams.get("width")) || window.innerWidth;
  const height = Number(urlParams.get("height")) || window.innerHeight;
  const originalLeft = Number(urlParams.get("left"));
  const originalTop = Number(urlParams.get("top"));
  const renderCollapsed = (collapsed) => {
    frame.hidden = collapsed;
    const label = collapsed ? "Rozbalit hru" : "Sbalit hru";
    toggle.title = label;
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("aria-expanded", String(!collapsed));
  };
  renderCollapsed(frame.hidden);
  toggle.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    try {
      const collapsed = !frame.hidden;
      await OBR.popover.setHeight(id, collapsed ? Math.min(GAME_BAR_HEIGHT, height) : height);
      renderCollapsed(collapsed);
    } catch (error) {
      console.error(error);
    } finally {
      busy = false;
    }
  });
  bindWindowDrag(OBR, header, {
    blocked: () => busy,
    async geometry() {
      const [viewWidth, viewHeight] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
      return { left: originalLeft, top: originalTop, width, height: window.innerHeight,
        maxLeft: viewWidth - width, maxTop: viewHeight - height };
    },
    async commit({ left, top }, bounds, preview) {
      busy = true;
      try {
        await OBR.broadcast.sendMessage(SPELL_MOVE_CHANNEL, {
          id,
          next: attachDragPreview(gameWindowOptions(key, width, height, left, top, frame.hidden), preview),
          previous: attachDragPreview(gameWindowOptions(key, width, height, originalLeft, originalTop, frame.hidden), preview)
        }, { destination: "LOCAL" });
      } finally {
        busy = false;
      }
    }
  });
}
