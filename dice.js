import { createId } from "./browser-compat.js";
import { LOCAL_ROLL_CHANNEL, ROLL_CHANNEL } from "./mobile-protocol.js";
import { playRollSound } from "./roll-sound.js";
import { announceD20Effect, openRegularModal } from "./critical-hit.js";

const SIDES = [4, 6, 8, 10, 12, 20];
const MAX_DICE = 100;
const MAX_BATCH = 50;
const TOAST_READY_CHANNEL = "com.custom.screenchat.diceToastReady";
const TOAST_ID = "com.custom.screenchat.diceToast";
export const DICE_INITIATIVE_ID = "com.custom.screenchat.initiative";
// Token data of the GM's Grimoire extension (HP tracker).
export const GMG_DATA = "com.bitperfect-software.hp-tracker/data";
const UINT32_RANGE = 2 ** 32;
const TOAST_DURATION_MS = 2000;
const ROLL_ANIMATION_MS = 500;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function rollDie(sides, random = crypto) {
  if (!SIDES.includes(sides)) throw new Error("Nepodporovaný typ kostky.");
  const limit = UINT32_RANGE - (UINT32_RANGE % sides);
  const sample = new Uint32Array(1);
  do {
    random.getRandomValues(sample);
  } while (sample[0] >= limit);
  return sample[0] % sides + 1;
}

export function parseDiceFormula(formula) {
  const input = formula.replace(/\s/g, "").toLowerCase();
  if (!/^(?:\d*d\d+|[+-]?\d+)(?:[+-](?:\d*d\d+|\d+))*$/.test(input)) {
    throw new Error("Zadej výraz ve formátu 2d10+5+2 nebo 1d20+2d6-1.");
  }
  const dice = new Map();
  let bonus = 0;
  for (const term of input.match(/[+-]?[^+-]+/g)) {
    if (!term.includes("d")) {
      const value = Number(term);
      if (!Number.isSafeInteger(value) || !Number.isSafeInteger(bonus + value)) {
        throw new Error("Bonus obsahuje příliš velké číslo.");
      }
      bonus += value;
      continue;
    }
    const [countText, sidesText] = term.replace(/^\+/, "").split("d");
    const sides = Number(sidesText);
    const count = countText ? Number(countText) : 1;
    if (!SIDES.includes(sides) || !Number.isInteger(count) || count < 1 || count > MAX_DICE) {
      throw new Error("Použij kladný počet kostek d4, d6, d8, d10, d12 nebo d20.");
    }
    dice.set(sides, (dice.get(sides) ?? 0) + count);
  }
  const totalDice = [...dice.values()].reduce((sum, count) => sum + count, 0);
  if (!totalDice || totalDice > MAX_DICE || !Number.isSafeInteger(bonus) || Math.abs(bonus) > 999999) {
    throw new Error("Zadej 1–100 kostek a bonus v rozsahu −999999 až 999999.");
  }
  return { dice, bonus };
}

export function rollDice({ dice, bonus }, mode = "", random = crypto) {
  if (mode && (dice.size !== 1 || dice.get(20) !== 2)) {
    throw new Error("ADV a DIS lze použít jen pro hod 2d20.");
  }
  const groups = [...dice].map(([sides, count]) => {
    const values = Array.from({ length: count }, () => rollDie(sides, random));
    const kept = sides === 20 && mode
      ? (mode === "ADV" ? Math.max(...values) : Math.min(...values))
      : values.reduce((sum, value) => sum + value, 0);
    return { sides, values, kept };
  });
  return {
    total: groups.reduce((sum, group) => sum + group.kept, bonus),
    groups,
    mode,
    detail: groups.map(({ sides, values, kept }) =>
      `d${sides}: ${values.join(", ")}${sides === 20 && mode ? ` → ${kept} (${mode})` : ""}`
    ).join(" · ") + (bonus ? ` · bonus ${bonus > 0 ? "+" : ""}${bonus}` : "")
  };
}

function animationForRoll({ groups, mode }) {
  const advantage = mode ? groups.find(({ sides }) => sides === 20) : undefined;
  const single = groups.length === 1 && groups[0].values.length === 1 ? groups[0] : undefined;
  const values = advantage?.values ?? single?.values ?? ["Σ"];
  const keptIndex = advantage ? values.indexOf(advantage.kept) : -1;
  const sides = advantage?.sides ?? single?.sides;
  return { values, keptIndex, sides };
}

