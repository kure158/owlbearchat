import { createChatFeed } from "./chat-feed.js";
import { META_KEY, normalizeLayout, OBR, OVERLAY_ID, urlParams } from "./context.js";
import {
  activeMessages, canModerate, createReplyPreview, sendRoomChange, syncChildren, watchTemporaryModeration
} from "./messages.js";

// Reads room messages and shows them over the map.
export async function start() {
  const anchor = document.getElementById("chat-anchor");
  const playerId = OBR.player.id;
  let role = await OBR.player.getRole();
  const pinnedSection = document.getElementById("pinned-section");
  const pinnedList = document.getElementById("pinned-list");
  const timedList = document.getElementById("timed-list");

  const layout = normalizeLayout(Object.fromEntries(urlParams));
  anchor.classList.remove("size-small", "size-medium", "size-large");
  anchor.classList.add(`size-${layout.size || "medium"}`);
  anchor.classList.toggle("align-bottom", layout.align === "flex-end");

  let expiryTimer;
  let requestedHeight;
  let resize = Promise.resolve();
  const maxHeight = Number(urlParams.get("maxHeight")) || layout.height;
  const resizeFeed = () => {
    const shown = [pinnedSection, timedList].filter((section) => section.offsetHeight > 0);
    const height = Math.min(maxHeight, Math.max(28,
      20 + shown.reduce((sum, section) => sum + section.offsetHeight, 0) + Math.max(0, shown.length - 1) * 6));
    if (height === requestedHeight) return;
    requestedHeight = height;
    resize = resize.then(async () => {
      await OBR.popover.setHeight(OVERLAY_ID, height);
      if (layout.align === "flex-end") anchor.scrollTop = anchor.scrollHeight;
    }).catch(console.error);
  };

  const canRemove = (item, playerRole) =>
    item.kind !== "roll" && (canModerate(playerRole) || Boolean(playerId && item.senderId === playerId));

  const removeMessageFromRoom = async (id) => {
    const playerRole = await OBR.player.getRole();
    const item = feed.messages().find((message) => message.id === id);
    if (!item || !canRemove(item, playerRole)) return;
    await sendRoomChange({ type: "remove", ids: [id] }, async () => {
      const meta = await OBR.room.getMetadata();
      await OBR.room.setMetadata({ [META_KEY]: activeMessages(meta).filter((message) => message.id !== id) });
    });
    feed.remove([id]);
  };

  const pinnedBubbles = new Map();
  const timedBubbles = new Map();
  const renderMessages = (list) => {
    const pinned = list
      .filter((m) => Number(m.duration) === 0)
      .sort((a, b) => a.deliveredAt - b.deliveredAt);

    const timed = list
      .filter((m) => Number(m.duration) > 0)
      .sort((a, b) => a.deliveredAt - b.deliveredAt);

    pinnedSection.classList.toggle("has-items", pinned.length > 0);
    const pinnedChanged = syncChildren(pinnedList, pinnedBubbles, pinned, buildBubble, updateBubble);
    const timedChanged = syncChildren(timedList, timedBubbles, timed, buildBubble, updateBubble);

    resizeFeed();
    if (layout.align === "flex-end" && (pinnedChanged || timedChanged)) {
      anchor.scrollTop = anchor.scrollHeight;
    }
  };

  const buildBubble = (item) => {
    const isPinned = Number(item.duration) === 0;
    const el = document.createElement("div");
    el.className = `bubble ${isPinned ? "pinned" : ""}`;
    el.classList.toggle("question", item.question === true);
    el.style.setProperty("--bubble-color", item.color || "var(--accent)");

    const header = document.createElement("div");
    header.className = "bubble-header";

    const senderSpan = document.createElement("span");
    senderSpan.className = "bubble-sender";
    senderSpan.textContent = item.sender;

    const rightDiv = document.createElement("div");
    rightDiv.className = "bubble-right";

    const timeSpan = document.createElement("span");
    timeSpan.className = "bubble-time";

    const closeBtn = document.createElement("button");
    closeBtn.className = "bubble-close";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", "Skrýt zprávu z mapy");
    closeBtn.addEventListener("click", () => {
      removeMessageFromRoom(item.id).catch(console.error);
    });
    rightDiv.append(timeSpan, closeBtn);
    header.appendChild(senderSpan);
    header.appendChild(rightDiv);

    const textDiv = document.createElement("div");
    textDiv.className = "bubble-text";
    textDiv.textContent = item.text;

    el.appendChild(header);
    if (item.replyTo) el.appendChild(createReplyPreview(item.replyTo));
    el.appendChild(textDiv);

    if (!isPinned && item.duration > 0) {
      const progWrap = document.createElement("div");
      progWrap.className = "bubble-progress-wrap";

      const progBar = document.createElement("div");
      progBar.className = "bubble-progress";
      progWrap.appendChild(progBar);
      el.appendChild(progWrap);
    }

    updateBubble(el, item);
    return el;
  };

  // Only the moderator's close button and the delivery time can change.
  const updateBubble = (el, item) => {
    el.querySelector(".bubble-close").hidden = !canRemove(item, role);
    if (el.dataset.deliveredAt === String(item.deliveredAt)) return;
    el.dataset.deliveredAt = item.deliveredAt;
    const timeStr = new Date(item.deliveredAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
    el.querySelector(".bubble-time").textContent = item.question ? `${timeStr} · OTÁZKA`
      : Number(item.duration) === 0 ? `${timeStr} · TRVALÉ` : timeStr;

    const progBar = el.querySelector(".bubble-progress");
    if (!progBar) return;
    const remaining = Math.max(50, (item.deliveredAt + item.duration) - Date.now());
    progBar.style.transitionDuration = "0ms";
    progBar.style.width = `${Math.min(100, (remaining / item.duration) * 100)}%`;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        progBar.style.transitionDuration = `${remaining}ms`;
        progBar.style.width = "0%";
      });
    });
  };

  const feed = createChatFeed(OBR, META_KEY);
  const syncMessages = (messages) => {
    renderMessages(messages);
    clearTimeout(expiryTimer);
    const nextExpiry = Math.min(...messages
      .filter((message) => message.duration > 0)
      .map((message) => message.deliveredAt + message.duration));
    if (Number.isFinite(nextExpiry)) {
      expiryTimer = setTimeout(() => syncMessages(feed.messages()), Math.max(0, nextExpiry - Date.now()));
    }
  };

  OBR.player.onChange((player) => {
    if (role === player.role) return;
    role = player.role;
    renderMessages(feed.messages());
  });
  watchTemporaryModeration(() => {
    renderMessages(feed.messages());
  });
  feed.subscribe(syncMessages);
}
