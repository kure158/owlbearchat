import { onSecondaryPress } from "./browser-compat.js";
import { createChatFeed } from "./chat-feed.js";
import {
  DEFAULT_LAYOUT, LAYOUT_KEY, META_KEY, mobile, mode, normalizeLayout, OBR, PANEL_IDS, readStorage, urlParams,
  WORKSPACE_TABS, workspaceTab
} from "./context.js";
import { createSessionHistory, publishMessage } from "./messages.js";
import { LAYOUT_CHANNEL } from "./mobile-protocol.js";
import { updateAvailable } from "./updates.js";
import { bindFloatingPanel, openPanel } from "./windows.js";

const TABS = {
  async chat() {
    const { initChat } = await import("./chat.js");
    initChat(mobile ? OBR.publishMessage : publishMessage);
  },
  async dice() {
    const { initDice } = await import("./dice.js");
    initDice(OBR, { mobile, floating: Boolean(workspaceTab) });
  },
  async bestiary() {
    const { initBestiary } = await import("./bestiary.js");
    initBestiary(OBR, (draft) => openPanel("bestiary", draft), { mobile });
  }
};

// The main panel holds all tabs, a floating window only its own one.
export async function start() {
  if (!workspaceTab) initTabs();
  await Promise.all((workspaceTab ? [workspaceTab] : Object.keys(TABS)).map(startTab));
  if (workspaceTab) {
    initWorkspaceWindow();
    if (workspaceTab !== "chat") createChatFeed(OBR, META_KEY).subscribe(createSessionHistory().remember);
  }
  if (mobile) {
    await initMobileRoom();
  } else {
    updateAvailable().then((available) => {
      document.getElementById("update-notice").hidden = !available;
    }).catch(console.warn);
  }
}

// One broken tab must not take the others down with it.
async function startTab(tab) {
  try {
    await TABS[tab]();
  } catch (error) {
    console.error(error);
    const notice = document.createElement("p");
    notice.setAttribute("role", "alert");
    notice.textContent = "Tuto část se nepodařilo načíst. Obnov stránku.";
    document.getElementById(`${tab}-tab-panel`).prepend(notice);
  }
}

function initTabs() {
  const tabs = [...document.querySelectorAll("#panel-tabs [role='tab']")];
  const selectTab = (next) => {
    for (const tab of tabs) {
      const selected = tab === next;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute("aria-controls")).hidden = !selected;
    }
    document.getElementById("clear-history-btn").hidden = next.id !== "chat-tab";
    // The message field cannot measure itself while its tab is hidden.
    if (next.id === "chat-tab") document.getElementById("msg-input").dispatchEvent(new Event("input"));
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab));
    if (!mobile) onSecondaryPress(tab, () => {
      openPanel(`tab-${tab.id.replace(/-tab$/, "")}`).catch((error) => {
        console.error(error);
        const status = document.getElementById("status");
        status.textContent = "Plovoucí kartu se nepodařilo otevřít.";
        status.hidden = false;
      });
    });
    tab.addEventListener("keydown", (event) => {
      const next = {
        ArrowLeft: tabs[(index - 1 + tabs.length) % tabs.length],
        ArrowRight: tabs[(index + 1) % tabs.length],
        Home: tabs[0],
        End: tabs.slice(-1)[0]
      }[event.key];
      if (!next) return;
      event.preventDefault();
      selectTab(next);
      next.focus();
    });
  });
}

async function initMobileRoom() {
  const [{ listenForDiceRolls }, { listenForD20Effects }] = await Promise.all([
    import("./dice.js"), import("./critical-hit.js")
  ]);
  listenForDiceRolls(OBR);
  listenForD20Effects(OBR);
  const apply = (value) => {
    const layout = normalizeLayout(value);
    const history = document.getElementById("chat-history");
    history.dataset.size = layout.size;
    history.classList.toggle("align-bottom", layout.align === "flex-end");
  };
  apply(readStorage(LAYOUT_KEY, DEFAULT_LAYOUT));
  OBR.broadcast.onMessage(LAYOUT_CHANNEL, ({ data }) => apply(data));
}

function initWorkspaceWindow() {
  const shell = document.getElementById("workspace-float");
  const panel = document.getElementById("popover-ui");
  const heading = shell.querySelector("header");
  const active = document.getElementById(`${workspaceTab}-tab-panel`);
  const header = panel.querySelector(".panel-header");
  const input = document.getElementById("msg-input");
  const history = document.getElementById("dice-history");
  const library = document.getElementById("bestiary-library")?.closest("details");
  const id = PANEL_IDS[mode];
  document.getElementById("workspace-title").textContent = WORKSPACE_TABS[mode];
  document.getElementById("workspace-close").addEventListener("click", () => OBR.popover.close(id).catch(console.error));
  shell.hidden = false;
  shell.append(panel);
  if (workspaceTab === "dice" && urlParams.get("historyClosed") === "1") {
    document.getElementById("dice-history-toggle").click();
  }
  if (workspaceTab === "bestiary" && urlParams.get("libraryClosed") === "1") library.open = false;
  const draftKey = `screenchat.workspaceDraft.${id}`;
  if (urlParams.get("resume") === "1" && workspaceTab === "chat") {
    try {
      input.value = sessionStorage.getItem(draftKey) ?? "";
      sessionStorage.removeItem(draftKey);
      input.dispatchEvent(new Event("input"));
    } catch (error) { console.error(error); }
  }
  bindFloatingPanel(mode, heading, panel, () => {
    if (workspaceTab === "dice") return { historyClosed: Number(history.hidden) };
    if (workspaceTab === "bestiary") return { libraryClosed: Number(!library.open) };
    sessionStorage.setItem(draftKey, input.value);
    return { resume: "1" };
  }, id, workspaceTab === "chat" ? undefined : {
    observe: [active, heading],
    measure: () => active.getBoundingClientRect().height + heading.offsetHeight + header.offsetHeight + 20
  });
}