async function animateDice(container, { values, keptIndex, sides }, total) {
  const dice = values.map(() => {
    const face = document.createElement("span");
    face.className = sides === 20 ? "pixel-die d20" : "pixel-die";
    face.textContent = "?";
    return face;
  });
  container.replaceChildren(...dice);
  container.hidden = false;
  if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    dice.forEach((face) => face.classList.add("rolling"));
    let frame = 0;
    const cycle = setInterval(() => {
      frame++;
      dice.forEach((face, index) => { face.textContent = (frame * 7 + index * 3) % (sides ?? 20) + 1; });
    }, 75);
    await wait(ROLL_ANIMATION_MS);
    clearInterval(cycle);
  }
  const totalFace = document.createElement("span");
  totalFace.className = "pixel-die kept dice-final-face";
  totalFace.textContent = total;
  if (dice.length === 2) {
    dice.forEach((face, index) => {
      face.classList.remove("rolling");
      face.classList.toggle("kept", index === keptIndex);
      face.classList.toggle("discarded", index !== keptIndex);
      face.textContent = values[index];
    });
    container.append(totalFace);
  } else {
    container.replaceChildren(totalFace);
  }
}

function renderResult(node, { label, detail, total }) {
  const explanation = document.createElement("span");
  explanation.className = "dice-detail";
  explanation.textContent = [label, detail, ""].filter((part, index) => part || index === 2).join(" = ");
  const sum = document.createElement("strong");
  sum.className = "dice-total";
  sum.textContent = total;
  node.replaceChildren(explanation, sum);
}

function resizeDicePanel(OBR) {
  const panel = document.getElementById("dice-tab-panel");
  const bestiary = document.getElementById("bestiary-tab-panel");
  const header = document.querySelector(".panel-header");
  const rows = [...panel.querySelectorAll(".dice-row-scroll > .dice-controls")];
  const baseWidth = 320; // Default action width in manifest.json.
  const baseHeight = 420; // Default action height in manifest.json.
  const initialSize = Promise.all([OBR.action.getHeight().catch(() => baseHeight),
    OBR.action.getWidth().catch(() => baseWidth)]);
  let currentHeight, currentWidth;
  let pending = Promise.resolve();
  const update = () => {
    pending = pending.then(async () => {
      const [initialHeight, initialWidth] = await initialSize;
      currentHeight ??= initialHeight;
      currentWidth ??= initialWidth;
      let width = baseWidth;
      if (!panel.hidden) {
        const viewportWidth = await OBR.viewport.getWidth();
        if (!panel.hidden) {
          const requiredWidth = Math.max(...rows.map((row) =>
            row.getBoundingClientRect().width + window.innerWidth - row.parentElement.clientWidth));
          width = Math.min(viewportWidth, Math.max(baseWidth, Math.ceil(requiredWidth)));
        }
      }
      const active = !panel.hidden ? panel : !bestiary.hidden ? bestiary : null;
      const height = active ? Math.min(baseHeight * 2,
        Math.max(140, Math.ceil(active.getBoundingClientRect().height + header.offsetHeight + 28))) : baseHeight;
      const changes = [];
      if (height !== currentHeight) changes.push(OBR.action.setHeight(height).then(() => { currentHeight = height; }));
      if (width !== currentWidth) changes.push(OBR.action.setWidth(width).then(() => { currentWidth = width; }));
      for (const result of await Promise.allSettled(changes)) {
        if (result.status === "rejected") console.error(result.reason);
      }
    }).catch(console.error);
  };
  const observer = new ResizeObserver(update);
  observer.observe(panel);
  observer.observe(bestiary);
  for (const row of rows) observer.observe(row);
  const tabs = new MutationObserver(update);
  for (const section of [panel, bestiary]) tabs.observe(section, { attributes: true, attributeFilter: ["hidden"] });
  update();
}

function storedList(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key));
    // A damaged entry would otherwise stop the whole panel from starting.
    return Array.isArray(list) ? list.filter((item) => item && typeof item === "object") : [];
  } catch {
    return [];
  }
}

export function dicePresetKey(playerId) {
  return `com.custom.screenchat.dicePresets.${playerId}`;
}

const diceHistoryKey = (playerId) => `com.custom.screenchat.diceHistory.${playerId}`;

