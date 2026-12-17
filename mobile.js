import {
  D20_EFFECT_CHANNEL, HOST_UNAVAILABLE, INVITE_PATTERN, INVITE_REVOKED, ROLL_CHANNEL, TYPICO_CHANNEL
} from "./mobile-protocol.js?v=0.12.38";

const DEFAULT_PLAYER_COLOR = "#ffdb57";

export function mobileClient(metadataKey) {
  const invite = location.hash.slice(1);
  const form = document.getElementById("mobile-join");
  const nicknameInput = document.getElementById("mobile-nickname");
  const status = document.getElementById("mobile-connection");
  const panel = document.getElementById("popover-ui");
  const connectButton = form.querySelector("button");
  const endpoint = new URL("/chat", location.href);
  endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const updates = new Set();
  const playerChanges = new Set();
  const listeners = new Map();
  const requests = new Map();
  const windows = new Map();
  let socket;
  let nickname;
  let role = "PLAYER";
  let joined = false;
  let initialized = false;
  let metadata = { [metadataKey]: [] };
  let retryDelay = 1000;

  const setStatus = (text) => { status.textContent = text; };
  const receive = (channel, data) => {
    for (const listener of listeners.get(channel) ?? []) listener({ data });
  };
  const send = async (type, content) => {
    if (!joined || socket?.readyState !== WebSocket.OPEN) throw new Error("Mobilní chat je odpojený.");
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (error, item) => {
        clearTimeout(timeout);
        requests.delete(requestId);
        if (error) reject(error);
        else resolve(item);
      };
      const timeout = setTimeout(() => finish(new Error("Server nepotvrdil odeslání.")), 12000);
      requests.set(requestId, finish);
      try {
        socket.send(JSON.stringify({ type, requestId, ...content }));
      } catch (error) {
        finish(error);
      }
    });
  };

  function connect(waiting = false) {
    if (!waiting) setStatus("Připojuji…");
    connectButton.disabled = true;
    const connection = new WebSocket(endpoint);
    socket = connection;
    let timeout = setTimeout(() => connection.close(), 8000);
    connection.addEventListener("open", () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => connection.close(), 8000);
      connection.send(JSON.stringify({ type: "join", invite, nickname }));
    });
    connection.addEventListener("message", ({ data }) => {
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if ((event?.type === "joined" || event?.type === "messages") && Array.isArray(event.messages)) {
        metadata = { [metadataKey]: event.messages };
        for (const update of updates) update(metadata);
      }
      if (event?.type === "joined") {
        clearTimeout(timeout);
        role = event.role === "GM" ? "GM" : "PLAYER";
        joined = true;
        retryDelay = 1000;
        form.hidden = true;
        panel.hidden = false;
        setStatus(`Připojeno jako ${nickname}${role === "GM" ? " · GM" : ""}`);
        initialized = true;
        for (const callback of playerChanges) callback({ role, color: DEFAULT_PLAYER_COLOR, name: nickname });
      } else if (event?.type === "result") {
        requests.get(event.requestId)?.(event.ok ? undefined : new Error("Odeslání se nepotvrdilo."), event.item);
      } else if (event?.type === "roll" && joined) {
        receive(ROLL_CHANNEL, event.roll);
      } else if (event?.type === "d20" && joined) {
        receive(D20_EFFECT_CHANNEL, event.effect);
      } else if (event?.type === "typico" && joined) {
        receive(TYPICO_CHANNEL, null);
      }
    });
    connection.addEventListener("close", ({ code }) => {
      clearTimeout(timeout);
      joined = false;
      connectButton.disabled = false;
      for (const finish of requests.values()) finish(new Error("Spojení bylo přerušeno."));
      if (code === INVITE_REVOKED) {
        form.hidden = true;
        setStatus("Pozvánka už neplatí. Požádej GM o nový odkaz.");
      } else if (code !== 1008 && (initialized || waiting || code === HOST_UNAVAILABLE)) {
        form.hidden = true;
        const hostUnavailable = code === HOST_UNAVAILABLE;
        setStatus(hostUnavailable ? "Čekám, až se GM připojí v Owlbearu…" : "Spojení vypadlo. Připojuji znovu…");
        setTimeout(() => connect(hostUnavailable), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 15000);
      } else {
        form.hidden = false;
        setStatus("Připojení se nepodařilo. Zkus to znovu.");
      }
    });
  }

  form.hidden = !INVITE_PATTERN.test(invite);
  setStatus(form.hidden ? "Otevři pozvánku od GM." : "Připoj se pod jménem, které uvidí ostatní.");
  try { nicknameInput.value = localStorage.getItem("screenchat.mobileNickname") ?? ""; } catch {}
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    nickname = nicknameInput.value.trim();
    if (!nickname || connectButton.disabled || form.hidden) return;
    try { localStorage.setItem("screenchat.mobileNickname", nickname); } catch {}
    connect();
  });

  function openWindow({ id, url, height }) {
    const address = new URL(url);
    if (address.origin !== location.origin) throw new Error("Neplatná adresa dialogu.");
    const toast = address.searchParams.get("mode") === "dice-toast";
    const effect = address.pathname === "/critical-hit.html";
    address.hash = "";
    address.searchParams.set("mobile", "1");
    const container = document.createElement(toast || effect ? "div" : "dialog");
    const frame = document.createElement("iframe");
    frame.title = effect ? "Efekt hodu d20" : toast ? "Výsledek hodu" : "Screen Chat";
    frame.src = address.href;
    container.dataset.mode = address.searchParams.get("mode") ?? "";
    if (toast) container.dataset.position = address.searchParams.get("position") || "bottom-right";
    container.className = effect ? "mobile-d20-effect" : toast ? "mobile-toast" : "mobile-dialog";
    if (!effect) container.style.setProperty("--frame-height", `${height}px`);
    container.append(frame);
    windows.get(id)?.remove();
    windows.set(id, container);
    container.addEventListener("close", () => {
      if (windows.get(id) === container) windows.delete(id);
      container.remove();
    });
    if (toast || effect) {
      if (typeof container.showPopover === "function") {
        container.popover = "manual";
        document.body.append(container);
        container.showPopover();
      } else {
        const dialog = [...document.querySelectorAll(".mobile-dialog[open]")].at(-1);
        (dialog ?? document.body).append(container);
      }
    } else {
      document.body.append(container);
      container.showModal();
    }
  }

  const client = {
    publishMessage: (draft) => send("send", { draft }),
    onReady(callback) {
      callback();
    },
    player: {
      id: "mobile",
      getName: async () => nickname,
      getRole: async () => role,
      getColor: async () => DEFAULT_PLAYER_COLOR,
      onChange(callback) { playerChanges.add(callback); }
    },
    room: {
      id: invite,
      getMetadata: async () => metadata,
      onMetadataChange(callback) { updates.add(callback); },
      async setMetadata(changes) {
        if (role !== "GM" || !Array.isArray(changes?.[metadataKey]) || changes[metadataKey].length) {
          throw new Error("Tato změna vyžaduje oprávnění GM.");
        }
        await send("clear", {});
      }
    },
    broadcast: {
      onMessage(channel, callback) {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel).add(callback);
      },
      async sendMessage(channel, data, { destination } = {}) {
        if (destination === "REMOTE" && channel === ROLL_CHANNEL) await send("roll", { roll: data });
        else if (destination === "REMOTE" && channel === TYPICO_CHANNEL) await send("typico", {});
        else if (destination === "LOCAL") receive(channel, data);
      }
    },
    viewport: {
      getWidth: async () => window.innerWidth,
      getHeight: async () => window.innerHeight
    },
    popover: {
      open: async (options) => openWindow(options),
      async close(id) {
        windows.get(id)?.remove();
        windows.delete(id);
      },
      getHeight: async (id) => windows.get(id)?.clientHeight,
      getWidth: async (id) => windows.get(id)?.clientWidth,
      async setHeight(id, height) { windows.get(id)?.style.setProperty("--frame-height", `${height}px`); }
    },
    notification: {
      async show(text) {
        const notice = document.createElement("div");
        notice.className = "mobile-toast mobile-roll-notice";
        notice.setAttribute("role", "status");
        notice.textContent = text;
        document.body.append(notice);
        return notice;
      },
      async close(notice) {
        notice.remove();
      }
    }
  };
  window.screenChatMobile = client;
  return client;
}
