import { createId } from "./browser-compat.js";

export const CHAT_CHANNEL = "com.custom.screenchat.message";

function isMessage(item) {
  return typeof item?.id === "string" && typeof item.text === "string" &&
    typeof item.sender === "string" && Number.isFinite(item.deliveredAt) &&
    Number.isFinite(item.duration) && item.duration >= 0 && item.kind !== "roll";
}

function active(item, now) {
  return item.duration === 0 || item.deliveredAt + item.duration > now;
}

// Room metadata preserves messages for readers opening the room later; the
// broadcast feed also delivers a live message if a metadata update is delayed.
export function createChatFeed(OBR, metadataKey, { serveSnapshots = false, useBroadcast = true } = {}) {
  let roomMessages = new Map();
  const liveMessages = new Map();
  const removed = new Set();
  const listeners = new Set();
  const requestId = createId();

  const messages = () => {
    const now = Date.now();
    const merged = new Map(roomMessages);
    for (const [id, item] of liveMessages) {
      if (!roomMessages.has(id) && item.duration > 0 && item.deliveredAt + item.duration + 120000 < now) {
        liveMessages.delete(id);
      }
      merged.set(id, item);
    }
    return [...merged.values()].filter((item) => !removed.has(item.id) && active(item, now))
      .sort((a, b) => a.deliveredAt - b.deliveredAt);
  };
  let notified;
  const notify = () => {
    const current = messages();
    // Every message arrives twice, and any extension can change room metadata.
    const state = JSON.stringify(current.map(({ id, deliveredAt }) => [id, deliveredAt]));
    if (state === notified) return;
    notified = state;
    for (const listener of listeners) {
      try { listener(current); } catch (error) { console.error(error); }
    }
  };
  const remove = (ids) => {
    for (const id of ids) {
      removed.add(id);
      liveMessages.delete(id);
    }
    notify();
  };
  const clear = () => remove(new Set([...roomMessages.keys(), ...liveMessages.keys()]));
  const receive = (item, snapshot = false) => {
    if (!isMessage(item) || removed.has(item.id) || liveMessages.has(item.id)) return;
    // A live message starts its timer when received, independently of the
    // sender's device clock. A local snapshot already uses this device's time.
    liveMessages.set(item.id, snapshot ? item : { ...item, deliveredAt: Date.now() });
  };
  const updateMetadata = (metadata) => {
    const next = new Map((Array.isArray(metadata?.[metadataKey]) ? metadata[metadataKey] : [])
      .filter(isMessage).map((item) => [item.id, item]));
    const now = Date.now();
    for (const [id, item] of roomMessages) {
      if (!next.has(id)) {
        const live = liveMessages.get(id);
        // A different device may prune metadata early because its clock is
        // ahead of the sender. Keep the locally timed copy until it expires.
        if (live && active(live, now) && !active(item, now)) continue;
        if (live || active(item, now)) removed.add(id);
        liveMessages.delete(id);
      }
    }
    roomMessages = next;
    if (removed.size > 2000) {
      for (const id of removed) {
        if (!roomMessages.has(id)) removed.delete(id);
        if (removed.size <= 1000) break;
      }
    }
    notify();
  };
  const broadcast = (data, destination = "ALL") =>
    OBR.broadcast.sendMessage(CHAT_CHANNEL, data, { destination });

  if (useBroadcast) {
    OBR.broadcast.onMessage(CHAT_CHANNEL, ({ data }) => {
      if (data?.type === "message") {
        receive(data.item);
        notify();
      } else if (data?.type === "remove" && Array.isArray(data.ids)) {
        remove(data.ids.filter((id) => typeof id === "string"));
      } else if (data?.type === "clear") {
        clear();
      } else if (data?.type === "request" && serveSnapshots && typeof data.requestId === "string") {
        broadcast({ type: "snapshot", requestId: data.requestId, items: messages() }, "LOCAL").catch(console.error);
      } else if (data?.type === "snapshot" && data.requestId === requestId && Array.isArray(data.items)) {
        for (const item of data.items) receive(item, true);
        notify();
      }
    });
  }
  let receivedUpdate = false;
  OBR.room.onMetadataChange((metadata) => {
    receivedUpdate = true;
    updateMetadata(metadata);
  });
  OBR.room.getMetadata().then((metadata) => {
    if (!receivedUpdate) updateMetadata(metadata);
  }).catch(console.error);
  if (useBroadcast && !serveSnapshots) {
    broadcast({ type: "request", requestId }, "LOCAL").catch(console.error);
  }
  return {
    messages, remove, clear,
    subscribe(listener) {
      listeners.add(listener);
      listener(messages());
      return () => listeners.delete(listener);
    }
  };
}