const othersHistoryKey = (OBR) =>
  `com.custom.screenchat.othersDiceHistory.${JSON.stringify([OBR.room.id, OBR.player.id])}`;
const OTHERS_HISTORY_EVENT = "screenchat:others-dice-history";

// Times let the GM's "Vše" view merge own rolls with those of other players.
const newestFirst = (rows) => rows.map((row) => ({ ...row, at: Date.now() })).reverse();

export function recordDiceHistory(playerId, rows) {
  const key = diceHistoryKey(playerId);
  const history = [...newestFirst(rows), ...storedList(key)].slice(0, 100);
  localStorage.setItem(key, JSON.stringify(history));
}

// The selected tokens that the Grimoire tracks, each with its own initiative bonus.
async function selectedGrimoireTokens(OBR) {
  const selection = await OBR.player.getSelection();
  if (!selection?.length) return { tokens: [], skipped: 0 };
  const items = await OBR.scene.items.getItems(selection);
  const tokens = items.filter((item) => item.metadata?.[GMG_DATA]?.hpTrackerActive).map((item) => {
    const bonus = Number(item.metadata[GMG_DATA].stats?.initiativeBonus);
    return {
      id: item.id,
      name: (item.text?.plainText?.trim() || item.name?.trim() || "Token").slice(0, 60),
      bonus: Number.isFinite(bonus) ? bonus : 0
    };
  });
  return { tokens, skipped: selection.length - tokens.length };
}

async function writeGrimoireInitiative(OBR, tokens, results) {
  const totals = new Map(tokens.map(({ id }, index) => [id, results[index].total]));
  await OBR.scene.items.updateItems([...totals.keys()], (items) => {
    for (const item of items) {
      const data = item.metadata[GMG_DATA];
      if (data) data.initiative = totals.get(item.id);
    }
  });
}

async function recordOthersRoll(OBR, { id, sender, senderId, initiative, totals, rows }) {
  if (senderId === OBR.player.id || await OBR.player.getRole() !== "GM") return;
  const key = othersHistoryKey(OBR);
  const saved = storedList(key);
  // The same room can be open in two tabs that share this storage.
  if (typeof id === "string" && saved.some((row) => row.id === id)) return;
  const text = (value, limit) => typeof value === "string" ? value.slice(0, limit) : "";
  const added = totals.map((total, index) => ({
    id, total,
    sender: sender.slice(0, 80),
    label: initiative ? (totals.length > 1 ? `Iniciativa ${index + 1}` : "Iniciativa")
      : text(rows?.[index]?.label, 200) || "Hod",
    detail: text(rows?.[index]?.detail, 1000)
  }));
  localStorage.setItem(key, JSON.stringify([...newestFirst(added), ...saved].slice(0, 200)));
  // Storage events reach only other frames; the mobile page is a single one.
  window.dispatchEvent(new Event(OTHERS_HISTORY_EVENT));
}

export function createDiceAnnouncer(OBR, mobile = false) {
  let localNotices = Promise.resolve();
  return async (results, initiative = false, d20Faces = [], label = "") => {
    if (!mobile) playRollSound().catch(console.error);
    const sender = await OBR.player.getName();
    const event = {
      id: createId(), sentAt: Date.now(),
      sender, senderId: OBR.player.id, initiative, totals: results.map(({ total }) => total),
      animations: results.map(animationForRoll),
      rows: results.map(({ detail }) => ({ label, detail })),
      ...(mobile && d20Faces.length ? { d20Faces } : {})
    };
    localNotices = localNotices.then(() => displayRolls(OBR, event)).catch(console.error);
    await OBR.broadcast.sendMessage(ROLL_CHANNEL, event, { destination: "REMOTE" });
    if (!mobile) {
      OBR.broadcast.sendMessage(LOCAL_ROLL_CHANNEL, event, { destination: "LOCAL" }).catch(console.error);
    }
  };
}

function addButton(parent, text, run, title = text) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.title = title;
  button.addEventListener("click", run);
  parent.append(button);
  return button;
}

