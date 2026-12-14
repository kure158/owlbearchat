import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";

const pages = new Map([
  ["/", ["mobile.html", "text/html; charset=utf-8"]],
  ["/mobile.js", ["mobile.js", "text/javascript; charset=utf-8"]]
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
  const asset = pages.get(path);
  if (!asset) {
    response.writeHead(404).end();
    return;
  }
  const [file, type] = asset;
  try {
    const body = await readFile(new URL(file, import.meta.url));
    response.writeHead(200, {
      "Content-Type": type,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff"
    }).end(request.method === "HEAD" ? undefined : body);
  } catch {
    response.writeHead(500).end();
  }
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 24 * 1024 });
const rooms = new Map();
const pending = new Map();
const token = () => randomBytes(18).toString("base64url");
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
  let lastSent = 0;
  let inFlight;
  socket.alive = true;
  const handshake = setTimeout(() => socket.close(1008), 5000);
  socket.on("pong", () => { socket.alive = true; });
  socket.on("error", () => socket.terminate());
  socket.on("close", () => {
    clearTimeout(handshake);
    if (inFlight) pending.get(inFlight)?.finish(false);
    if (!room) return;
    if (room.host === socket) {
      rooms.delete(room.invite);
      for (const guest of room.guests) guest.close(4001);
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
      if (data.type === "host" && rooms.size < 30) {
        const invite = token();
        room = { invite, host: socket, guests: new Set(), messages: [] };
        rooms.set(invite, room);
        send(socket, { type: "hosted", invite });
        return;
      }
      if (data.type !== "join" || typeof data.invite !== "string" ||
          typeof data.nickname !== "string") return socket.close(1008);
      const target = rooms.get(data.invite);
      nickname = data.nickname.trim();
      if (!target || target.host.readyState !== WebSocket.OPEN) return socket.close(4001);
      if (!nickname || nickname.length > 40 || target.guests.size >= 25) return socket.close(1008);
      participantId = token();
      room = target;
      room.guests.add(socket);
      send(socket, { type: "joined", messages: room.messages });
      return;
    }

    if (room.host === socket) {
      if (data.type === "messages" && Array.isArray(data.messages)) {
        room.messages = data.messages;
        for (const guest of room.guests) send(guest, { type: "messages", messages: room.messages });
      } else if (data.type === "result") {
        const request = pending.get(data.id);
        if (request?.room === room) request.finish(data.ok === true);
      }
      return;
    }

    if (data.type !== "send" || typeof data.text !== "string") return;
    const message = data.text.trim();
    if (!message || message.length > 500 || inFlight || Date.now() - lastSent < 2500 ||
        room.host.readyState !== WebSocket.OPEN) {
      send(socket, { type: "result", ok: false });
      return;
    }
    lastSent = Date.now();
    const id = token();
    inFlight = id;
    const timeout = setTimeout(() => pending.get(id)?.finish(false), 10000);
    pending.set(id, {
      room,
      finish(ok) {
        clearTimeout(timeout);
        pending.delete(id);
        inFlight = undefined;
        send(socket, { type: "result", ok });
      }
    });
    send(room.host, { type: "send", id, participantId, nickname, text: message });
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
