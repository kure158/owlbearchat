const SIDES = [4, 6, 8, 10, 12, 20];
const MAX_DICE = 100;
const MAX_BATCH = 50;
const ROLL_CHANNEL = "com.custom.screenchat.diceRoll";
const TOAST_ID = "com.custom.screenchat.diceToast";
const INITIATIVE_ID = "com.custom.screenchat.initiative";
const UINT32_RANGE = 2 ** 32;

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
  if (mode && dice.get(20) !== 2) throw new Error("Pro ADV nebo DIS vyber přesně dvě d20.");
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
    detail: groups.map(({ sides, values, kept }) =>
      `d${sides}: ${values.join(", ")}${sides === 20 && mode ? ` → ${kept} (${mode})` : ""}`
    ).join(" · ") + (bonus ? ` · bonus ${bonus > 0 ? "+" : ""}${bonus}` : "")
  };
}

function renderResult(node, { label, detail, total }) {
  const sum = document.createElement("strong");
  sum.className = "dice-total";
  sum.textContent = total;
  node.replaceChildren(`${label} = ${detail} = `, sum);
}

function resizeDicePanel(OBR) {
  const panel = document.getElementById("dice-tab-panel");
  const header = document.querySelector(".panel-header");
  let baseHeight = 420;
  let currentHeight;
  let pending = Promise.resolve();
  const update = () => {
    pending = pending.then(async () => {
      if (panel.hidden && currentHeight === undefined) return;
      const desired = panel.hidden ? baseHeight : Math.min(baseHeight * 2,
        Math.max(baseHeight, Math.ceil(panel.scrollHeight + header.offsetHeight + 28)));
      if (desired === currentHeight) return;
      await OBR.action.setHeight(desired);
      currentHeight = desired;
    }).catch(console.error);
  };
  OBR.action.getHeight().then((height) => {
    if (Number.isFinite(height) && height > 0) baseHeight = height;
    update();
  }).catch(console.error);
  new ResizeObserver(update).observe(panel);
  new MutationObserver(update).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
}

