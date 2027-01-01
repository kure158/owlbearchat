import { createId } from "./browser-compat.js";

const CHANNEL = "com.custom.screenchat.chess";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pendingKey = (id) => `com.custom.screenchat.chessInvite.${id}`;
const pieces = { w: "♔♕♖♗♘♙", b: "♚♛♜♝♞♟" };
const send = (OBR, event) => OBR.broadcast.sendMessage(CHANNEL, event, { destination: "REMOTE" });

export async function challengeChess(OBR, name) {
  const players = await OBR.party.getPlayers();
  const matches = players.filter((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (matches.length !== 1) throw new Error(matches.length ? "Více hráčů má stejné jméno." : "Hráč s tímto jménem není v místnosti.");
  const peer = matches[0].connectionId;
  const id = createId();
  const key = pendingKey(await OBR.player.getConnectionId());
  localStorage.setItem(key, JSON.stringify({ id, peer, expires: Date.now() + 120000 }));
  await send(OBR, { type: "invite", id, to: peer });
}

async function openChess(OBR, id, peer, name, invite) {
  const [viewWidth, viewHeight] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
  const width = Math.min(430, Math.max(1, viewWidth - 32));
  const height = Math.min(invite ? 150 : 550, Math.max(1, viewHeight - 32));
  const url = new URL(location.href);
  const left = (viewWidth - width) / 2;
  const top = (viewHeight - height) / 2;
  url.search = new URLSearchParams({ mode: "chess", id, peer, name, invite: Number(invite),
    expandedHeight: Math.min(550, Math.max(1, viewHeight - 32)), left, top });
  await OBR.popover.open({
    id: `com.custom.screenchat.chess.${id}`, url: url.href, width, height,
    anchorReference: "POSITION", anchorPosition: { left: (viewWidth - width) / 2, top: (viewHeight - height) / 2 },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" }, hidePaper: true, disableClickAway: true
  });
}

export async function listenForChess(OBR) {
  const self = await OBR.player.getConnectionId();
  const seen = new Set();
  OBR.broadcast.onMessage(CHANNEL, async ({ data, connectionId }) => {
    if (!data || data.to !== self || typeof data.id !== "string" || !UUID.test(data.id)) return;
    if (!["invite", "accept", "decline"].includes(data.type) || seen.has(`${data.type}:${data.id}`)) return;
    try {
      const player = (await OBR.party.getPlayers()).find((p) => p.connectionId === connectionId);
      if (!player) return;
      if (data.type !== "invite") {
        const key = pendingKey(self);
        const pending = JSON.parse(localStorage.getItem(key));
        if (pending?.id !== data.id || pending.peer !== connectionId || pending.expires < Date.now()) return;
        localStorage.removeItem(key);
      }
      seen.add(`${data.type}:${data.id}`);
      if (seen.size > 200) seen.delete(seen.values().next().value);
      if (data.type === "decline") {
        await OBR.notification.show(`${player.name} odmítl výzvu k šachům.`);
      } else {
        await openChess(OBR, data.id, connectionId, player.name, data.type === "invite");
      }
    } catch (error) {
      console.error(error);
    }
  });
}

export async function initChessWindow(OBR, params, bindFloating) {
  const id = params.get("id");
  const peer = params.get("peer");
  if (!UUID.test(id ?? "") || !peer) return;
  const { Chess } = await import("./vendor/chess.mjs");
  const self = await OBR.player.getConnectionId();
  const invite = params.get("invite") === "1";
  const color = invite ? "b" : "w";
  const game = new Chess();
  const get = (name) => document.getElementById(name);
  const status = get("chess-status");
  const board = get("chess-board");
  const controls = get("chess-invitation");
  const close = () => OBR.popover.close(`com.custom.screenchat.chess.${id}`);
  const transmit = (type, extra = {}) => send(OBR, { id, to: peer, type, ...extra });
  let started = !invite || params.get("started") === "1";
  let ready = params.get("ready") === "1";
  let busy = false;
  let selected;
  let ended = params.get("ended") === "1";
  let opponentReady = false;
  get("chess-title").textContent = `Šachy · ${params.get("name") ?? "soupeř"}`;
  if (params.get("pgn")) game.loadPgn(params.get("pgn"));
  bindFloating?.("chess", document.querySelector("#chess-ui header"), get("chess-content"), () => ({
    id, peer, name: params.get("name"), invite: Number(invite),
    expandedHeight: params.get("expandedHeight"), started: Number(started), ready: Number(ready),
    ended: Number(ended), pgn: game.pgn()
  }), `com.custom.screenchat.chess.${id}`);
  get("chess-close").addEventListener("click", async () => {
    if (busy) return;
    try { await transmit(started ? "leave" : "decline"); } catch (error) { console.error(error); }
    await close();
  });
  get("chess-decline").addEventListener("click", () => get("chess-close").click());
  get("chess-accept").addEventListener("click", async () => {
    if (started || busy) return;
    busy = true;
    try {
      await OBR.popover.setHeight(`com.custom.screenchat.chess.${id}`, Number(params.get("expandedHeight")) || 550);
      started = true;
      await transmit("accept");
      if (opponentReady) {
        ready = true;
        await transmit("ready");
      }
      render();
    } catch (error) {
      started = false;
      status.textContent = "Výzvu se nepodařilo přijmout.";
    } finally { busy = false; }
  });

  OBR.broadcast.onMessage(CHANNEL, async ({ data, connectionId }) => {
    if (!data || connectionId !== peer || data.id !== id || data.to !== self) return;
    if (data.type === "ready") {
      opponentReady = true;
      if (!started) return;
      if (ready) {
        await transmit("sync", { pgn: game.pgn() }).catch(console.error);
        return;
      }
      ready = true;
      if (color === "b") await transmit("ready").catch(console.error);
      render();
    } else if (data.type === "leave") {
      ended = true;
      render();
    } else if (data.type === "sync" && ready && !ended && game.turn() !== color && typeof data.pgn === "string") {
      try {
        const remote = new Chess();
        remote.loadPgn(data.pgn);
        const local = game.history();
        const moves = remote.history();
        if (moves.length === local.length + 1 && local.every((move, index) => move === moves[index])) {
          game.move(moves.slice(-1)[0]);
          render();
        }
      } catch (error) { console.error(error); }
    } else if (data.type === "move" && ready && !ended && game.turn() !== color && data.ply === game.history().length) {
      try {
        const { from, to, promotion } = data.move;
        game.move({ from, to, promotion });
        render();
      } catch (error) { console.error(error); }
    }
  });

  async function pick(square) {
    if (!ready || busy || ended || game.isGameOver() || game.turn() !== color) return;
    if (game.get(square)?.color === color) {
      selected = selected === square ? undefined : square;
      render();
      return;
    }
    if (!selected) return;
    const promotion = get("chess-promotion").value;
    const ply = game.history().length;
    let move;
    try { move = game.move({ from: selected, to: square, promotion }); }
    catch { status.textContent = "Tento tah není možný."; return; }
    selected = undefined;
    busy = true;
    render();
    try { await transmit("move", { ply, move: { from: move.from, to: move.to, promotion: move.promotion } }); }
    catch {
      game.undo();
      render();
      status.textContent = "Tah se nepodařilo odeslat.";
    } finally { busy = false; }
  }

  function render() {
    controls.hidden = started || ended;
    board.hidden = !started;
    get("chess-options").hidden = !started;
    if (ended) status.textContent = "Soupeř ukončil partii.";
    else if (!started) status.textContent = "Přijmeš výzvu k šachům?";
    else if (game.isCheckmate()) status.textContent = game.turn() === color ? "Mat. Soupeř vyhrál." : "Mat. Vyhrál jsi.";
    else if (game.isDraw()) status.textContent = "Remíza.";
    else if (!ready) status.textContent = "Čekám na otevření šachovnice soupeře…";
    else status.textContent = (game.turn() === color ? "Jsi na tahu." : "Soupeř je na tahu.") + (game.isCheck() ? " Šach." : "");
    if (!started) return;
    const files = color === "w" ? "abcdefgh" : "hgfedcba";
    const ranks = color === "w" ? "87654321" : "12345678";
    board.replaceChildren();
    for (const [rankIndex, rank] of [...ranks].entries()) {
      for (const [fileIndex, file] of [...files].entries()) {
        const square = file + rank;
        const piece = game.get(square);
        const button = document.createElement("button");
        button.type = "button";
        button.className = (rankIndex + fileIndex) % 2 ? "dark" : "light";
        button.setAttribute("aria-label", square + (piece ? ` ${piece.color}${piece.type}` : ""));
        button.setAttribute("aria-pressed", String(selected === square));
        button.textContent = piece ? pieces[piece.color]["kqrbnp".indexOf(piece.type)] : "";
        button.addEventListener("click", () => pick(square));
        board.append(button);
      }
    }
  }
  render();
  if (started) await transmit("ready");
}
