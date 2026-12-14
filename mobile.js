const invite = location.hash.slice(1);
const joinForm = document.getElementById("join");
const nicknameInput = document.getElementById("nickname");
const status = document.getElementById("status");
const history = document.getElementById("history");
const compose = document.getElementById("compose");
const input = document.getElementById("message");
const send = document.getElementById("send");
const seen = new Set();
const timeFormat = new Intl.DateTimeFormat("cs", { hour: "2-digit", minute: "2-digit" });
const endpoint = new URL("/chat", location.href);
endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
let socket;
let draft;
let nickname;
let joined = false;
let retryDelay = 1000;

function showMessages(messages) {
  const atBottom = history.scrollHeight - history.scrollTop - history.clientHeight < 60;
  for (const message of messages) {
    if (!message || typeof message.id !== "string" || seen.has(message.id) ||
        typeof message.text !== "string" || !Number.isFinite(message.deliveredAt) ||
        Math.abs(message.deliveredAt) > 8640000000000000) continue;
    seen.add(message.id);
    const row = document.createElement("article");
    const header = document.createElement("header");
    const sender = document.createElement("strong");
    const time = document.createElement("time");
    const body = document.createElement("p");
    sender.textContent = message.sender;
    time.dateTime = new Date(message.deliveredAt).toISOString();
    time.textContent = timeFormat.format(message.deliveredAt) + (message.question ? " · Otázka" : "");
    body.textContent = message.text;
    header.append(sender, time);
    row.append(header);
    if (message.replyTo) {
      const reply = document.createElement("div");
      reply.className = "reply";
      reply.textContent = `↳ ${message.replyTo.sender}: ${message.replyTo.excerpt}`;
      row.append(reply);
    }
    row.append(body);
    history.append(row);
  }
  if (atBottom) history.scrollTop = history.scrollHeight;
}

function connect() {
  const connection = new WebSocket(endpoint);
  socket = connection;
  const timeout = setTimeout(() => connection.close(), 8000);
  status.textContent = "Připojuji…";
  connection.addEventListener("open", () => {
    connection.send(JSON.stringify({ type: "join", invite, nickname }));
  });
  connection.addEventListener("message", ({ data }) => {
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message?.type === "joined") {
      clearTimeout(timeout);
      joined = true;
      retryDelay = 1000;
      history.hidden = compose.hidden = false;
      send.disabled = false;
      status.textContent = `Připojeno jako ${nickname}`;
    }
    if ((message?.type === "joined" || message?.type === "messages") && Array.isArray(message.messages)) {
      showMessages(message.messages);
    }
    if (message?.type === "result" && draft !== undefined) {
      if (message.ok && input.value === draft) input.value = "";
      status.textContent = message.ok ? `Připojeno jako ${nickname}` : "Odeslání se nepotvrdilo. Text zůstal rozepsaný.";
      draft = undefined;
      send.disabled = false;
    }
  });
  connection.addEventListener("close", ({ code }) => {
    clearTimeout(timeout);
    draft = undefined;
    send.disabled = true;
    if (code === 4001) {
      status.textContent = "Pozvánka už neplatí. Požádej GM o nový odkaz.";
    } else if (joined && code !== 1008) {
      status.textContent = "Spojení vypadlo. Zkouším se připojit znovu…";
      setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 15000);
    } else {
      status.textContent = "Připojení se nepodařilo. Zkus to znovu.";
      joinForm.hidden = false;
    }
  });
}

joinForm.hidden = !/^[\w-]{24}$/.test(invite);
if (!joinForm.hidden) status.textContent = "Připoj se pod jménem, které uvidí ostatní.";
joinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  nickname = nicknameInput.value.trim();
  if (!nickname) return;
  joinForm.hidden = true;
  connect();
});
compose.addEventListener("submit", (event) => {
  event.preventDefault();
  if (socket?.readyState !== WebSocket.OPEN || send.disabled || !input.value.trim()) return;
  draft = input.value;
  send.disabled = true;
  socket.send(JSON.stringify({ type: "send", text: draft }));
});
