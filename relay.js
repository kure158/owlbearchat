import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createHmac, randomBytes } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import {
  HOST_KEY_PATTERN, HOST_REPLACED, HOST_UNAVAILABLE, INVITE_PATTERN, INVITE_REVOKED,
  readD20Effect, readMobileDraft, readMobileRoll
} from "./mobile-protocol.js";

const html = "text/html; charset=utf-8";
const javascript = "text/javascript; charset=utf-8";
const pages = new Map([
  ["/", ["index.html", html]],
  ["/spell.html", ["spell.html", html]],
  ["/spell-catalog.js", ["spell-catalog.js", javascript]],
  ["/spell-links.js", ["spell-links.js", javascript]],
  ["/roll.html", ["roll.html", html]],
  ["/dice.js", ["dice.js", javascript]],
  ["/roll-sound.js", ["roll-sound.js", javascript]],
  ["/floating-drag.js", ["floating-drag.js", javascript]],
  ["/bestiary.js", ["bestiary.js", javascript]],
  ["/critical-hit.html", ["critical-hit.html", html]],
  ["/critical-hit.js", ["critical-hit.js", javascript]],
  ["/gif/d20-1.gif", ["gif/d20-1.gif", "image/gif"]],
  ["/gif/d20-20.gif", ["gif/d20-20.gif", "image/gif"]],
  ["/chess-game.js", ["chess-game.js", javascript]],
  ["/vendor/chess.mjs", ["vendor/chess.mjs", javascript]],
  ["/vendor/owlbear-sdk.mjs", ["vendor/owlbear-sdk.mjs", javascript]],
  ["/mobile.js", ["mobile.js", javascript]],
  ["/mobile-host.js", ["mobile-host.js", javascript]],
  ["/mobile-protocol.js", ["mobile-protocol.js", javascript]],
  ["/browser-compat.js", ["browser-compat.js", javascript]],
  ["/context.js", ["context.js", javascript]],
  ["/messages.js", ["messages.js", javascript]],
  ["/windows.js", ["windows.js", javascript]],
  ["/panel.js", ["panel.js", javascript]],
  ["/chat.js", ["chat.js", javascript]],
  ["/settings.js", ["settings.js", javascript]],
  ["/games.js", ["games.js", javascript]],
  ["/bestiary-windows.js", ["bestiary-windows.js", javascript]],
  ["/dice-windows.js", ["dice-windows.js", javascript]],
  ["/updates.js", ["updates.js", javascript]],
  ["/chat-feed.js", ["chat-feed.js", javascript]],
  ["/theme.css", ["theme.css", "text/css; charset=utf-8"]],
  ["/mobile.css", ["mobile.css", "text/css; charset=utf-8"]]
]);
const server = createServer(async (request, response) => {
  const path = request.url?.split("?")[0];
  if (!["GET", "HEAD"].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  if (path === "/healthz") {
    response.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    }).end(request.method === "HEAD" ? undefined : "ok\n");
    return;
  }
  const asset = pages.get(path) ??
    (/^\/icons\/[a-z0-9-]+\.svg$/.test(path) ? [path.slice(1), "image/svg+xml"] : undefined);
  if (!asset) {
    response.writeHead(404).end();
    return;
  }
  const [file, type] = asset;
  try {
    const body = await readFile(new URL(file, import.meta.url));
    response.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": "no-cache",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff"
    }).end(request.method === "HEAD" ? undefined : body);
  } catch (error) {
    response.writeHead(error.code === "ENOENT" ? 404 : 500).end();
  }
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 24 * 1024 });
const rooms = new Map();
const gmInvites = new Map();
const revoked = new Set();
const pending = new Map();
const token = () => randomBytes(18).toString("base64url");
const inviteFor = (key, role) => {
  const hash = createHmac("sha256", Buffer.from(key, "hex")).update(`owlbear-chat/invite/v1/${role}`);
  return `v1_${hash.digest("base64url").slice(0, 24)}`;
};
const send = (socket, data) => {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 128 * 1024) {
    socket.terminate();
    return;
  }
  socket.send(JSON.stringify(data));
};

server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/chat" || sockets.clients.size >= 300) {
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(request, socket, head, (client) => sockets.emit("connection", client));
});

