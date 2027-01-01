import { createId, withBrowserLock } from "./browser-compat.js";
import { CHAT_CHANNEL } from "./chat-feed.js";
import { META_KEY, mobile, OBR, readStorage } from "./context.js";

// Makes the container show exactly these items, in order, and leaves nodes
// that stay untouched: their animations, scroll and focus keep going.
export function syncChildren(container, nodes, items, build, update) {
  let changed = false;
  const ids = new Set(items.map(({ id }) => id));
  for (const [id, node] of nodes) {
    if (ids.has(id)) continue;
    node.remove();
    nodes.delete(id);
    changed = true;
  }
  let next = container.firstElementChild;
  for (const item of items) {
    let node = nodes.get(item.id);
    if (node) {
      update?.(node, item);
    } else {
      node = build(item);
      nodes.set(item.id, node);
    }
    if (node === next) {
      next = next.nextElementSibling;
    } else {
      container.insertBefore(node, next);
      changed = true;
    }
  }
  return changed;
}

export function activeMessages(metadata) {
  const list = metadata?.[META_KEY];
  if (!Array.isArray(list)) return [];

  const now = Date.now();
  return list.filter((message) => message &&
    (message.duration === 0 || message.deliveredAt + message.duration > now));
}

function updateRoomMessages(update) {
  return withBrowserLock(`${META_KEY}.${OBR.room.id}`, update);
}

export async function sendRoomChange(data, update, isConnected = () => true) {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => updateRoomMessages(update)),
    Promise.resolve().then(() => {
      if (!isConnected()) throw new Error("Chat connection closed");
      return OBR.broadcast.sendMessage(CHAT_CHANNEL, data, { destination: "ALL" });
    })
  ]);
  if (results.every(({ status }) => status === "rejected")) throw results[0].reason;
  for (const result of results) {
    if (result.status === "rejected") console.warn("Přenos zprávy", result.reason);
  }
}

export async function publishMessage(message, isConnected = () => true) {
  if (!isConnected()) throw new Error("Chat connection closed");
  const item = { ...message, id: createId(), deliveredAt: Date.now() };
  await sendRoomChange({ type: "message", item }, async () => {
    const metadata = await OBR.room.getMetadata();
    if (!isConnected()) throw new Error("Chat connection closed");
    await OBR.room.setMetadata({ [META_KEY]: [...activeMessages(metadata), item] });
  }, isConnected);
  return item;
}

export async function clearRoomMessages(isConnected = () => true) {
  if (!isConnected()) throw new Error("Chat connection closed");
  await sendRoomChange({ type: "clear" }, async () => {
    if (!isConnected()) throw new Error("Chat connection closed");
    await OBR.room.setMetadata({ [META_KEY]: [] });
  }, isConnected);
}

export function chatMessages(metadata) {
  return activeMessages(metadata).filter((item) => item.kind !== "roll");
}

export function createReplyPreview(reply) {
  const preview = document.createElement("span");
  preview.className = "reply-preview";
  preview.textContent = `↳ ${reply.sender}: ${reply.excerpt}`;
  return preview;
}

export function moderationKey() {
  return `com.custom.screenchat.moderation.${JSON.stringify([OBR.room.id, OBR.player.id])}`;
}

export function canModerate(role) {
  return role === "GM" || (!mobile && readStorage(moderationKey(), 0) > Date.now());
}

export function watchTemporaryModeration(onChange) {
  const key = moderationKey();
  let expiryTimer;
  const refresh = () => {
    clearTimeout(expiryTimer);
    onChange();
    const remaining = readStorage(key, 0) - Date.now();
    if (remaining > 0) expiryTimer = setTimeout(refresh, remaining);
  };
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) refresh();
  });
  refresh();
  return refresh;
}

// Messages seen in this browser tab. Every open chat, dice and bestiary window
// records them, so the history stays complete while the chat itself is closed.
export function createSessionHistory(onChange = () => {}) {
  const key = `screenchat.sessionHistory.${JSON.stringify([OBR.room.id, OBR.player.id])}`;
  const read = () => {
    const saved = readStorage(key, [], "sessionStorage");
    return Array.isArray(saved) ? saved.filter((item) =>
      typeof item?.id === "string" && typeof item.text === "string") : [];
  };
  const items = mobile ? [] : read();
  const seenIds = new Set(items.map(({ id }) => id));
  const save = () => {
    if (mobile) return;
    try { sessionStorage.setItem(key, JSON.stringify(items)); } catch (error) { console.error(error); }
  };
  if (!mobile) {
    window.addEventListener("storage", (event) => {
      if (event.key !== key) return;
      try { if (event.storageArea !== window.sessionStorage) return; } catch { return; }
      items.length = 0;
      for (const item of read()) {
        items.push(item);
        seenIds.add(item.id);
      }
      onChange();
    });
  }
  return {
    items,
    remember(messages) {
      const added = messages.filter((item) => !seenIds.has(item.id));
      if (!added.length) return;
      for (const item of added) seenIds.add(item.id);
      items.push(...added);
      save();
      onChange();
    },
    clear() {
      items.length = 0;
      save();
      onChange();
    }
  };
}
