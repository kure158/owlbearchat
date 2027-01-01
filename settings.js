import { dicePresetKey } from "./dice.js";
import {
  composerSettingsKey, DEFAULT_LAYOUT, DIMENSION_LIMITS, LAYOUT_KEY, mobile, MOBILE_INVITES_ID, mode,
  normalizeComposer, normalizeLayout, OBR, readStorage, SETTINGS_ID, urlParams
} from "./context.js";
import { initMobileControls, relayOrigin } from "./mobile-host.js";
import { LAYOUT_CHANNEL } from "./mobile-protocol.js";
import { RELEASE } from "./updates.js";
import { bindFloatingPanel, sizeToPanelContent } from "./windows.js";

const BACKUP_FORMAT = "owlbear-screen-chat";
const BACKUP_VERSION = 1;

export function start() {
  if (mode === "settings") initSettings();
  else if (!mobile) initMobileInviteWindow();
}

function initMobileInviteWindow() {
  const close = document.getElementById("close-mobile-invites");
  const address = document.getElementById("mobile-address");
  close.addEventListener("click", () => OBR.popover.close(MOBILE_INVITES_ID).catch(console.error));
  initMobileControls(OBR, readStorage, urlParams.get("relayAddress")).catch(console.error);
  bindFloatingPanel("mobile-invites", close.parentElement, document.getElementById("mobile-host-content"), () => {
    const relayAddress = address.value.trim();
    return relayOrigin(relayAddress) ? { relayAddress } : {};
  }, MOBILE_INVITES_ID, sizeToPanelContent(document.getElementById("mobile-host")));
}

function initSettings() {
  if (mobile) document.querySelector(".settings-heading h1").textContent = "Vzhled chatu a záloha";
  if (RELEASE) {
    const version = document.querySelector(".app-version");
    version.textContent = `Verze ${RELEASE}`;
    version.hidden = false;
  }
  const status = document.getElementById("settings-status");
  const showStatus = (message) => {
    status.textContent = message;
    status.hidden = !message;
  };
  document.getElementById("close-settings-btn").addEventListener("click", () => {
    OBR.popover.close(SETTINGS_ID).catch(console.error);
  });
  const settings = Object.fromEntries(Object.keys(DEFAULT_LAYOUT)
    .map((key) => [key, document.getElementById(
      `${key}-${Object.prototype.hasOwnProperty.call(DIMENSION_LIMITS, key) ? "range" : "select"}`
    )]));

  let savedLayout = normalizeLayout(readStorage(LAYOUT_KEY, DEFAULT_LAYOUT));
  const initialLayout = normalizeLayout({
    ...savedLayout,
    ...Object.fromEntries(urlParams)
  });
  for (const [key, select] of Object.entries(settings)) {
    select.value = String(initialLayout[key]);
  }
  for (const key of Object.keys(DIMENSION_LIMITS)) {
    const output = document.getElementById(`${key}-value`);
    const updateValue = () => { output.value = `${settings[key].value} px`; };
    updateValue();
    settings[key].addEventListener("input", updateValue);
  }
  const readSettings = () => Object.fromEntries(Object.entries(settings)
    .map(([key, select]) => [key, select.value]));
  const saveButton = document.getElementById("apply-layout-btn");
  const updateSaveButton = () => {
    const layout = normalizeLayout(readSettings());
    const dirty = Object.keys(DEFAULT_LAYOUT).some((key) => layout[key] !== savedLayout[key]);
    const label = dirty ? "Uložit neuložené změny vzhledu" : "Uložit vzhled";
    saveButton.dataset.dirty = String(dirty);
    saveButton.title = label;
    saveButton.setAttribute("aria-label", label);
  };
  for (const control of Object.values(settings)) {
    control.addEventListener("input", updateSaveButton);
    control.addEventListener("change", updateSaveButton);
  }
  updateSaveButton();
  bindFloatingPanel("settings", document.querySelector("#settings-ui .settings-heading"),
    document.getElementById("settings-content"), readSettings, SETTINGS_ID,
    sizeToPanelContent(document.getElementById("settings-ui")));
  saveButton.addEventListener("click", async () => {
    const layout = normalizeLayout(readSettings());
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
      await OBR.broadcast.sendMessage(LAYOUT_CHANNEL, layout, { destination: "LOCAL" });
      savedLayout = layout;
      updateSaveButton();
      showStatus("Vzhled uložen.");
    } catch (error) {
      console.error(error);
      showStatus("Vzhled se nepodařilo použít.");
    }
  });

  const presetKey = dicePresetKey(OBR.player.id);
  const composerKey = composerSettingsKey();
  const fileInput = document.getElementById("import-settings-file");
  document.getElementById("export-settings-btn").addEventListener("click", () => {
    const backup = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      layout: normalizeLayout(readSettings()),
      composer: normalizeComposer(readStorage(composerKey, {})),
      presets: readStorage(presetKey, [])
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "owlbear-chat-nastaveni.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  document.getElementById("import-settings-btn").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      if (backup?.format !== BACKUP_FORMAT || backup.version !== BACKUP_VERSION ||
        !backup.layout || !backup.composer || !Array.isArray(backup.presets) ||
        !backup.presets.every((preset) => typeof preset?.id === "string" &&
          typeof preset.name === "string" && typeof preset.formula === "string" &&
          (preset.type === "roll" || preset.type === "attack"))) {
        throw new Error("Neplatný formát zálohy.");
      }
      const layout = normalizeLayout(backup.layout);
      const entries = [
        [LAYOUT_KEY, layout],
        [composerKey, normalizeComposer(backup.composer)],
        [presetKey, backup.presets]
      ];
      const previous = entries.map(([key]) => [key, localStorage.getItem(key)]);
      try {
        for (const [key, value] of entries) localStorage.setItem(key, JSON.stringify(value));
      } catch (error) {
        for (const [key, value] of previous) {
          if (value === null) localStorage.removeItem(key);
          else localStorage.setItem(key, value);
        }
        throw error;
      }
      savedLayout = layout;
      for (const [key, control] of Object.entries(settings)) {
        control.value = String(layout[key]);
        control.dispatchEvent(new Event("input"));
      }
      showStatus("Nastavení a presety obnoveny.");
      try {
        await OBR.broadcast.sendMessage(LAYOUT_CHANNEL, layout, { destination: "LOCAL" });
      } catch (error) {
        console.error(error);
        showStatus("Záloha je uložená. Vzhled se použije po znovunačtení místnosti.");
      }
    } catch (error) {
      console.error(error);
      showStatus("Zálohu se nepodařilo načíst. Vyber soubor JSON exportovaný z chatu.");
    }
  });
}