export function initDice(OBR, { mobile = false, floating = false } = {}) {
  const get = (id) => document.getElementById(id);
  const status = get("dice-status");
  const say = (text) => { status.textContent = text; };
  const presetKey = dicePresetKey(OBR.player.id);
  const historyKey = diceHistoryKey(OBR.player.id);
  let presets = storedList(presetKey);
  const othersKey = othersHistoryKey(OBR);
  const showAllKey = `com.custom.screenchat.diceHistoryAll.${OBR.player.id}`;
  const showAll = get("dice-history-all");
  let history = storedList(historyKey);
  const dice = new Map();
  let mode = "";
  let busy = false;
  let isGM = false;
  const announce = createDiceAnnouncer(OBR, mobile);

  const setRole = (role) => {
    if (isGM === (role === "GM")) return;
    isGM = !isGM;
    get("initiative-count-row").hidden = !isGM;
    get("dice-history-all-row").hidden = !isGM;
    renderHistory();
  };
  OBR.player.getRole().then(setRole).catch(console.error);
  OBR.player.onChange(({ role }) => setRole(role));

  const readBonus = (id) => {
    const input = get(id);
    const bonus = input.value === "" && !input.validity.badInput ? 0 : input.valueAsNumber;
    if (!Number.isSafeInteger(bonus) || Math.abs(bonus) > 999999) {
      throw new Error("Zadej celý bonus v rozsahu −999999 až 999999.");
    }
    return bonus;
  };

  const showsAll = () => isGM && showAll.checked;
  const renderHistory = () => {
    const all = showsAll();
    const rows = all ? [
      ...history.map((row) => ({ ...row, label: `Já · ${row.label}` })),
      ...storedList(othersKey).map((row) => ({ ...row, label: `${row.sender} · ${row.label}` }))
    ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) : history;
    get("dice-history").replaceChildren(...rows.map((result) => {
      const item = document.createElement("li");
      renderResult(item, result);
      return item;
    }));
    const name = all ? "všechny hody" : "moje hody";
    const toggle = get("dice-history-toggle");
    toggle.title = `${get("dice-history").hidden ? "Rozbalit" : "Sbalit"} ${name}`;
    toggle.setAttribute("aria-label", all ? "Všechny hody" : "Moje hody");
    const clear = all ? "Smazat historii všech hodů" : "Smazat historii hodů";
    get("clear-dice-history").title = clear;
    get("clear-dice-history").setAttribute("aria-label", clear);
  };
  try { showAll.checked = localStorage.getItem(showAllKey) === "1"; } catch {}
  showAll.addEventListener("change", () => {
    try { localStorage.setItem(showAllKey, showAll.checked ? "1" : "0"); } catch {}
    renderHistory();
  });
  get("dice-history-toggle").addEventListener("click", () => {
    const list = get("dice-history");
    const toggle = get("dice-history-toggle");
    list.hidden = !list.hidden;
    toggle.setAttribute("aria-expanded", String(!list.hidden));
    renderHistory();
  });
  get("clear-dice-history").addEventListener("click", () => {
    try {
      localStorage.removeItem(historyKey);
      if (showsAll()) localStorage.removeItem(othersKey);
      history = [];
      renderHistory();
      get("dice-latest").hidden = true;
      say("");
    } catch {
      say("Historii se nepodařilo smazat.");
    }
  });

  const execute = async (label, roll, initiative = false, grimoire = undefined) => {
    if (busy) return;
    busy = true;
    try {
      const results = roll();
      const rows = results.map((result, index) => ({
        total: result.total,
        detail: result.detail,
        label: grimoire ? `Iniciativa · ${grimoire.tokens[index].name}`
          : initiative ? `Iniciativa ${index + 1}` : label
      }));
      const latest = get("dice-latest");
      say("");
      history = [...newestFirst(rows), ...history].slice(0, 100);
      renderHistory();
      renderResult(latest, rows.slice(-1)[0]);
      latest.hidden = false;
      say(rows.length === 1 ? "" : `Iniciativa: ${rows.length} hodů`);
      const privateBatch = isGM && initiative && results.length > 1;
      if (privateBatch && !mobile) playRollSound().catch(console.error);
      const d20Faces = [20, 1].filter((face) => results.some(({ groups, mode }) =>
        groups.some(({ sides, values, kept }) => sides === 20 && (mode ? kept === face : values.includes(face)))));
      if (!mobile && !privateBatch) {
        for (const face of d20Faces) announceD20Effect(OBR, face).catch(console.error);
      }
      const tasks = [privateBatch ? Promise.resolve() : announce(results, initiative, d20Faces, label)];
      if (initiative && isGM) {
        const values = results.map(({ groups }) => groups[0].values[0]);
        tasks.push(openDiceWindow(OBR, "initiative", {
          rolls: values.join(","), bonus: rows.map(({ total }, index) => total - values[index]).join(","),
          ...(grimoire ? { names: JSON.stringify(grimoire.tokens.map(({ name }) => name)) } : {})
        }));
      }
      if (grimoire) tasks.push(writeGrimoireInitiative(OBR, grimoire.tokens, results));
      const warnings = [];
      try {
        localStorage.setItem(historyKey, JSON.stringify(history));
      } catch {
        warnings.push("Historii se nepodařilo uložit.");
      }
      const deliveries = await Promise.allSettled(tasks);
      if (deliveries[0].status === "rejected") {
        console.error(deliveries[0].reason);
        warnings.push("Výsledek se nepodařilo sdílet.");
      }
      if (deliveries[1]?.status === "rejected") {
        console.error(deliveries[1].reason);
        warnings.push("Přehled iniciativy se nepodařilo otevřít.");
      }
      if (deliveries[2]?.status === "rejected") {
        console.error(deliveries[2].reason);
        warnings.push("Do Grimoáru se výsledky nepodařilo zapsat.");
      } else if (grimoire) {
        say(`Iniciativa zapsaná do Grimoáru: ${rows.length}${
          grimoire.skipped ? ` · označené mimo Grimoár: ${grimoire.skipped}` : ""}`);
      }
      if (warnings.length) say(`${status.textContent} · ${warnings.join(" ")}`);
    } catch (error) {
      say(error.message || "Hod se nepodařilo provést.");
    } finally {
      busy = false;
    }
  };

  const formula = () => {
    const terms = SIDES.filter((sides) => dice.has(sides)).map((sides) => `${dice.get(sides)}d${sides}`);
    const bonus = readBonus("dice-bonus");
    return terms.join("+") + (bonus ? `${bonus > 0 ? "+" : ""}${bonus}` : "");
  };
  const typeButtons = new Map();
  const renderSelection = () => {
    for (const [sides, button] of typeButtons) {
      const count = dice.get(sides) ?? 0;
      button.textContent = count ? `${count}d${sides}` : `d${sides}`;
      button.setAttribute("aria-label", `Přidat d${sides}, vybráno ${count}`);
      button.setAttribute("aria-pressed", String(count > 0));
    }
    for (const value of ["ADV", "DIS"]) {
      get(`dice-${value.toLowerCase()}`).setAttribute("aria-pressed", String(mode === value));
    }
  };
  for (const sides of SIDES) {
    const button = addButton(get("dice-types"), `d${sides}`, () => {
      if ([...dice.values()].reduce((sum, count) => sum + count, 0) >= MAX_DICE) {
        say("Na jeden hod lze vybrat nejvýše 100 kostek.");
        return;
      }
      dice.set(sides, (dice.get(sides) ?? 0) + 1);
      mode = "";
      renderSelection();
    }, `Přidat d${sides}`);
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const count = dice.get(sides) ?? 0;
      if (!count) return;
      if (count === 1) dice.delete(sides);
      else dice.set(sides, count - 1);
      mode = "";
      renderSelection();
    });
    typeButtons.set(sides, button);
  }
  for (const value of ["ADV", "DIS"]) {
    get(`dice-${value.toLowerCase()}`).addEventListener("contextmenu", (event) => {
      event.preventDefault();
      if (mode !== value) return;
      mode = "";
      dice.delete(20);
      renderSelection();
    });
    get(`dice-${value.toLowerCase()}`).addEventListener("click", () => {
      if (busy) return;
      dice.clear();
      dice.set(20, 2);
      mode = value;
      renderSelection();
      try {
        const expression = formula();
        execute(expression, () => [rollDice(parseDiceFormula(expression), value)]);
      } catch (error) {
        say(error.message);
      }
    });
  }
  get("dice-bonus").addEventListener("input", renderSelection);
  get("dice-reset").addEventListener("click", () => {
    dice.clear();
    get("dice-bonus").value = "0";
    mode = "";
    renderSelection();
  });
  get("dice-roll").addEventListener("click", () => {
    if (!dice.size) {
      say("Vyber alespoň jednu kostku.");
      return;
    }
    try {
      const expression = formula();
      execute(expression, () => [rollDice(parseDiceFormula(expression), mode)]);
    } catch (error) {
      say(error.message);
    }
  });
  get("initiative-roll").addEventListener("click", async () => {
    try {
      setRole(await OBR.player.getRole());
      const grimoire = isGM && !mobile ? await selectedGrimoireTokens(OBR) : undefined;
      if (grimoire?.tokens.length) {
        if (grimoire.tokens.length > MAX_BATCH) throw new Error("Označ nejvýše 50 tokenů.");
        execute("Iniciativa", () => grimoire.tokens.map(({ bonus }) =>
          rollDice({ dice: new Map([[20, 1]]), bonus })
        ), true, grimoire);
        return;
      }
      const count = isGM ? get("initiative-count").valueAsNumber : 1;
      if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH) {
        throw new Error("Zadej počet hodů od 1 do 50.");
      }
      const bonus = readBonus("initiative-bonus");
      execute("Iniciativa", () => Array.from({ length: count }, () =>
        rollDice({ dice: new Map([[20, 1]]), bonus })
      ), true);
    } catch (error) {
      say(error.message);
    }
  });

  const updatePresets = (next) => {
    try {
      localStorage.setItem(presetKey, JSON.stringify(next));
      presets = next;
      renderPresets();
      return true;
    } catch {
      say("Presety se nepodařilo uložit.");
      return false;
    }
  };
  const renderPresets = () => {
    const list = get("dice-presets");
    const quickList = get("dice-quick-presets");
    list.replaceChildren();
    quickList.replaceChildren();
    if (!presets.length) {
      const empty = document.createElement("li");
      empty.textContent = "Zatím nemáš uložený preset.";
      quickList.append(empty);
    }
    presets.forEach((preset) => {
      const item = document.createElement("li");
      const shortcut = document.createElement("li");
      const label = `${preset.type === "attack" ? "Útok" : "Hod"} · ${preset.name} (${preset.formula})`;
      const roll = () => execute(preset.formula, () => [rollDice(parseDiceFormula(preset.formula))]);
      item.append(document.createTextNode(label + " "));
      addButton(item, "Hodit", roll);
      addButton(item, "Smazat", () => updatePresets(presets.filter(({ id }) => id !== preset.id)));
      list.append(item);
      addButton(shortcut, `${preset.name} (${preset.formula})`, roll);
      quickList.append(shortcut);
    });
  };
  get("dice-presets-toggle").addEventListener("click", () => {
    const list = get("dice-quick-presets");
    list.hidden = !list.hidden;
    get("dice-presets-toggle").setAttribute("aria-expanded", String(!list.hidden));
  });
  get("dice-preset-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = get("preset-name").value.trim();
    const formula = get("preset-formula").value.trim();
    try {
      if (!name) throw new Error("Zadej název presetu.");
      parseDiceFormula(formula);
      if (updatePresets([...presets, { id: createId(), name, formula, type: get("preset-type").value }])) {
        event.currentTarget.reset();
        say("Preset uložen.");
      }
    } catch (error) {
      say(error.message);
    }
  });

  renderSelection();
  renderHistory();
  renderPresets();
  window.addEventListener("storage", (event) => {
    if (event.key === presetKey || event.key === null) {
      presets = storedList(presetKey);
      renderPresets();
    }
    if (event.key === historyKey || event.key === null) {
      history = storedList(historyKey);
      renderHistory();
    }
    if (event.key === othersKey && showsAll()) renderHistory();
    if (event.key === showAllKey) {
      showAll.checked = event.newValue === "1";
      renderHistory();
    }
  });
  window.addEventListener(OTHERS_HISTORY_EVENT, () => { if (showsAll()) renderHistory(); });
  if (!mobile && !floating) resizeDicePanel(OBR);
}

