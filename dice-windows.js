import { mode, OBR, urlParams } from "./context.js";
import { initDiceWindow } from "./dice.js";
import { initPanelDrag } from "./windows.js";

export function start() {
  if (mode === "initiative") {
    initDiceWindow(OBR, mode, urlParams, false,
      (header, draft, onError) => initPanelDrag("initiative", header, draft, onError));
  } else {
    initDiceWindow(OBR, mode, urlParams, true);
  }
}