function storedList(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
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

export function initDice(OBR) {
  const get = (id) => document.getElementById(id);
  const status = get("dice-status");
  const say = (text) => { status.textContent = text; };
  const presetKey = `com.custom.screenchat.dicePresets.${OBR.player.id}`;
  const historyKey = `com.custom.screenchat.diceHistory.${OBR.player.id}`;
  let presets = storedList(presetKey);
  let history = storedList(historyKey);
  const dice = new Map();
  let mode = "";
  let busy = false;
  let isGM = false;

  const setRole = (role) => {
    isGM = role === "GM";
    get("initiative-count-row").hidden = !isGM;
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

  const renderHistory = () => {
    get("dice-history").replaceChildren(...history.map((result) => {
      const item = document.createElement("li");
      renderResult(item, result);
      return item;
    }));
  };
  get("clear-dice-history").addEventListener("click", () => {
    try {
      localStorage.removeItem(historyKey);
      history = [];
      renderHistory();
      get("dice-latest").hidden = true;
      say("");
    } catch {
      say("Historii se nepodařilo smazat.");
    }
  });

  const execute = async (label, roll, initiative = false) => {
    if (busy) return;
    busy = true;
    try {
      const results = roll();
      const rows = results.map((result, index) => ({
        total: result.total,
        detail: result.detail,
        label: initiative ? `Iniciativa ${index + 1}` : label
      }));
      history = [...rows.slice().reverse(), ...history].slice(0, 100);
      renderHistory();
      const latest = get("dice-latest");
      renderResult(latest, rows.at(-1));
      latest.hidden = false;
      say(rows.length === 1 ? "" : `Iniciativa: ${rows.length} hodů`);
      const tasks = [
        (async () => {
          const sender = await OBR.player.getName();
          await OBR.broadcast.sendMessage(ROLL_CHANNEL, {
            sender, senderId: OBR.player.id, initiative, totals: rows.map(({ total }) => total)
          }, { destination: "REMOTE" });
        })()
      ];
      if (initiative && isGM) {
        const values = results.map(({ groups }) => groups[0].values[0]);
        tasks.push(openDiceWindow(OBR, "initiative", { rolls: values.join(","), bonus: rows[0].total - values[0] }));
      }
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
    }
    try {
      get("dice-formula").value = dice.size ? formula() : "Vyber kostky";
    } catch {
      get("dice-formula").value = "Neplatný bonus";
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
      renderSelection();
    }, `Přidat d${sides}`);
    typeButtons.set(sides, button);
  }
  for (const value of ["ADV", "DIS"]) {
    get(`dice-${value.toLowerCase()}`).addEventListener("click", () => {
      mode = mode === value ? "" : value;
      renderSelection();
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
    list.replaceChildren();
    presets.forEach((preset) => {
      const item = document.createElement("li");
      const label = `${preset.type === "attack" ? "Útok" : "Hod"} · ${preset.name} (${preset.formula})`;
      item.append(document.createTextNode(label + " "));
      addButton(item, "Hodit", () => execute(label, () => [rollDice(parseDiceFormula(preset.formula))]));
      addButton(item, "Smazat", () => updatePresets(presets.filter(({ id }) => id !== preset.id)));
      list.append(item);
    });
  };
  get("dice-preset-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = get("preset-name").value.trim();
    const formula = get("preset-formula").value.trim();
    try {
      if (!name) throw new Error("Zadej název presetu.");
      parseDiceFormula(formula);
      if (updatePresets([...presets, { id: crypto.randomUUID(), name, formula, type: get("preset-type").value }])) {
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
  resizeDicePanel(OBR);
}

async function openDiceWindow(OBR, mode, params) {
  const initiative = mode === "initiative";
  const [viewportWidth, viewportHeight] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
  const gap = 16;
  const width = Math.min(initiative ? 320 : 260, Math.max(1, viewportWidth - 2 * gap));
  const height = Math.min(initiative ? 280 : 72, Math.max(1, viewportHeight - 2 * gap));
  const url = new URL(window.location.href);
  url.search = new URLSearchParams({ mode, ...params });
  if (initiative) {
    try {
      await OBR.popover.close(INITIATIVE_ID);
    } catch {
      // Some hosts reject closing a window that has not been opened yet.
    }
  }
  await OBR.popover.open({
    id: initiative ? INITIATIVE_ID : TOAST_ID,
    url: url.href,
    width,
    height,
    anchorReference: "POSITION",
    anchorPosition: { left: viewportWidth - width - gap, top: initiative ? gap : viewportHeight - height - gap },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    hidePaper: true,
    disableClickAway: true
  });
}

export function listenForDiceRolls(OBR) {
  let notifications = Promise.resolve();
  OBR.broadcast.onMessage(ROLL_CHANNEL, ({ data }) => {
    if (!data || typeof data.sender !== "string" ||
      !Array.isArray(data.totals) || data.totals.length > MAX_BATCH || !data.totals.every(Number.isSafeInteger)) return;
    const { sender, initiative, totals } = data;
    notifications = notifications.then(async () => {
      for (const [index, total] of totals.entries()) {
        try {
          await openDiceWindow(OBR, "dice-toast", {
            sender: sender.slice(0, 80),
            total,
            label: initiative ? (totals.length > 1 ? `Iniciativa ${index + 1}` : "Iniciativa") : "Hod"
          });
          await new Promise((resolve) => setTimeout(resolve, 2000));
          await OBR.popover.close(TOAST_ID);
        } catch (error) {
          console.error(error);
        }
      }
    });
  });
}

export function initDiceWindow(OBR, mode, params) {
  const get = (id) => document.getElementById(id);
  if (mode === "dice-toast") {
    const toast = get("dice-toast");
    toast.textContent = `${params.get("sender")} · ${params.get("label")}: ${params.get("total")}`;
    toast.hidden = false;
    return;
  }

  const panel = get("dice-results");
  const content = get("dice-results-content");
  const toggle = get("initiative-toggle");
  try {
    const values = params.get("rolls").split(",").map(Number);
    const bonus = Number(params.get("bonus"));
    values.forEach((value, index) => {
      const item = document.createElement("li");
      renderResult(item, {
        label: `Iniciativa ${index + 1}`,
        detail: `d20: ${value}${bonus ? ` · bonus ${bonus > 0 ? "+" : ""}${bonus}` : ""}`,
        total: value + bonus
      });
      get("initiative-results-list").append(item);
    });
  } catch {
    content.textContent = "Výsledky iniciativy se nepodařilo načíst.";
  }
  panel.hidden = false;
  let expandedHeight = window.innerHeight;
  toggle.addEventListener("click", async () => {
    const collapsing = !content.hidden;
    toggle.disabled = true;
    try {
      if (collapsing) expandedHeight = await OBR.popover.getHeight(INITIATIVE_ID) ?? window.innerHeight;
      await OBR.popover.setHeight(INITIATIVE_ID, collapsing ? Math.min(48, expandedHeight) : expandedHeight);
      content.hidden = collapsing;
      toggle.setAttribute("aria-expanded", String(!collapsing));
      toggle.setAttribute("aria-label", collapsing ? "Rozbalit výsledky" : "Sbalit výsledky");
    } catch (error) {
      console.error(error);
    } finally {
      toggle.disabled = false;
    }
  });
  get("initiative-close").addEventListener("click", () => {
    OBR.popover.close(INITIATIVE_ID).catch(console.error);
  });
}
