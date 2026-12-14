import { LOCAL_ROLL_CHANNEL, ROLL_CHANNEL, readMobileDraft, readMobileRoll } from "./mobile-protocol.js";

const CONTROL_CHANNEL = "com.custom.screenchat.mobileControl";
const STATE_CHANNEL = "com.custom.screenchat.mobileState";

function mobileMessage({ id, sender, text, color, duration, deliveredAt, question, replyTo }) {
  return { id, sender, text, color, duration, deliveredAt, question, replyTo };
}

export async function initMobileHost(OBR, publishMessage, chatMessages, clearMessages) {
  const localConnectionId = await OBR.player.getConnectionId();
  let connection;
  let latestMetadata;
  let state = {};
  const forwardedRolls = new Set();
  const markRoll = (id) => {
    if (forwardedRolls.has(id)) return false;
    forwardedRolls.add(id);
    if (forwardedRolls.size > 200) forwardedRolls.delete(forwardedRolls.values().next().value);
    return true;
  };
  const relayRoll = ({ data }) => {
    if (!state.invite || connection?.readyState !== WebSocket.OPEN ||
        typeof data?.id !== "string" || !markRoll(data.id)) return;
    connection.send(JSON.stringify({ type: "roll", roll: data }));
  };
  OBR.broadcast.onMessage(ROLL_CHANNEL, relayRoll);
  OBR.broadcast.onMessage(LOCAL_ROLL_CHANNEL, ({ data, connectionId }) => {
    if (connectionId === localConnectionId) relayRoll({ data });
  });
  const report = (next = state) => {
    state = next;
    OBR.broadcast.sendMessage(STATE_CHANNEL, state, { destination: "LOCAL" }).catch(console.error);
  };
  const stop = (error) => {
    const socket = connection;
    connection = undefined;
    socket?.close();
    report(error ? { error } : {});
  };
  const sendMessages = (metadata) => {
    latestMetadata = metadata;
    if (!state.invite || connection?.readyState !== WebSocket.OPEN) return;
    const messages = chatMessages(metadata).map(mobileMessage);
    connection.send(JSON.stringify({ type: "messages", messages }));
  };
  OBR.room.onMetadataChange(sendMessages);
  OBR.player.onChange(({ role }) => {
    if (role !== "GM" && connection) stop();
  });

  OBR.broadcast.onMessage(CONTROL_CHANNEL, async ({ data, connectionId }) => {
    if (connectionId !== localConnectionId) return;
    if (data?.type === "status") return report();
    if (data?.type === "stop") return stop();
    if (data?.type !== "start" || connection) return;
    const role = await OBR.player.getRole();
    if (role !== "GM" || connection) return;

    let base;
    try {
      base = new URL(data.address);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
      if (base.protocol !== "https:" && !(local && base.protocol === "http:")) throw new Error();
      if (base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw new Error();
    } catch {
      return report({ error: "Zadej základní HTTPS adresu serveru." });
    }

    const address = new URL("/chat", base);
    address.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    let socket;
    try {
      socket = new WebSocket(address);
    } catch {
      return report({ error: "K serveru se nepodařilo připojit." });
    }
    connection = socket;
    report({ connecting: true });
    const timeOut = () => {
      if (connection === socket) stop("Server neodpověděl. Otevři jeho adresu v prohlížeči a zkus to znovu.");
    };
    // A cold Render Web Service can take about a minute to accept connections.
    let timeout = setTimeout(timeOut, 90000);
    socket.addEventListener("open", () => {
      if (connection !== socket) return;
      clearTimeout(timeout);
      timeout = setTimeout(timeOut, 8000);
      socket.send(JSON.stringify({ type: "host" }));
    });
    socket.addEventListener("close", () => {
      clearTimeout(timeout);
      if (connection === socket) stop("Spojení se serverem skončilo.");
    });
    socket.addEventListener("message", async ({ data: raw }) => {
      if (connection !== socket || typeof raw !== "string") return;
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      if (message?.type === "hosted" && /^[\w-]{24}$/.test(message.invite) && !state.invite) {
        const invite = new URL("/", base);
        invite.hash = message.invite;
        const gmInvite = new URL("/", base);
        const hasGMInvite = typeof message.gmInvite === "string" && /^[\w-]{24}$/.test(message.gmInvite);
        if (hasGMInvite) gmInvite.hash = message.gmInvite;
        try {
          const initial = latestMetadata ?? await OBR.room.getMetadata();
          if (connection !== socket) return;
          clearTimeout(timeout);
          report({ invite: invite.href, gmInvite: hasGMInvite ? gmInvite.href : undefined });
          sendMessages(latestMetadata ?? initial);
        } catch {
          if (connection === socket) stop("Zprávy z Owlbearu se nepodařilo načíst.");
        }
      } else if (["send", "roll", "clear"].includes(message?.type) && state.invite) {
        const { id, participantId, nickname } = message;
        const valid = [id, participantId].every((value) => typeof value === "string" && /^[\w-]{24}$/.test(value)) &&
          typeof nickname === "string" && nickname.trim().length > 0 && nickname.length <= 40;
        const isConnected = () => connection === socket && socket.readyState === WebSocket.OPEN;
        const sender = valid ? `${nickname.trim()} (mobil)` : "";
        const draft = valid && message.type === "send" ? readMobileDraft(message.draft) : undefined;
        const isGM = message.isGM === true;
        const roll = valid && message.type === "roll" ? readMobileRoll(message.roll, isGM) : undefined;
        let ok = false;
        let item;
        try {
          if (draft) {
            item = mobileMessage(await publishMessage({
              ...draft,
              sender,
              senderId: `mobile:${participantId}`,
            }, isConnected));
            ok = true;
          } else if (roll && markRoll(roll.id)) {
            const event = { ...roll, sender, sentAt: Date.now() };
            await OBR.broadcast.sendMessage(ROLL_CHANNEL, event, { destination: "ALL" });
            if (isConnected()) socket.send(JSON.stringify({ type: "roll", roll: event, participantId }));
            ok = true;
          } else if (valid && message.type === "clear" && isGM) {
            await clearMessages(isConnected);
            ok = true;
          }
        } catch (error) {
          console.error(error);
        }
        if (isConnected()) {
          socket.send(JSON.stringify({ type: "result", id, ok, item }));
        }
      }
    });
  });
}

export async function initMobileControls(OBR, readStorage) {
  const localConnectionId = await OBR.player.getConnectionId();
  const panel = document.getElementById("mobile-host");
  const address = document.getElementById("mobile-address");
  const start = document.getElementById("mobile-start");
  const stop = document.getElementById("mobile-stop");
  const invite = document.getElementById("mobile-invite");
  const copy = document.getElementById("mobile-copy");
  const gmInvite = document.getElementById("mobile-gm-invite");
  const gmCopy = document.getElementById("mobile-gm-copy");
  const status = document.getElementById("mobile-status");
  const storageKey = "com.custom.screenchat.mobileRelay";
  address.value = readStorage(storageKey, "");

  const send = (type, options = {}) => OBR.broadcast.sendMessage(
    CONTROL_CHANNEL, { type, ...options }, { destination: "LOCAL" }
  ).catch(() => { status.textContent = "Pozadí rozšíření se nepodařilo kontaktovat."; });
  const updateRole = (role) => {
    panel.hidden = role !== "GM";
    if (!panel.hidden) send("status");
  };
  OBR.player.getRole().then(updateRole).catch(console.error);
  OBR.player.onChange(({ role }) => updateRole(role));
  OBR.broadcast.onMessage(STATE_CHANNEL, ({ data, connectionId }) => {
    if (connectionId !== localConnectionId) return;
    const active = Boolean(data.connecting || data.invite);
    address.disabled = active;
    start.disabled = active;
    stop.hidden = !active;
    invite.value = data.invite ?? "";
    invite.hidden = !data.invite;
    copy.hidden = !data.invite;
    gmInvite.value = data.gmInvite ?? "";
    gmInvite.hidden = !data.gmInvite;
    gmCopy.hidden = !data.gmInvite;
    status.textContent = data.error ?? (data.connecting ? "Připojuji server…" : "");
  });
  document.getElementById("mobile-host-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = address.value.trim();
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
    send("start", { address: value });
  });
  stop.addEventListener("click", () => send("stop"));
  for (const [button, field] of [[copy, invite], [gmCopy, gmInvite]]) {
    button.addEventListener("click", async () => {
      field.select();
      try {
        await navigator.clipboard.writeText(field.value);
        status.textContent = "Pozvánka zkopírována.";
      } catch {
        status.textContent = "Označený odkaz zkopíruj ručně.";
      }
    });
  }
}