async function openDiceWindow(OBR, mode, params) {
  const initiative = mode === "initiative";
  if (!initiative && OBR.modal) {
    const id = `${TOAST_ID}.${createId()}`;
    const url = new URL("roll.html", window.location.href);
    url.search = new URLSearchParams({ mode, windowId: id, transport: "modal", position: rollPosition(), ...params });
    await openRegularModal(OBR, {
      id, url: url.href, fullScreen: true,
      hidePaper: true, hideBackdrop: true, disablePointerEvents: true
    });
    return id;
  }
  const [viewportWidth, viewportHeight] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
  const gap = 16;
  const width = Math.min(initiative ? 320 : 260, Math.max(1, viewportWidth - 2 * gap));
  const height = Math.min(initiative ? 62 + params.rolls.split(",").length * 28 : 108,
    Math.max(1, viewportHeight - 2 * gap));
  const id = initiative ? DICE_INITIATIVE_ID : `${TOAST_ID}.${createId()}`;
  const position = initiative ? "top-right" : rollPosition();
  const [vertical, horizontal] = position.split("-");
  const left = horizontal === "left" ? gap : horizontal === "right" ? viewportWidth - width - gap : (viewportWidth - width) / 2;
  const top = vertical === "top" ? gap : vertical === "bottom" ? viewportHeight - height - gap : (viewportHeight - height) / 2;
  const url = new URL(window.location.href);
  url.search = new URLSearchParams({ mode, windowId: id, position, left, top, expandedHeight: height, ...params });
  if (initiative) {
    try {
      await OBR.popover.close(DICE_INITIATIVE_ID);
    } catch {
      // Some hosts reject closing a window that has not been opened yet.
    }
  }
  await OBR.popover.open({
    id,
    url: url.href,
    width,
    height,
    anchorReference: "POSITION",
    anchorPosition: { left, top },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    hidePaper: true,
    disableClickAway: true
  });
  return id;
}

