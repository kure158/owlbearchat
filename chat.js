import { withBrowserLock } from "./browser-compat.js";
import { createChatFeed } from "./chat-feed.js";
import { challengeChess } from "./chess-game.js";
import {
  composerSettingsKey, META_KEY, mobile, normalizeComposer, OBR, OVERLAY_ERROR_CHANNEL, readStorage
} from "./context.js";
import {
  canModerate, clearRoomMessages, createReplyPreview, createSessionHistory, moderationKey, syncChildren,
  watchTemporaryModeration
} from "./messages.js";
import { MOBILE_TEXT_LIMIT, TYPICO_CHANNEL } from "./mobile-protocol.js";
import { playTypico } from "./roll-sound.js";
import { openGame, openPanel, openSpellLookup } from "./windows.js";

const SEND_WINDOW_MS = 10000;
const MAX_SENDS = 4;
const MAX_HISTORY_SENDS = 3;
const RAPID_SEND_MS = 2 * 60 * 1000;
const TEXT_LIMIT_MS = 10 * 60 * 1000;
const RAPID_TEXT_LIMIT = 200;
const MODERATION_DURATION_MS = 5 * 60 * 1000;

export function initChat(sendToRoom) {
  const input = document.getElementById("msg-input");
  if (mobile) {
    input.maxLength = MOBILE_TEXT_LIMIT;
    input.enterKeyHint = "enter";
    input.title = "Zprávu odešleš tlačítkem vedle pole.";
  }
  const color = document.getElementById("color-input");
  const duration = document.getElementById("duration-select");
  const historyList = document.getElementById("chat-history");
  const sendButton = document.getElementById("send-btn");
  const status = document.getElementById("status");
  const playerId = OBR.player.id;
  const sendLimitKey = `com.custom.screenchat.sendLimits.${playerId}`;
  const composerKey = composerSettingsKey();
  let composerSettings = normalizeComposer(readStorage(composerKey, {}));
  const updatePlayerColor = (playerColor) => {
    if (/^#[0-9a-f]{6}$/i.test(playerColor)) {
      color.value = composerSettings.color ?? playerColor;
    }
  };
  OBR.player.onChange((player) => updatePlayerColor(player.color));

  let sending = false;
  let sendLimits = { timestamps: [], historyStreak: 0 };
  let replyTo;
  const replyDraft = document.getElementById("reply-draft");
  const replyLabel = document.getElementById("reply-label");
  const questionButton = document.getElementById("question-btn");
  const resizeInput = () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight + 2}px`;
  };
  const clearInput = () => {
    input.value = "";
    resizeInput();
  };
  const setReply = (reply) => {
    replyTo = reply;
    replyDraft.hidden = !reply;
    replyLabel.textContent = reply ? createReplyPreview(reply).textContent : "";
  };
  document.getElementById("cancel-reply").addEventListener("click", () => {
    setReply(undefined);
    input.focus();
  });
  input.addEventListener("input", resizeInput);
  for (const event of ["dragenter", "dragover", "drop"]) {
    input.addEventListener(event, (drag) => {
      drag.preventDefault();
      if (drag.dataTransfer) drag.dataTransfer.dropEffect = "none";
    });
  }
  window.addEventListener("resize", resizeInput);
  questionButton.addEventListener("click", () => {
    questionButton.setAttribute("aria-pressed", String(questionButton.getAttribute("aria-pressed") !== "true"));
  });
  const renderDuration = () => {
    document.getElementById("duration-value").textContent = Number(duration.value) === 0
      ? "Trvale" : `${Number(duration.value) / 1000} s`;
  };
  const saveComposer = () => {
    try {
      localStorage.setItem(composerKey, JSON.stringify(composerSettings));
    } catch (error) {
      console.error(error);
    }
  };
  const applyComposer = () => {
    duration.value = String(composerSettings.duration);
    renderDuration();
    if (composerSettings.color) color.value = composerSettings.color;
    else OBR.player.getColor().then(updatePlayerColor).catch(console.error);
  };
  applyComposer();
  duration.addEventListener("change", () => {
    composerSettings.duration = Number(duration.value);
    renderDuration();
    saveComposer();
  });
  color.addEventListener("input", () => {
    composerSettings.color = color.value;
    saveComposer();
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== composerKey && event.key !== null) return;
    composerSettings = normalizeComposer(readStorage(composerKey, {}));
    applyComposer();
  });

  const showStatus = (message) => {
    status.textContent = message;
    status.hidden = !message;
  };
  const hideAllButton = document.getElementById("hide-all-btn");
  const mobileInvitesButton = document.getElementById("mobile-invites-btn");
  let role;
  const refreshModeration = watchTemporaryModeration(() => {
    hideAllButton.hidden = !canModerate(role);
  });
  const setRole = (currentRole) => {
    role = currentRole;
    mobileInvitesButton.hidden = mobile || role !== "GM";
    refreshModeration();
  };
  OBR.player.getRole().then(setRole).catch(console.error);
  OBR.player.onChange((player) => setRole(player.role));
  hideAllButton.addEventListener("click", async () => {
    try {
      if (!canModerate(await OBR.player.getRole())) return;
      if (mobile) await OBR.room.setMetadata({ [META_KEY]: [] });
      else {
        await clearRoomMessages();
        feed.clear();
      }
      showStatus("");
    } catch (error) {
      console.error(error);
      showStatus("Zprávy se nepodařilo skrýt.");
    }
  });
  document.getElementById("settings-btn").addEventListener("click", () => {
    openPanel("settings").catch((error) => {
      console.error(error);
      showStatus("Nastavení se nepodařilo otevřít.");
    });
  });
  mobileInvitesButton.addEventListener("click", () => {
    openPanel("mobile-invites").catch((error) => {
      console.error(error);
      showStatus("Okno mobilního chatu se nepodařilo otevřít.");
    });
  });

  const historyAction = (icon, label, action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-button";
    button.title = label;
    button.setAttribute("aria-label", label);
    const image = document.createElement("img");
    image.src = `icons/${icon}.svg`;
    image.alt = "";
    button.append(image);
    button.addEventListener("click", action);
    return button;
  };

  OBR.broadcast.onMessage(OVERLAY_ERROR_CHANNEL, () => {
    showStatus("Příchozí okno se nepodařilo otevřít.");
  });

  const buildHistoryRow = (item) => {
    const row = document.createElement("article");
    row.className = "msg-item";
    row.classList.toggle("question", item.question === true);
    row.style.textAlign = "left";
    row.style.setProperty("--msg-color", item.color);

    const meta = document.createElement("span");
    meta.className = "msg-meta";
    const sender = document.createElement("span");
    sender.className = "msg-sender";
    sender.textContent = item.sender;
    const time = new Date(item.deliveredAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
    const durationLabel = item.duration === 0 ? "trvale" : `${Math.round(item.duration / 1000)} s`;
    const details = document.createElement("span");
    details.append(sender, ` · ${time} · ${durationLabel}`);
    if (item.question) details.append(" · Otázka");
    const actions = document.createElement("span");
    actions.className = "message-actions";
    actions.append(
      historyAction("reply", "Odpovědět", () => {
        const characters = Array.from(item.text);
        const excerpt = characters.slice(0, 100).join("") + (characters.length > 100 ? "…" : "");
        setReply({ id: item.id, sender: item.sender, excerpt });
        input.focus();
      }),
      historyAction("repeat", "Odeslat znovu", () => sendMessage(item))
    );
    meta.append(details, actions);
    const body = document.createElement("span");
    body.className = "msg-body";
    body.textContent = item.text;

    row.append(meta);
    if (item.replyTo) row.append(createReplyPreview(item.replyTo));
    row.append(body);
    return row;
  };

  const historyRows = new Map();
  const renderHistory = () => {
    const previousScroll = historyList.scrollTop;
    const atBottom = historyList.scrollHeight - previousScroll - historyList.clientHeight < 60;
    if (!syncChildren(historyList, historyRows, history.items, buildHistoryRow)) return;
    historyList.scrollTop = !mobile || atBottom ? historyList.scrollHeight : previousScroll;
  };

  const history = createSessionHistory(renderHistory);

  const sendMessage = async (draft, fromInput = false) => {
    const messageText = draft.text.trim();
    if (sending || !messageText) return;
    if (fromInput && messageText.toLowerCase() === "/typico") {
      if (mobile) {
        clearInput();
        return showStatus("Mobilní verze je bez zvuku.");
      }
      sending = true;
      sendButton.disabled = true;
      try {
        const playback = playTypico();
        const broadcast = OBR.broadcast.sendMessage(TYPICO_CHANNEL, null, { destination: "REMOTE" });
        await Promise.all([playback, broadcast]);
        if (input.value === draft.text) clearInput();
        showStatus("");
      } catch (error) {
        console.error(error);
        showStatus("Zvuk Typico se nepodařilo přehrát.");
      } finally {
        sending = false;
        sendButton.disabled = false;
      }
      return;
    }
    const spellCommand = fromInput && /^\/s(?:\s+(.*))?$/is.exec(messageText);
    const snakeCommand = fromInput && !mobile && /^\/snake$/i.test(messageText);
    const chessCommand = fromInput && /^\/chess(?:\s+(.*))?$/i.exec(messageText);
    if (chessCommand) {
      const name = (chessCommand[1] ?? "").trim().replace(/^"([^"]*)"$/, "$1").trim();
      if (!name) return showStatus('Zadej /chess "jméno hráče".');
      if (mobile) return showStatus("Výzvy k šachům jsou dostupné v místnosti Owlbearu.");
      sending = true;
      sendButton.disabled = true;
      try {
        await challengeChess(OBR, name);
        if (input.value === draft.text) clearInput();
        showStatus(`Výzva odeslána hráči ${name}.`);
      } catch (error) {
        showStatus(error.message || "Výzvu se nepodařilo odeslat.");
      } finally {
        sending = false;
        sendButton.disabled = false;
      }
      return;
    }
    const gameCommand = fromInput && /^\/(doom|mario|flappy|pacman)$/i.exec(messageText);
    if (spellCommand || gameCommand || snakeCommand) {
      const query = (spellCommand?.[1] ?? "").trim().replace(/^"([^"]*)"$/, "$1").trim();
      if (spellCommand && !query) {
        showStatus("Napiš název kouzla, například /s firebolt.");
        return;
      }
      sending = true;
      sendButton.disabled = true;
      showStatus("");
      try {
        if (snakeCommand) await openPanel("snake");
        else if (gameCommand) await openGame(gameCommand[1].toLowerCase());
        else await openSpellLookup(query);
        if (input.value === draft.text) clearInput();
      } catch (error) {
        console.error(error);
        showStatus(gameCommand || snakeCommand ? "Okno hry se nepodařilo otevřít."
          : "Okno pro vyhledání kouzla se nepodařilo otevřít.");
      } finally {
        sending = false;
        sendButton.disabled = false;
      }
      return;
    }
    if (fromInput && messageText === "/godmode") {
      if (mobile) {
        showStatus("K moderování na mobilu se připoj soukromým odkazem pro GM.");
        return;
      }
      try {
        localStorage.setItem(moderationKey(), JSON.stringify(Date.now() + MODERATION_DURATION_MS));
        clearInput();
        showStatus("Moderování chatu je zapnuté na 5 minut.");
      } catch (error) {
        console.error(error);
        showStatus("Dočasné moderování se nepodařilo zapnout.");
      }
      return;
    }

    sending = true;
    sendButton.disabled = true;
    questionButton.disabled = true;
    showStatus("");
    try {
      const sender = await OBR.player.getName();
      const question = questionButton.getAttribute("aria-pressed") === "true";
      const dispatch = async () => {
        const now = Date.now();
        const storedLimits = readStorage(sendLimitKey, sendLimits);
        const limits = {
          timestamps: Array.isArray(storedLimits?.timestamps)
            ? storedLimits.timestamps.filter(Number.isFinite) : sendLimits.timestamps,
          historyStreak: Number.isInteger(storedLimits?.historyStreak)
            ? Math.max(0, storedLimits.historyStreak) : sendLimits.historyStreak,
          lastSentAt: Number.isFinite(storedLimits?.lastSentAt) ? storedLimits.lastSentAt : sendLimits.lastSentAt,
          textLimitUntil: Number.isFinite(storedLimits?.textLimitUntil) ? storedLimits.textLimitUntil : sendLimits.textLimitUntil
        };
        const timestamps = limits.timestamps.filter((time) => time > now - SEND_WINDOW_MS);
        if (!fromInput && limits.historyStreak >= MAX_HISTORY_SENDS) {
          showStatus("Z historie lze odeslat nejvýše 3 zprávy po sobě. Napiš a odešli novou zprávu.");
          return;
        }
        if (timestamps.length >= MAX_SENDS) {
          const seconds = Math.max(1, Math.ceil((Math.min(...timestamps) + SEND_WINDOW_MS - now) / 1000));
          showStatus(`Limit je 4 zprávy za 10 s. Zkus to znovu za ${seconds} s.`);
          return;
        }
        const lastSentAt = limits.lastSentAt ?? Math.max(0, ...limits.timestamps);
        const restrictionActive = (limits.textLimitUntil ?? 0) > now;
        const rapidSend = lastSentAt > 0 && now - lastSentAt < RAPID_SEND_MS;
        if ((restrictionActive || rapidSend) && Array.from(messageText).length > RAPID_TEXT_LIMIT) {
          showStatus("Při rychlém odesílání lze poslat nejvýše 200 znaků.");
          return;
        }

        const message = {
          sender,
          senderId: playerId,
          text: messageText,
          color: color.value,
          duration: question ? 0 : draft.question ? Number(duration.value) : draft.duration
        };
        if (question) message.question = true;
        if (draft.replyTo) message.replyTo = draft.replyTo;
        const item = await sendToRoom(message);

        sendLimits = {
          timestamps: [...timestamps, item.deliveredAt],
          historyStreak: fromInput ? 0 : limits.historyStreak + 1,
          lastSentAt: item.deliveredAt,
          textLimitUntil: restrictionActive ? limits.textLimitUntil
            : rapidSend ? item.deliveredAt + TEXT_LIMIT_MS : 0
        };
        try {
          localStorage.setItem(sendLimitKey, JSON.stringify(sendLimits));
        } catch {
          // Keep the limits in memory when the browser blocks storage.
        }
        if (question) questionButton.setAttribute("aria-pressed", "false");
        if (fromInput && replyTo === draft.replyTo) setReply(undefined);
        if (fromInput && input.value === draft.text) clearInput();
        history.remember([item]);
      };
      await withBrowserLock(sendLimitKey, dispatch);
    } catch (error) {
      console.error(error);
      showStatus("Zprávu se nepodařilo odeslat.");
    } finally {
      sending = false;
      sendButton.disabled = false;
      questionButton.disabled = false;
    }
  };

  const sendDraft = () => sendMessage({
    text: input.value,
    duration: Number(duration.value),
    replyTo
  }, true);

  sendButton.addEventListener("click", () => {
    sendDraft();
    input.focus();
  });
  input.addEventListener("keydown", (event) => {
    if (mobile || event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat) sendDraft();
  });

  document.getElementById("clear-history-btn").addEventListener("click", history.clear);
  if (!mobile) renderHistory();
  const feed = createChatFeed(OBR, META_KEY, { useBroadcast: !mobile });
  feed.subscribe(history.remember);
  resizeInput();
}