sockets.on("connection", (socket) => {
  let room;
  let nickname;
  let participantId;
  let isGM = false;
  const limits = new Map();
  const inFlight = new Map();
  socket.alive = true;
  const handshake = setTimeout(() => socket.close(1008), 5000);
  socket.on("pong", () => { socket.alive = true; });
  socket.on("error", () => socket.terminate());
  socket.on("close", () => {
    clearTimeout(handshake);
    for (const id of inFlight.values()) pending.get(id)?.finish(false);
    if (!room) return;
    if (room.host === socket) {
      if (rooms.get(room.invite) === room) {
        rooms.delete(room.invite);
        gmInvites.delete(room.gmInvite);
      }
      const code = room.persistent && !room.revoked ? HOST_UNAVAILABLE : INVITE_REVOKED;
      for (const guest of room.guests) guest.close(code);
      for (const request of pending.values()) {
        if (request.room === room) request.finish(false);
      }
    } else {
      room.guests.delete(socket);
    }
  });

  socket.on("message", (raw, binary) => {
    if (binary) return socket.close(1003);
    let data;
    try { data = JSON.parse(raw); } catch { return socket.close(1007); }
    if (!data || typeof data !== "object") return socket.close(1007);

    if (!room) {
      clearTimeout(handshake);
      if (data.type === "host") {
        const persistent = typeof data.hostKey === "string" && HOST_KEY_PATTERN.test(data.hostKey);
        if (data.hostKey !== undefined && !persistent) return socket.close(1008);
        const invite = persistent ? inviteFor(data.hostKey, "player") : token();
        const gmInvite = persistent ? inviteFor(data.hostKey, "gm") : token();
        if (revoked.has(invite)) return socket.close(INVITE_REVOKED);
        const previous = rooms.get(invite);
        if (!previous && rooms.size >= 30) return socket.close(1013);
        room = { invite, gmInvite, persistent, host: socket, guests: new Set(), messages: [] };
        rooms.set(invite, room);
        gmInvites.set(gmInvite, room);
        previous?.host.close(HOST_REPLACED);
        send(socket, { type: "hosted", invite, gmInvite });
        return;
      }
      if (data.type !== "join" || typeof data.invite !== "string" || !INVITE_PATTERN.test(data.invite) ||
          typeof data.nickname !== "string") return socket.close(1008);
      const gmRoom = gmInvites.get(data.invite);
      const target = gmRoom ?? rooms.get(data.invite);
      nickname = data.nickname.trim();
      if (!nickname || nickname.length > 40) return socket.close(1008);
      if (revoked.has(data.invite)) return socket.close(INVITE_REVOKED);
      if (!target || target.host.readyState !== WebSocket.OPEN || (target.persistent && !target.ready)) {
        return socket.close(data.invite.startsWith("v1_") ? HOST_UNAVAILABLE : INVITE_REVOKED);
      }
      if (target.guests.size >= 25) return socket.close(1008);
      participantId = token();
      isGM = Boolean(gmRoom);
      room = target;
      room.guests.add(socket);
      socket.participantId = participantId;
      send(socket, { type: "joined", role: isGM ? "GM" : "PLAYER", messages: room.messages });
      return;
    }

    if (room.host === socket) {
      if (rooms.get(room.invite) !== room) return;
      if (data.type === "revoke") {
        room.revoked = true;
        revoked.add(room.invite);
        revoked.add(room.gmInvite);
        while (revoked.size > 1000) revoked.delete(revoked.values().next().value);
        socket.close(INVITE_REVOKED);
      } else if (data.type === "messages" && Array.isArray(data.messages)) {
        room.messages = data.messages;
        room.ready = true;
        for (const guest of room.guests) send(guest, { type: "messages", messages: room.messages });
      } else if (data.type === "result") {
        const request = pending.get(data.id);
        if (request?.room === room) request.finish(data.ok === true, data.item);
      } else if (data.type === "roll" && typeof data.roll?.sender === "string" &&
                 Array.isArray(data.roll.totals) && data.roll.totals.length <= 50 &&
                 data.roll.totals.every(Number.isSafeInteger)) {
        for (const guest of room.guests) {
          if (guest.participantId !== data.participantId) send(guest, { type: "roll", roll: data.roll });
        }
      } else if (data.type === "d20") {
        const effect = readD20Effect(data.effect);
        if (effect) for (const guest of room.guests) send(guest, { type: "d20", effect });
      }
      return;
    }

    const { type, requestId } = data;
    if (!["send", "roll", "clear"].includes(type) || typeof requestId !== "string" ||
        !/^[\da-f-]{36}$/i.test(requestId)) return;
    const draft = type === "send" ? readMobileDraft(data.draft) : undefined;
    const roll = type === "roll" ? readMobileRoll(data.roll, isGM) : undefined;
    const clear = type === "clear" && isGM;
    const now = Date.now();
    const recent = (limits.get(type) ?? []).filter((time) => now - time < 10000);
    if ((!draft && !roll && !clear) || inFlight.has(type) || recent.length >= 4 ||
        room.host.readyState !== WebSocket.OPEN) {
      send(socket, { type: "result", requestId, ok: false });
      return;
    }
    limits.set(type, [...recent, now]);
    const id = token();
    inFlight.set(type, id);
    const timeout = setTimeout(() => pending.get(id)?.finish(false), 10000);
    pending.set(id, {
      room,
      finish(ok, item) {
        clearTimeout(timeout);
        pending.delete(id);
        inFlight.delete(type);
        send(socket, { type: "result", requestId, ok, item: type === "send" && ok ? item : undefined });
      }
    });
    send(room.host, { type, id, participantId, nickname, draft, roll, isGM });
  });
});

setInterval(() => {
  for (const socket of sockets.clients) {
    if (!socket.alive) {
      socket.terminate();
    } else if (socket.readyState === WebSocket.OPEN) {
      socket.alive = false;
      socket.ping();
    }
  }
}, 25000).unref();

const port = Number(process.env.PORT ?? 8787);
server.listen(port, "0.0.0.0", () => {
  console.log(`Owlbear chat relay naslouchá na portu ${server.address().port}.`);
});