function rollPosition() {
  try {
    const position = JSON.parse(localStorage.getItem("obr_screenchat_layout_v3"))?.rollPosition;
    if (["top-left", "top-right", "center", "bottom-left", "bottom-right"].includes(position)) return position;
  } catch {
    // The default also applies when storage is disabled.
  }
  return "bottom-right";
}

function closeRollWindow(OBR, id, modal = Boolean(OBR.modal)) {
  return (modal ? OBR.modal : OBR.popover).close(id);
}

export function listenForDiceRolls(OBR) {
  let notifications = Promise.resolve();
  const seen = new Set();
  const rendered = new Set();
  OBR.broadcast.onMessage(TOAST_READY_CHANNEL, ({ data }) => {
    if (typeof data !== "string" || !data.startsWith(TOAST_ID + ".")) return;
    rendered.add(data);
    if (rendered.size > 200) rendered.delete(rendered.values().next().value);
  });
  const receive = (data) => {
    if (!data || typeof data.sender !== "string" ||
      !Array.isArray(data.totals) || data.totals.length > MAX_BATCH || !data.totals.every(Number.isSafeInteger)) return;
    if (typeof data.id === "string") {
      if (seen.has(data.id)) return;
      seen.add(data.id);
      if (seen.size > 200) seen.delete(seen.values().next().value);
    }
    recordOthersRoll(OBR, data).catch(console.error);
    notifications = notifications.then(() => displayRolls(OBR, data, async (id) => {
      for (let attempt = 0; attempt < 10 && !rendered.has(id); attempt++) {
        await wait(100);
      }
      if (!rendered.delete(id)) {
        await closeRollWindow(OBR, id).catch(console.error);
        throw new Error("Okno hodu se nenačetlo.");
      }
    })).catch(console.error);
  };
  OBR.broadcast.onMessage(ROLL_CHANNEL, ({ data }) => receive(data));
}

