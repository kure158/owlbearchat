import {
  initBestiaryWindow, initDetachedBestiaryEditor, initSpellLibrary, initTokenPicker
} from "./bestiary.js";
import { createId } from "./browser-compat.js";
import {
  BESTIARY_WINDOW_PREFIX, detachedEditor, mobile, mode, OBR, PANEL_IDS, SPELL_LIBRARY_WINDOW_PREFIX, urlParams
} from "./context.js";
import { bestiaryWindowHeight } from "./floating-drag.js";
import { bindFloatingPanel, initPanelDrag, panelWindowOptions } from "./windows.js";

export function start() {
  if (detachedEditor) {
    initDetachedBestiaryEditor(urlParams);
  } else if (mode === "bestiary") {
    const instance = urlParams.get("instance");
    const id = instance ? BESTIARY_WINDOW_PREFIX + instance : PANEL_IDS.bestiary;
    initBestiaryWindow(OBR, urlParams, {
      mobile, id,
      openSpellLibrary: mobile ? undefined : async (creature) => {
        const instance = createId();
        sessionStorage.setItem(SPELL_LIBRARY_WINDOW_PREFIX + instance, JSON.stringify(creature));
        const [vw, vh] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
        const width = Math.min(520, Math.max(1, vw - 32));
        const top = Math.max(0, Math.floor((vh - bestiaryWindowHeight(vh, 0, vh)) / 2));
        const height = bestiaryWindowHeight(vh, top, vh);
        await OBR.popover.open(panelWindowOptions("spell-library", width, height, (vw - width) / 2,
          top, { creature: creature.id, instance, floatingHeight: height }, SPELL_LIBRARY_WINDOW_PREFIX + instance));
      },
      bindDrag: (header, draft, onError) => initPanelDrag("bestiary", header,
        () => ({ ...draft(), ...(instance ? { instance } : {}) }), onError, id)
    });
  } else if (mode === "spell-library") {
    const instance = urlParams.get("instance");
    const creature = urlParams.get("creature");
    const id = SPELL_LIBRARY_WINDOW_PREFIX + instance;
    let snapshot;
    try { snapshot = JSON.parse(sessionStorage.getItem(id)); } catch (error) { console.error(error); }
    const readLibraryDraft = initSpellLibrary(OBR, creature, snapshot, urlParams);
    document.getElementById("spell-library-close").addEventListener("click", () => {
      sessionStorage.removeItem(id);
      OBR.popover.close(id).catch(console.error);
    });
    bindFloatingPanel("spell-library", document.querySelector("#spell-library-window header"),
      document.getElementById("spell-library-content"), () => ({ creature, instance, ...readLibraryDraft?.() }), id);
  } else {
    initTokenPicker(OBR, urlParams.get("token"), PANEL_IDS["token-picker"]);
    bindFloatingPanel("token-picker", document.querySelector("#token-picker header"),
      document.getElementById("token-picker-content"), () => ({ token: urlParams.get("token") }));
  }
}
