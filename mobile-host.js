import {
  D20_EFFECT_CHANNEL, HOST_KEY_PATTERN, HOST_REPLACED, INVITE_PATTERN, INVITE_REVOKED,
  LOCAL_ROLL_CHANNEL, LOCAL_TYPICO_CHANNEL, ROLL_CHANNEL, TYPICO_CHANNEL,
  readD20Effect, readMobileDraft, readMobileRoll
} from "./mobile-protocol.js?v=0.12.38";
import { announceD20Effect } from "./critical-hit.js?v=0.12.38";

const CONTROL_CHANNEL = "com.custom.screenchat.mobileControl";
const STATE_CHANNEL = "com.custom.screenchat.mobileState";

function mobileMessage({ id, sender, text, color, duration, deliveredAt, question, replyTo }) {
  return { id, sender, text, color, duration, deliveredAt, question, replyTo };
}

export function relayOrigin(value) {
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return;
    return url.origin;
  } catch {
    return undefined;
  }
}

export async function initMobileHost(OBR, publishMessage, chatMessages, clearMessages) {
  const localConnectionId = await OBR.player.getConnectionId();
  const profileKey = `com.custom.screenchat.mobileSession.${JSON.stringify([OBR.room.id, OBR.player.id])}`;
  const loadProfile = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(profileKey));
      if (typeof saved?.hostKey === "string" && HOST_KEY_PATTERN.test(saved.hostKey) && relayOrigin(saved.origin)) {
        return saved;
      }
    } catch (error) {
      console.error(error);
    }
  };
  let profile = loadProfile();
  let role = await OBR.player.getRole();
  let connection;
  let latestMetadata;
  let state = {};
  let retryTimer;
  let retryDelay = 1000;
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
  OBR.broadcast.onMessage(D20_EFFECT_CHANNEL, ({ data }) => {
    const effect = readD20Effect(data);
    if (effect && state.invite && connection?.readyState === WebSocket.OPEN) {
      connection.send(JSON.stringify({ type: "d20", effect }));
    }
  });
  const relayTypico = ({ data }) => {
    if (state.invite && connection?.readyState === WebSocket.OPEN) {
      connection.send(JSON.stringify({ type: "typico", participantId: data?.mobileParticipantId }));
    }
  };
  OBR.broadcast.onMessage(TYPICO_CHANNEL, relayTypico);
  OBR.broadcast.onMessage(LOCAL_TYPICO_CHANNEL, (event) => {
    if (event.connectionId === localConnectionId) relayTypico(event);
  });
  const report = (next = state) => {
    state = next;
    OBR.broadcast.sendMessage(STATE_CHANNEL, state, { destination: "LOCAL" }).catch(console.error);
  };
  const disconnect = (revoke = false) => {
    clearTimeout(retryTimer);
    const socket = connection;
    connection = undefined;
    if (revoke && socket?.readyState === WebSocket.OPEN && state.invite) {
      socket.send(JSON.stringify({ type: "revoke" }));
    }
    socket?.close();
  };
  const retry = (error) => {
    disconnect();
    if (!profile || role !== "GM") return;
    report({ configured: true, origin: profile.origin, connecting: true, error });
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30000);
  };
  const sendMessages = (metadata) => {
    latestMetadata = metadata;
    if (!state.invite || connection?.readyState !== WebSocket.OPEN) return;
    const messages = chatMessages(metadata).map(mobileMessage);
    connection.send(JSON.stringify({ type: "messages", messages }));
  };
  OBR.room.onMetadataChange(sendMessages);
  OBR.player.onChange((player) => {
    if (role === player.role) return;
    role = player.role;
    if (role === "GM") {
      connect();
    } else {
      disconnect();
      report({});
    }
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== profileKey && event.key !== null) return;
    const saved = loadProfile();
    if (profile?.hostKey === saved?.hostKey) return;
    disconnect(!saved);
    profile = saved;
    report(saved && role === "GM" ? { configured: true, origin: saved.origin } : {});
  });

  OBR.broadcast.onMessage(CONTROL_CHANNEL, ({ data, connectionId }) => {
    if (connectionId !== localConnectionId) return;
    if (role !== "GM") return;
    if (data?.type === "status") return report();
    if (data?.type === "stop") {
      try {
        localStorage.removeItem(profileKey);
      } catch {
        return report({ ...state, error: "Pozvánky se nepodařilo odebrat z prohlížeče." });
      }
      disconnect(true);
      profile = undefined;
      return report({});
    }
    if (data?.type !== "start" || connection) return;
    profile = loadProfile();
    if (!profile) {
      const origin = relayOrigin(data.address);
      if (!origin) return report({ error: "Zadej základní HTTPS adresu serveru." });
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const hostKey = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const next = { origin, hostKey };
      try {
        localStorage.setItem(profileKey, JSON.stringify(next));
      } catch {
        return report({ error: "Prohlížeč nedovolil uložit trvalé pozvánky." });
      }
      profile = next;
    }
    retryDelay = 1000;
    connect();
  });

  function connect() {
    clearTimeout(retryTimer);
    if (!profile || role !== "GM" || connection) return;
    const { origin, hostKey } = profile;
    const base = new URL(origin);
    const address = new URL("/chat", base);
    address.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    let socket;
    try {
      socket = new WebSocket(address);
    } catch {
      return retry("K serveru se nepodařilo připojit. Zkouším znovu…");
    }
    connection = socket;
    report({ configured: true, origin, connecting: true });
    const timeOut = () => {
      if (connection === socket) retry("Server neodpověděl. Zkouším znovu…");
    };
    let timeout = setTimeout(timeOut, 8000);
    socket.addEventListener("open", () => {
      if (connection !== socket) return;
      clearTimeout(timeout);
      timeout = setTimeout(timeOut, 8000);
      socket.send(JSON.stringify({ type: "host", hostKey }));
    });
    socket.addEventListener("close", ({ code }) => {
      clearTimeout(timeout);
      if (connection !== socket) return;
      if (code === HOST_REPLACED || code === INVITE_REVOKED) {
        disconnect();
        const error = code === HOST_REPLACED ? "Připojení převzalo jiné okno Owlbearu."
          : "Server tuto pozvánku zrušil. Odeber ji a vytvoř novou.";
        report({ configured: true, origin, error });
      } else {
        retry("Spojení se serverem vypadlo. Připojuji znovu…");
      }
    });
    socket.addEventListener("message", async ({ data: raw }) => {
      if (connection !== socket || typeof raw !== "string") return;
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      if (message?.type === "hosted" && !state.invite) {
        const valid = [message.invite, message.gmInvite].every((value) =>
          typeof value === "string" && value.startsWith("v1_") && INVITE_PATTERN.test(value));
        if (!valid) {
          disconnect();
          return report({ configured: true, origin, error: "Nejdřív aktualizuj server pro trvalé pozvánky." });
        }
        const invite = new URL("/", base);
        invite.hash = message.invite;
        const gmInvite = new URL("/", base);
        gmInvite.hash = message.gmInvite;
        try {
          const initial = latestMetadata ?? await OBR.room.getMetadata();
          if (connection !== socket) return;
          clearTimeout(timeout);
          retryDelay = 1000;
          report({ configured: true, origin, invite: invite.href, gmInvite: gmInvite.href });
          sendMessages(latestMetadata ?? initial);
        } catch {
          if (connection === socket) retry("Zprávy z Owlbearu se nepodařilo načíst. Zkouším znovu…");
        }
      } else if (["send", "roll", "clear", "typico"].includes(message?.type) && state.invite) {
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
            for (const face of roll.d20Faces) announceD20Effect(OBR, face).catch(console.error);
            ok = true;
          } else if (valid && message.type === "clear" && isGM) {
            await clearMessages(isConnected);
            ok = true;
          } else if (valid && message.type === "typico") {
            await OBR.broadcast.sendMessage(TYPICO_CHANNEL, { mobileParticipantId: participantId }, { destination: "ALL" });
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
  }

  connect();
}

export async function initMobileControls(OBR, readStorage, draftAddress) {
  const localConnectionId = await OBR.player.getConnectionId();
  const panel = document.getElementById("mobile-host");
  const address = document.getElementById("mobile-address");
  const start = document.getElementById("mobile-start");
  const stop = document.getElementById("mobile-stop");
  const invite = document.getElementById("mobile-invite");
  const copy = document.getElementById("mobile-copy");
  const gmInvite = document.getElementById("mobile-gm-invite");
  const gmCopy = document.getElementById("mobile-gm-copy");
  const inviteRow = document.getElementById("mobile-invite-row");
  const gmInviteRow = document.getElementById("mobile-gm-invite-row");
  const status = document.getElementById("mobile-status");
  const storageKey = "com.custom.screenchat.mobileRelay";
  const savedAddress = readStorage(storageKey, address.defaultValue);
  address.value = relayOrigin(draftAddress) ? draftAddress : savedAddress || address.defaultValue;

  const send = (type, options = {}) => OBR.broadcast.sendMessage(
    CONTROL_CHANNEL, { type, ...options }, { destination: "LOCAL" }
  ).catch(() => { status.textContent = "Pozadí rozšíření se nepodařilo kontaktovat."; });
  const updateRole = (role) => {
    panel.hidden = role !== "GM";
    if (!panel.hidden) send("status");
  };
  OBR.broadcast.onMessage(STATE_CHANNEL, ({ data, connectionId }) => {
    if (connectionId !== localConnectionId) return;
    const active = Boolean(data.connecting || data.invite);
    if (data.origin) address.value = data.origin;
    address.disabled = Boolean(data.configured);
    start.disabled = active;
    start.textContent = data.configured ? "Připojit znovu" : "Vytvořit pozvánky";
    stop.hidden = !data.configured;
    invite.value = data.invite ?? "";
    inviteRow.hidden = !data.invite;
    gmInvite.value = data.gmInvite ?? "";
    gmInviteRow.hidden = !data.gmInvite;
    status.textContent = data.error ?? (data.connecting ? "Připojuji server…" : "");
  });
  OBR.player.getRole().then(updateRole).catch(console.error);
  OBR.player.onChange(({ role }) => updateRole(role));
  document.getElementById("mobile-host-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = address.value.trim();
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
    send("start", { address: value });
  });
  stop.addEventListener("click", () => send("stop"));
  for (const [button, field] of [[copy, invite], [gmCopy, gmInvite]]) {
    button.addEventListener("click", async () => {
      field.focus();
      field.select();
      let copied = false;
      try {
        await navigator.clipboard.writeText(field.value);
        copied = true;
      } catch {
        try { copied = document.execCommand("copy"); } catch {}
      }
      status.textContent = copied ? "Pozvánka zkopírována." : "Označený odkaz zkopíruj ručně.";
    });
  }
}