async function displayRolls(OBR, { sender, initiative, totals, animations }, waitForReady) {
  const displayName = sender.slice(0, 80);
  for (const [index, total] of totals.entries()) {
    const label = initiative ? (totals.length > 1 ? `Iniciativa ${index + 1}` : "Iniciativa") : "Hod";
    try {
      const animation = JSON.stringify(Array.isArray(animations) ? animations[index] ?? null : null);
      const id = await openDiceWindow(OBR, "dice-toast", { sender: displayName, total, label, animation });
      if (waitForReady) await waitForReady(id);
      await wait(TOAST_DURATION_MS + ROLL_ANIMATION_MS + 150);
      // The window normally closes itself. Keep a second cleanup path if its frame stalled.
      await closeRollWindow(OBR, id).catch(() => {});
    } catch (error) {
      console.error(error);
      try {
        const id = await OBR.notification.show(`${displayName} · ${label}: ${total}`);
        await wait(TOAST_DURATION_MS);
        await OBR.notification.close(id);
      } catch (fallbackError) {
        console.error(fallbackError);
      }
    }
  }
}

let toastReveal;

export function initDiceWindow(OBR, mode, params, notifyReady = false, bindDrag) {
  const get = (id) => document.getElementById(id);
  if (mode === "dice-toast") {
    const toast = get("dice-toast");
    if (!toastReveal) {
      const result = get("dice-toast-result");
      const heading = `${params.get("sender")} · ${params.get("label")}`;
      result.textContent = heading;
      toast.hidden = false;
      toastReveal = animateDice(get("dice-animation"), readToastAnimation(params), params.get("total"))
        .then(() => { result.textContent = `${heading}: ${params.get("total")}`; });
    }
    if (notifyReady) {
      const id = params.get("windowId");
      OBR.broadcast.sendMessage(TOAST_READY_CHANNEL, id, { destination: "LOCAL" })
        .catch(console.error);
      toastReveal.then(async () => {
        await wait(TOAST_DURATION_MS);
        await closeRollWindow(OBR, id, params.get("transport") === "modal");
      }).catch(console.error);
    }
    return;
  }

  const panel = get("dice-results");
  const content = get("dice-results-content");
  const toggle = get("initiative-toggle");
  try {
    const values = params.get("rolls").split(",").map(Number);
    const bonuses = params.get("bonus").split(",").map(Number);
    const names = JSON.parse(params.get("names")) ?? [];
    values.forEach((value, index) => {
      const item = document.createElement("li");
      const bonus = bonuses[index];
      renderResult(item, {
        label: names[index] ?? `Iniciativa ${index + 1}`,
        detail: `d20: ${value}${bonus ? ` · bonus ${bonus > 0 ? "+" : ""}${bonus}` : ""}`,
        total: value + bonus
      });
      get("initiative-results-list").append(item);
    });
  } catch {
    content.textContent = "Výsledky iniciativy se nepodařilo načíst.";
  }
  panel.hidden = false;
  let expandedHeight = Number(params.get("expandedHeight")) || window.innerHeight;
  const header = panel.querySelector("header");
  let scroll = Number(params.get("scroll")) || 0;
  const setCollapsed = (collapsed) => {
    content.hidden = collapsed;
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", collapsed ? "Rozbalit výsledky" : "Sbalit výsledky");
  };
  setCollapsed(params.get("collapsed") === "1");
  if (!content.hidden) panel.scrollTop = scroll;
  bindDrag?.(header, () => ({
    rolls: params.get("rolls"), bonus: params.get("bonus"),
    ...(params.has("names") ? { names: params.get("names") } : {}),
    expandedHeight, collapsed: Number(content.hidden), scroll: content.hidden ? scroll : panel.scrollTop
  }), () => {
    get("initiative-status").textContent = "Přehled iniciativy se nepodařilo přesunout.";
  });
  OBR.viewport.getHeight().then(async (viewportHeight) => {
    const headerHeight = header.offsetHeight;
    const measured = headerHeight + content.scrollHeight;
    if (!measured || !Number.isFinite(viewportHeight)) return;
    if (content.hidden || toggle.disabled) return;
    const height = Math.min(Math.max(48, viewportHeight - 32), measured);
    await OBR.popover.setHeight(DICE_INITIATIVE_ID, height);
    expandedHeight = height;
  }).catch(console.error);
  toggle.addEventListener("click", async () => {
    const collapsing = !content.hidden;
    toggle.disabled = true;
    try {
      if (collapsing) {
        expandedHeight = await OBR.popover.getHeight(DICE_INITIATIVE_ID) ?? expandedHeight;
        scroll = panel.scrollTop;
      }
      await OBR.popover.setHeight(DICE_INITIATIVE_ID, collapsing ? Math.min(48, expandedHeight) : expandedHeight);
      setCollapsed(collapsing);
      if (!collapsing) panel.scrollTop = scroll;
    } catch (error) {
      console.error(error);
    } finally {
      toggle.disabled = false;
    }
  });
  get("initiative-close").addEventListener("click", () => {
    OBR.popover.close(DICE_INITIATIVE_ID).catch(console.error);
  });
}

function readToastAnimation(params) {
  try {
    const data = JSON.parse(params.get("animation"));
    if (Array.isArray(data?.values) && data.values.length >= 1 && data.values.length <= 2 &&
      SIDES.includes(data.sides) && data.values.every((value) =>
        Number.isInteger(value) && value >= 1 && value <= data.sides)) {
      return data;
    }
  } catch {
    // Older versions and malformed notices use the combined-roll face.
  }
  return { values: ["Σ"], keptIndex: -1 };
}
