import { createId, timeoutSignal } from "./browser-compat.js";
import { createDiceAnnouncer, parseDiceFormula, recordDiceHistory, rollDice } from "./dice.js";
import { announceD20Effect } from "./critical-hit.js";
import { loadSpell, searchSpells } from "./spell-catalog.js";
import { appendSpellText, isSpellLinkTag } from "./spell-links.js";

const DATA_ROOT = "https://raw.githubusercontent.com/5etools-mirror-3/5etools-src/main/";
const BESTIARY_URL = "https://5e.tools/bestiary.html";
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const SKILLS_BY_ABILITY = {
  str: [["Atletika", "Athletics"]],
  dex: [["Akrobacie", "Acrobatics"], ["Čachry", "Sleight of Hand", "Kejkle"], ["Nenápadnost", "Stealth"]],
  con: [],
  int: [["Mystika", "Arcana", "Magie"], ["Historie", "History"], ["Pátrání", "Investigation", "Vyšetřování"],
    ["Příroda", "Nature"], ["Náboženství", "Religion"]],
  wis: [["Zacházení se zvířaty", "Animal Handling", "Ovládání zvířat"], ["Vhled", "Insight"],
    ["Lékařství", "Medicine", "Medicína"], ["Vnímání", "Perception", "Postřeh"], ["Přežití", "Survival"]],
  cha: [["Klamání", "Deception", "Klam"], ["Zastrašování", "Intimidation"],
    ["Vystupování", "Performance", "Umění"], ["Přesvědčování", "Persuasion", "Přesvědčivost"]]
};
const WINDOW_BAR_HEIGHT = 48;
const LEVEL_FACT = "Úroveň";
const LEGACY_LEVEL_FACT = "Úroveň postavy";
const EDIT_CATEGORIES = [["Akce", "Akce"], ["Bonusové akce", "Bonus"], ["Zvláštní", "Zvláštní"]];
const ACTION_SECTION_NAMES = ["Akce", "Reakce", "Vlastnosti a akce", "Sesílání kouzel",
  "Legendární akce", "Mytické akce", "Akce doupěte"];
const SECTIONS = [
  ["trait", "Vlastnosti"], ["action", "Akce"], ["bonus", "Bonusové akce"],
  ["reaction", "Reakce"], ["legendary", "Legendární akce"], ["mythic", "Mytické akce"],
  ["lairActions", "Akce doupěte"], ["special", "Zvláštní"], ["spellcastingNotes", "Poznámky ke kouzlům"]
];
const EDITABLE_FACTS = [
  "AC", "HP", "Aktuální HP", "Rychlost", "Velikost", "Typ", "Přesvědčení", "CR",
  "Záchrany", "Dovednosti", "Zranitelnosti", "Odolnosti", "Imunity", "Imunity vůči stavům",
  "Smysly", "Jazyky", "Bonus zdatnosti", "Bonus iniciativy", "Výbava", "Zdroj", LEVEL_FACT
];
const CREATE_FACTS = EDITABLE_FACTS.filter((label) => !["AC", "HP", "Rychlost"].includes(label));
const get = (id) => document.getElementById(id);
const normalize = (text) => text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
const signed = (number) => number < 0 ? String(number) : `+${number}`;
const abilityModifier = (score) => Number.isInteger(score) ? Math.floor((score - 10) / 2) : undefined;
const STANDARD_BONUSES = ABILITIES.flatMap((ability) => {
  const name = ability.toUpperCase();
  return [
    { key: `${ability}:test`, ability, kind: "test", label: `${name} · test`, aliases: [`${name} test`] },
    { key: `${ability}:save`, ability, kind: "save", label: `${name} · záchrana`, aliases: [`${name} záchrana`] },
    ...SKILLS_BY_ABILITY[ability].map((aliases) => ({
      key: `${ability}:${normalize(aliases[1])}`, ability, kind: "skill", label: aliases[1],
      aliases: [...aliases, ...aliases.map((label) => `${name} ${label}`)]
    }))
  ];
});
const standardBonusByName = new Map(STANDARD_BONUSES.flatMap((entry) =>
  entry.aliases.map((alias) => [normalize(alias), entry])));
const standardBonus = (label) => standardBonusByName.get(normalize(label));
const MODIFIER_FACTS = ["Dovednosti", "Záchrany"];
const libraryKey = (playerId) => `com.custom.screenchat.bestiary.${playerId}`;
const TOKEN_STATBLOCK = "com.custom.screenchat.bestiary.statblock";
const GMG_DATA = "com.bitperfect-software.hp-tracker/data";
const ALMANAC_API = "https://api.old.tabletop-almanac.com/api/v1/e5/statblock/";
const ALMANAC_STATS = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];
const SPELL_SLOT_COUNTS = [4, 3, 3, 3, 3, 2, 2, 1, 1];
const TOKEN_LAYERS = ["CHARACTER", "PROP", "MOUNT"];
const isToken = (item) => TOKEN_LAYERS.includes(item?.layer);
const fileCache = new Map();

export function bestiaryWindowHeight(viewportHeight, top, desiredHeight) {
  const maximum = Math.min(viewportHeight * 0.9, viewportHeight - Math.max(0, top) - 20);
  return Math.max(1, Math.floor(Math.min(maximum, Math.max(WINDOW_BAR_HEIGHT, desiredHeight))));
}

function showStatus(node, text) {
  node.textContent = text;
  node.hidden = !text;
}

function withCanonicalLevel(creature) {
  const first = creature?.facts?.findIndex(([label]) => label === LEVEL_FACT || label === LEGACY_LEVEL_FACT);
  if (first === undefined || first < 0 || !creature.facts.some(([label]) => label === LEGACY_LEVEL_FACT)) return creature;
  const existing = creature.facts.find(([label, value]) => label === LEVEL_FACT && value.trim());
  const legacy = creature.facts.find(([label, value]) => label === LEGACY_LEVEL_FACT && value.trim());
  const facts = creature.facts.flatMap(([label, value], index) => {
    if (index === first) return [[LEVEL_FACT, existing?.[1] ?? legacy?.[1] ?? ""]];
    return label === LEVEL_FACT || label === LEGACY_LEVEL_FACT ? [] : [[label, value]];
  });
  return { ...creature, facts };
}

function readLibrary(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    return Array.isArray(data) ? data.map(withCanonicalLevel) : [];
  } catch {
    return [];
  }
}

function sameOriginal(entry, creature) {
  if (creature.hash && !creature.customized) return entry.hash === creature.hash && !entry.customized;
  return entry.id === creature.id;
}

function saveCreature(key, creature) {
  const library = readLibrary(key);
  if (library.some((entry) => sameOriginal(entry, creature))) return undefined;
  const saved = { ...creature, sections: groupedActionSections(creature.sections) };
  if (library.some(({ id }) => id === creature.id)) saved.id = `${creature.id}:${createId()}`;
  localStorage.setItem(key, JSON.stringify([...library, saved]));
  return saved;
}

function fetchData(path) {
  if (!fileCache.has(path)) {
    const request = fetch(DATA_ROOT + path, { signal: timeoutSignal(10000) }).then((response) => {
      if (!response.ok) throw new Error(`5etools: HTTP ${response.status}`);
      return response.json();
    }).catch((error) => {
      fileCache.delete(path);
      throw error;
    });
    fileCache.set(path, request);
  }
  return fileCache.get(path);
}

export async function searchBestiary(query) {
  const target = normalize(query);
  if (!target) return [];
  const { x: entries, m } = await fetchData("search/index.json");
  const sources = Object.fromEntries(Object.entries(m.s).map(([name, index]) => [index, name]));
  const matches = [];
  const seen = new Set();
  for (const entry of entries) {
    if (entry.c !== 1 || typeof entry.n !== "string" || typeof entry.u !== "string") continue;
    const name = normalize(entry.n);
    if (!name.includes(target)) continue;
    const source = sources[entry.s];
    if (!source || seen.has(entry.u)) continue;
    seen.add(entry.u);
    matches.push({ name: entry.n, hash: entry.u, source, rank: name === target ? 0 : name.startsWith(target) ? 1 : 2 });
  }
  return matches.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) ||
    Number(b.source === "XMM") - Number(a.source === "XMM") || a.source.localeCompare(b.source)).slice(0, 60);
}

async function loadCreature(match) {
  const index = await fetchData("data/bestiary/index.json");
  const readSource = async (source) => {
    const file = index[source];
    if (!/^bestiary-[\w-]+\.json$/i.test(file ?? "")) throw new Error("Zdroj příšery není dostupný.");
    return (await fetchData(`data/bestiary/${file}`)).monster;
  };
  const canonical = decodeURIComponent(match.hash.slice(0, match.hash.lastIndexOf("_")));
  const entries = await readSource(match.source);
  const raw = entries.find(({ name }) => normalize(name) === normalize(canonical)) ??
    entries.find(({ name }) => normalize(name) === normalize(match.name));
  if (!raw) throw new Error("Záznam ve zdrojové knize chybí.");
  if (raw._copy) {
    // Applying 5etools copy modifications requires its full renderer. Avoid showing unmodified base stats.
    throw new Error("Tento odvozený statblock lze zobrazit na 5etools.");
  }
  return normalizeStatblock(raw, match.hash);
}

function plain(text, { preserveLinks = false } = {}) {
  return String(text).replace(/\{@(\w+)(?:\s+([^{}]*))?\}/g, (markup, tag, content = "") => {
    if (preserveLinks && isSpellLinkTag(tag)) return markup;
    const [value, , display] = content.split("|");
    if (tag === "hit" && /^-?\d+$/.test(value)) return signed(Number(value));
    if (tag === "dc") return `DC ${value}`;
    if (tag === "h") return "Hit: ";
    if (tag === "hom" || tag === "m") return "Miss: ";
    if (["atk", "atkr", "actSave", "actSaveSuccess", "actSaveFail"].includes(tag)) return "";
    return display || value;
  });
}

const plainDescription = (text) => plain(text, { preserveLinks: true });

function entryLines(entry) {
  if (typeof entry === "string") return [entry];
  if (Array.isArray(entry)) return entry.flatMap(entryLines);
  if (!entry || typeof entry !== "object") return [];
  if (entry.type === "link" && typeof entry.href?.url === "string") {
    return [`{@link ${entry.text ?? entry.href.url}|${entry.href.url}}`];
  }
  const lines = [
    ...entryLines(entry.headerEntries), ...entryLines(entry.entries ?? entry.entry),
    ...entryLines(entry.items), ...entryLines(entry.footerEntries)
  ];
  return entry.name && lines.length ? [`${entry.name}. ${lines[0]}`, ...lines.slice(1)] : lines;
}

function actionRolls(name, lines) {
  const rolls = new Map();
  for (const line of lines) {
    for (const [, tag, value] of line.matchAll(/\{@(hit|damage|dice|scaledamage|scaledice)\s+([^{}|]+)(?:\|[^{}]*)?\}/g)) {
      const formula = tag === "hit" ? `1d20${signed(Number(value))}` : value.replace(/\s/g, "");
      try {
        parseDiceFormula(formula);
        const label = `${name} · ${tag === "hit" ? "zásah" : /damage$/.test(tag) ? "zranění" : "hod"}`;
        rolls.set(`${label}:${formula}`, { label, formula });
      } catch {
        // Unsupported notation stays in the description.
      }
    }
  }
  return [...rolls.values()];
}

function actionTypes(lines) {
  const text = lines.join(" ");
  const tags = [...text.matchAll(/\{@(?:atk|atkr)\s+([^}]+)\}/gi)]
    .flatMap((match) => match[1].toLowerCase().split(/[,\s]+/));
  const types = [];
  if (tags.some((tag) => /^m[ws]?$/.test(tag)) || /\bmelee\b|\breach\s+\d|na blízko/i.test(text)) types.push("melee");
  if (tags.some((tag) => /^r[ws]?$/.test(tag)) || /\branged\b|\brange\s+\d|na dálku/i.test(text)) types.push("ranged");
  return types;
}

const isHigherSlotLine = (line) => /(?:at higher levels|using a higher.level spell slot|(?:spell )?slot levels? above|(?:spell )?slot of \d+(?:st|nd|rd|th)? level or higher)/i.test(plain(line));

function higherSlotRules(lines, level) {
  if (!Number.isInteger(level) || level < 1 || level >= 9 || !lines.length) return undefined;
  const text = lines.map(plain).join(" ");
  const tagged = lines.join(" ").match(/\{@scale(?:dice|damage)\s+([^|{}]+)\|([\d,\s–-]+)\|([^|{}]+)(?:\|[^{}]*)?\}/i);
  const perSlot = text.match(/\bby\s+(?:an additional\s+)?(\d*d\d+)(?:\s+\w+){0,3}\s+for (?:each|every) (?:spell )?slot level above\s+(\d+)/i);
  const rules = { above: level, text };
  if (tagged) {
    const levels = [...new Set(tagged[2].split(",").flatMap((part) => {
      const range = part.trim().match(/^([1-9])(?:\s*[-–]\s*([1-9]))?$/);
      if (!range) return [];
      const first = Number(range[1]);
      const last = Number(range[2] ?? range[1]);
      return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);
    }))].sort((a, b) => a - b);
    if (levels.length > 1 && levels[0] === level) {
      return { ...rules, base: tagged[1].trim(), dice: tagged[3].trim(), levels };
    }
  }
  return perSlot ? { ...rules, dice: perSlot[1], above: Number(perSlot[2]) } : rules;
}

function spellRules(spell) {
  const baseLines = entryLines(spell.entries);
  const higherLines = entryLines(spell.entriesHigherLevel);
  const text = [...baseLines, ...higherLines].map(plain).join(" ");
  const characters = {};
  if (spell.level === 0) {
    Object.assign(characters, spell.scalingLevelDice?.[0]?.scaling ?? spell.scalingLevelDice?.scaling);
    for (const match of text.matchAll(/(\d*d\d+) at (5|11|17)(?:th)? level|\b(5|11|17)\s*\((\d*d\d+)\)/gi)) {
      characters[match[2] ?? match[3]] ??= match[1] ?? match[4];
    }
    if (!characters[1] && Object.keys(characters).length) {
      characters[1] = baseLines.map(plain).join(" ").match(/\b\d*d\d+\b/i)?.[0];
    }
  }
  const slotScaling = higherSlotRules(higherLines.length ? higherLines : baseLines.filter(isHigherSlotLine), spell.level);
  const attackTypes = actionTypes(baseLines);
  const castingTime = spell.time?.find(({ unit }) => unit === "reaction")?.unit ?? spell.time?.[0]?.unit;
  if (spell.spellAttack?.includes("M") && !attackTypes.includes("melee")) attackTypes.push("melee");
  if (spell.spellAttack?.includes("R") && !attackTypes.includes("ranged")) attackTypes.push("ranged");
  return {
    spellLevel: spell.level,
    attackTypes,
    ...(typeof castingTime === "string" ? { castingTime } : {}),
    ...(slotScaling ? { slotScaling } : {}),
    ...(characters[1] ? { characterScaling: characters } : {})
  };
}

function actionEntryMetadata({ spellLevel, attackTypes, slotScaling, characterScaling, actionKind, castingTime }) {
  return {
    ...(Number.isInteger(spellLevel) ? { spellLevel } : {}),
    ...(Array.isArray(attackTypes) ? { attackTypes } : {}),
    ...(slotScaling ? { slotScaling } : {}),
    ...(characterScaling ? { characterScaling } : {}),
    ...(typeof actionKind === "string" ? { actionKind } : {}),
    ...(typeof castingTime === "string" ? { castingTime } : {})
  };
}

function groupedActionSections(sections) {
  const groups = new Map(EDIT_CATEGORIES.map(([title]) => [title, []]));
  for (const { title, entries } of sections ?? []) {
    const category = title === "Bonus" || title === "Bonusové akce" ? "Bonusové akce" :
      ACTION_SECTION_NAMES.includes(title) ? "Akce" : "Zvláštní";
    for (const entry of entries) {
      if (!entry.label?.trim() && !entry.lines.some((line) => line.trim())) continue;
      groups.get(category).push(title === category || title === "Bonus" ? entry :
        { ...entry, actionKind: entry.actionKind ?? title, label: entry.label || title });
    }
  }
  return [...groups].map(([title, entries]) => ({ title, entries })).filter(({ entries }) => entries.length);
}

function scalableDice(formula) {
  try {
    const parsed = parseDiceFormula(formula);
    if (parsed.dice.size === 1 && !parsed.dice.has(20)) return parsed;
  } catch { /* This roll cannot be scaled. */ }
}

function slotScaleRoll(rolls, rules, extraDice) {
  return rolls.find((roll) =>
    rules.base?.split(";").some((base) => base.replace(/\s/g, "") === roll.formula.replace(/\s/g, ""))) ??
    rolls.find((roll) => {
      const parsed = scalableDice(roll.formula);
      return parsed && [...extraDice.dice.keys()].some((die) => parsed.dice.has(die));
    });
}

function diceFormula(sides, count, bonus) {
  return `${count}d${sides}${bonus ? signed(bonus) : ""}`;
}

function addSlotDice(formula, increment, times) {
  if (!times) return formula;
  const { dice, bonus } = parseDiceFormula(formula);
  for (const [sides, count] of increment.dice) dice.set(sides, (dice.get(sides) ?? 0) + count * times);
  const modifier = bonus + increment.bonus * times;
  return [...dice].map(([sides, count]) => diceFormula(sides, count, 0)).join("+") + (modifier ? signed(modifier) : "");
}

function names(value) {
  if (Array.isArray(value)) return value.map(names).filter(Boolean).join(", ");
  if (value && typeof value === "object") {
    return Object.values(value).filter((part) => typeof part !== "boolean").map(names).filter(Boolean).join(" ");
  }
  return value == null ? "" : plain(value);
}

function creatureSubtitle(values) {
  const sizes = { T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan" };
  const alignment = {
    LG: "Lawful Good", NG: "Neutral Good", CG: "Chaotic Good", LN: "Lawful Neutral",
    N: "Neutral", CN: "Chaotic Neutral", LE: "Lawful Evil", NE: "Neutral Evil",
    CE: "Chaotic Evil", U: "Unaligned", A: "Any Alignment"
  };
  const capitalize = (text) => text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  const size = values.Velikost?.split(/,\s*/).map((part) => sizes[part] ?? part).join(" / ");
  const [type, tags] = (values.Typ ?? "").split(/\s+/, 2);
  const rest = tags ? values.Typ.slice(type.length).trim() : "";
  const identity = [size, type && capitalize(type) + (rest ? ` (${capitalize(rest)})` : "")].filter(Boolean).join(" ");
  const moral = values.Přesvědčení;
  return [identity, alignment[moral?.replace(/[,\s]/g, "")] ?? moral].filter(Boolean).join(", ");
}

function statIcon(label) {
  const image = document.createElement("img");
  image.className = "stat-icon";
  image.src = label === "HP" ? "icons/heart.svg" : "icons/shield.svg";
  image.alt = label;
  image.title = label;
  return image;
}

export function normalizeStatblock(raw, hash) {
  const ac = (raw.ac ?? []).map((value) =>
    typeof value === "number" ? String(value) : value.special ?? [value.ac, names(value.from)].filter(Boolean).join(" · ")
  ).join(" / ");
  const hp = raw.hp?.special ?? [raw.hp?.average, raw.hp?.formula && `(${raw.hp.formula})`].filter(Boolean).join(" ");
  const speed = Object.entries(raw.speed ?? {}).filter(([, value]) => Number.isFinite(value) || Number.isFinite(value?.number))
    .map(([type, value]) => `${type} ${value?.number ?? value} ft.${value?.condition ? ` ${plain(value.condition)}` : ""}`).join(", ");
  const modifiers = (values) => Object.entries(values ?? {}).filter(([, modifier]) => /^[+-]?\d+$/.test(String(modifier)));
  const checks = ABILITIES.filter((ability) => Number.isInteger(raw[ability])).map((ability) => ({
    label: `${ability.toUpperCase()} · test`,
    formula: `1d20${signed(Math.floor((raw[ability] - 10) / 2))}`
  }));
  const saves = ABILITIES.filter((ability) => Number.isInteger(raw[ability])).map((ability) => {
    const specific = Number(raw.save?.[ability]);
    const bonus = Number.isInteger(specific) ? specific : Math.floor((raw[ability] - 10) / 2);
    return { label: `${ability.toUpperCase()} · záchrana`, formula: `1d20${signed(bonus)}` };
  });
  const skills = modifiers(raw.skill).map(([label, bonus]) => ({ label, formula: `1d20${signed(Number(bonus))}` }));
  const sections = [];
  const rolls = [...checks, ...saves, ...skills];
  for (const [key, title] of SECTIONS) {
    if (!Array.isArray(raw[key])) continue;
    const entries = raw[key].map((entry) => {
      const label = entry.name ?? title;
      const lines = entryLines(entry.entries ?? entry);
      rolls.push(...actionRolls(label, lines));
      return { label: entry.name, lines: lines.map(plainDescription), attackTypes: actionTypes(lines) };
    });
    sections.push({ title, entries });
  }
  if (Array.isArray(raw.spellcasting)) {
    const entries = raw.spellcasting.map((entry) => ({
      label: entry.name,
      lines: [
        ...entryLines(entry.headerEntries).map(plain),
        ...["constant", "will", "daily", "spells"].filter((key) => entry[key]).map((key) => `${key}: ${names(entry[key])}`),
        ...entryLines(entry.footerEntries).map(plain)
      ]
    }));
    sections.push({ title: "Sesílání kouzel", entries });
  }
  return {
    id: `5etools:${hash}`, name: raw.name, source: raw.source, hash,
    stats: Object.fromEntries(ABILITIES.map((key) => [key, raw[key]])),
    facts: [
      ["Typ", names(raw.type)], ["Velikost", names(raw.size)], ["Přesvědčení", names(raw.alignment)],
      ["AC", plain(ac)], ["HP", plain(hp)], ["Rychlost", speed],
      ["Záchrany", modifiers(raw.save).map(([key, value]) => `${key.toUpperCase()} ${value}`).join(", ")],
      ["Dovednosti", modifiers(raw.skill).map(([key, value]) => `${key} ${value}`).join(", ")],
      ["Zranitelnosti", names(raw.vulnerable)], ["Odolnosti", names(raw.resist)],
      ["Imunity", names(raw.immune)], ["Imunity vůči stavům", names(raw.conditionImmune)],
      ["Smysly", [names(raw.senses), raw.passive != null ? `pasivní Vnímání ${raw.passive}` : ""].filter(Boolean).join(", ")],
      ["Jazyky", names(raw.languages)], ["CR", names(raw.cr?.cr ?? raw.cr)],
      ["Bonus zdatnosti", names(raw.pb)], ["Bonus iniciativy", names(raw.initiative?.bonus ?? raw.initiative)],
      [LEVEL_FACT, names(raw.level)],
      ["Výbava", names(raw.gear ?? raw.equipment)],
      ["Zdroj", [raw.source, raw.page && `str. ${raw.page}`].filter(Boolean).join(", ")]
    ].filter(([, value]) => value),
    sections: groupedActionSections(sections), rolls
  };
}

export function fromAlmanac(raw) {
  if (typeof raw?.name !== "string" || !raw.name.trim() || !raw.stats ||
    !raw.hp || !raw.armor_class) throw new Error("Soubor neobsahuje statblock D&D 5e z Almanacu.");
  const entries = [
    ["special_abilities", "trait"], ["actions", "action"], ["bonus_actions", "bonus"],
    ["reactions", "reaction"], ["legendary_actions", "legendary"],
    ["mythic_actions", "mythic"], ["lair_actions", "lairActions"]
  ];
  const sections = Object.fromEntries(entries.map(([source, destination]) => [
    destination, (Array.isArray(raw[source]) ? raw[source] : []).map((action) => ({
      name: action.name, entries: [action.desc ?? ""]
    }))
  ]));
  const statblock = normalizeStatblock({
    name: raw.name, type: { type: raw.type, tags: [raw.subtype].filter(Boolean) },
    size: raw.size, alignment: raw.alignment,
    ac: [{ ac: raw.armor_class.value, from: raw.armor_class.special ? [raw.armor_class.special] : [] }],
    hp: { average: raw.hp.value, formula: raw.hp.hit_dice }, speed: raw.speed,
    ...Object.fromEntries(ABILITIES.map((key, index) => [key, raw.stats[ALMANAC_STATS[index]]])),
    save: Object.fromEntries(ABILITIES.map((key, index) => [key, raw.saving_throws?.[`${ALMANAC_STATS[index]}_save`]])),
    skill: Object.fromEntries(Object.entries(raw.skills ?? {}).map(([key, value]) => [key.replaceAll("_", " "), value])),
    vulnerable: raw.damage_vulnerabilities, resist: raw.damage_resistances,
    immune: raw.damage_immunities, conditionImmune: raw.condition_immunities,
    senses: raw.senses, languages: raw.languages, cr: raw.challenge_rating ?? raw.cr,
    pb: raw.proficiency_bonus, initiative: raw.initiative, equipment: raw.equipment, ...sections
  });
  const slug = typeof raw.slug === "string" && /^[\w-]{1,160}$/.test(raw.slug) ? raw.slug : "";
  statblock.id = `almanac:${slug || createId()}`;
  statblock.source = raw.source ? `Almanac · ${raw.source}` : "Almanac";
  statblock.facts.push(["Zdroj", statblock.source]);
  statblock.almanacSlug = slug;
  if (Array.isArray(raw.spells) && raw.spells.length) {
    statblock.sections.push({ title: "Sesílání kouzel",
      entries: raw.spells.map((spell) => ({ label: spell.name, lines: [names(spell.desc ?? spell)] })) });
  }
  if (Number.isFinite(raw.initiative)) statblock.initiativeBonus = raw.initiative;
  for (const [source] of entries) {
    for (const action of Array.isArray(raw[source]) ? raw[source] : []) {
      if (Number.isInteger(action.attack_bonus)) {
        statblock.rolls.push({ label: `${action.name} · zásah`, formula: `1d20${signed(action.attack_bonus)}` });
      }
      const notation = action.damage_dice;
      if (typeof notation === "string") {
        const formula = notation.replace(/\s/g, "");
        try {
          parseDiceFormula(formula);
          statblock.rolls.push({ label: `${action.name} · zranění`, formula });
        } catch { /* The description retains unsupported dice notation. */ }
      }
    }
  }
  return { ...statblock, sections: groupedActionSections(statblock.sections) };
}

function factNumber(value) {
  const match = String(value ?? "").match(/^\s*(\d+)(?!\d)/);
  return match ? Number(match[1]) : undefined;
}

export function toGrimoireMetadata(creature, previous = {}) {
  const facts = Object.fromEntries(creature.facts);
  const maxHp = factNumber(facts.HP) ?? previous.maxHp ?? 0;
  const hp = Number.isFinite(previous.hp) && previous.maxHp > 0 && previous.hp !== previous.maxHp
    ? Math.min(previous.hp, maxHp + Math.max(0, previous.stats?.tempHp ?? 0)) : maxHp;
  const dexterity = creature.stats?.dex;
  return {
    hpTrackerActive: true, hpOnMap: false, acOnMap: false, hpBar: false,
    initiative: 0, playerMap: { hp: false, ac: false },
    ...previous, hp, maxHp, armorClass: factNumber(facts.AC) ?? previous.armorClass ?? 0,
    sheet: !creature.customized ? creature.almanacSlug || "" : "", ruleset: "e5",
    stats: {
      ...previous.stats,
      initiativeBonus: creature.initiativeBonus ?? (Number.isFinite(dexterity)
        ? Math.floor((dexterity - 10) / 2) : previous.stats?.initiativeBonus ?? 0),
      initial: false
    }
  };
}

async function fromGrimoireToken(token, entries) {
  const tracker = token.metadata?.[GMG_DATA];
  const linked = token.metadata?.[TOKEN_STATBLOCK];
  let creature = linked?.name && Array.isArray(linked.facts) && Array.isArray(linked.rolls) ? linked : undefined;
  const slug = tracker?.ruleset !== "pf" && /^[\w-]{1,160}$/.test(tracker?.sheet ?? "") ? tracker.sheet : "";
  if (slug && creature?.almanacSlug !== slug) {
    const saved = entries.find((entry) => entry.almanacSlug === slug && !entry.customized);
    if (saved) creature = saved;
    else {
      try {
        const response = await fetch(ALMANAC_API + encodeURIComponent(slug), { signal: timeoutSignal(6000) });
        if (response.ok) creature = fromAlmanac(await response.json());
      } catch {
        // A private or unavailable sheet still exposes the tracker values stored on the token.
      }
    }
  }
  if (!tracker) return { creature, partial: false };
  const partial = !creature && Boolean(slug);
  creature ??= {
    ...normalizeStatblock({ name: token.name?.trim() || "Token" }),
    id: slug ? `almanac:${slug}` : `token:${token.id}`, source: "GM Grimoire", almanacSlug: slug
  };
  const facts = new Map(creature.facts);
  if (Number.isFinite(tracker.maxHp)) {
    const dice = facts.get("HP")?.match(/\s\([^)]*\)$/)?.[0] ?? "";
    facts.set("HP", `${tracker.maxHp}${dice}`);
  }
  if (Number.isFinite(tracker.hp)) facts.set("Aktuální HP", String(tracker.hp));
  if (Number.isFinite(tracker.armorClass)) facts.set("AC", String(tracker.armorClass));
  return { creature: { ...creature, facts: [...facts], initiativeBonus: tracker.stats?.initiativeBonus ?? creature.initiativeBonus }, partial };
}

function rollLabel(label) {
  return label.replace(/\s*,\s*/g, " · ");
}

function displayedRoll(label) {
  return label.replaceAll(" · ", ", ");
}

function sectionAccent(title) {
  if (title === "Akce") return "stat-heading-actions";
  if (title.includes("Vlastnosti")) return "stat-heading-traits";
  if (title.startsWith("Bonus")) return "stat-heading-bonus";
  return "";
}

function readRollLines(value, prefix = "") {
  return value.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const spacer = line.trim();
    if (/^-+$/.test(spacer)) return { label: prefix + spacer, formula: "" };
    const separator = line.indexOf("=");
    const label = rollLabel(line.slice(0, separator).trim());
    const formula = line.slice(separator + 1).replace(/\s/g, "");
    if (separator <= 0 || !label) throw new Error("Každý hod zapiš ve formátu Název = 1d20+5.");
    parseDiceFormula(formula);
    return { label: prefix + label, formula };
  });
}

function formatRollLine(label, formula) {
  return formula ? `${displayedRoll(label)} = ${formula}` : displayedRoll(label);
}

function numberPairs(text) {
  return [...String(text ?? "").matchAll(/(?:^|[,;])\s*([^,;]+?)\s+([+-]?\d+)\s*(?=[,;]|$)/g)]
    .map(([, label, bonus]) => [label.trim(), Number(bonus)]);
}

function bonusValue(formula) {
  if (/^[+-]?\d+$/.test(formula)) return Number(formula);
  try { return parseDiceFormula(formula).bonus; } catch { return undefined; }
}

function listedStandardBonuses(facts) {
  const listed = new Map();
  for (const [label, bonus] of numberPairs(facts.get("Dovednosti"))) {
    const definition = standardBonus(label);
    if (definition?.kind === "skill") listed.set(definition.key, { label, bonus });
  }
  for (const [label, bonus] of numberPairs(facts.get("Záchrany"))) {
    const definition = standardBonus(`${label} · záchrana`);
    if (definition?.kind === "save") listed.set(definition.key, { label, bonus });
  }
  return listed;
}

function updateModifierRolls(rolls, facts) {
  const updated = [...rolls];
  for (const [label, bonus] of numberPairs(facts.get("Dovednosti"))) {
    const index = updated.findIndex((entry) => entry.label.toLowerCase() === label.toLowerCase());
    const roll = { label, formula: `1d20${signed(bonus)}` };
    if (index < 0) updated.push(roll);
    else updated[index] = { ...updated[index], ...roll };
  }
  for (const [label, bonus] of numberPairs(facts.get("Záchrany"))) {
    if (!ABILITIES.includes(label.toLowerCase())) continue;
    const key = `${label.toUpperCase()} · záchrana`;
    const index = updated.findIndex((entry) => entry.label === key);
    const roll = { label: key, formula: `1d20${signed(bonus)}` };
    if (index < 0) updated.push(roll);
    else updated[index] = { ...updated[index], ...roll };
  }
  return updated;
}

export function customStatblock(form, spells = []) {
  const name = String(form.get("name") ?? "").trim();
  if (!name) throw new Error("Zadej název příšery.");
  const stats = Object.fromEntries(ABILITIES.map((key) => [key, Number(form.get(key))]));
  const ac = Number(form.get("ac"));
  const hp = Number(form.get("hp"));
  if (Object.values(stats).some((value) => !Number.isInteger(value) || value < 1 || value > 30) ||
    !Number.isInteger(ac) || ac < 0 || ac > 99 || !Number.isInteger(hp) || hp < 1 || hp > 99999) {
    throw new Error("Zkontroluj AC, HP a hodnoty vlastností.");
  }
  const description = String(form.get("description") ?? "").trim();
  const creature = normalizeStatblock({ name, ac: [ac], hp: { average: hp }, ...stats });
  creature.id = `custom:${createId()}`;
  creature.facts.push(["Rychlost", String(form.get("speed") ?? "")], ["Zdroj", "Vlastní příšera"]);
  const facts = new Map(creature.facts);
  for (const label of CREATE_FACTS) {
    const value = String(form.get(label) ?? "").trim();
    if (value) facts.set(label, value);
  }
  creature.facts = [...facts];
  const initiative = String(facts.get("Bonus iniciativy") ?? "").trim();
  if (/^[+-]?\d+$/.test(initiative)) creature.initiativeBonus = Number(initiative);
  creature.rolls = updateModifierRolls(creature.rolls, facts);
  if (description) creature.sections.push({ title: "Vlastnosti a akce", entries: [{ lines: [description] }] });
  for (const [, title] of SECTIONS) {
    const text = String(form.get(`section:${title}`) ?? "").trim();
    if (text) creature.sections.push({ title, entries: [{ lines: text.split(/\r?\n/) }] });
  }
  if (spells.length) {
    creature.sections.push({ title: "Akce", entries: spells.map(({ name, lines, level, rules }) =>
      ({ label: name, lines: lines.map(plainDescription), spellLevel: level, ...rules })) });
    for (const spell of spells) creature.rolls.push(...actionRolls(spell.name, spell.baseLines ?? spell.lines));
  }
  creature.rolls.unshift(...readRollLines(String(form.get("rolls") ?? "")));
  return creature;
}

function button(parent, label, action) {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = label;
  control.addEventListener("click", action);
  parent.append(control);
  return control;
}

function setupSpellPicker(parent, { addId, initial = [], onAdd } = {}) {
  const selected = new Map(initial.map((spell) => [spell.hash, spell]));
  const query = document.createElement("input");
  query.type = "search";
  query.placeholder = "Např. Fire Bolt";
  query.setAttribute("aria-label", "Hledat kouzlo na 5etools");
  const matches = document.createElement("select");
  matches.setAttribute("aria-label", "Výsledky hledání kouzel");
  const selectedName = document.createElement("output");
  selectedName.className = "spell-match-full";
  const updateSelectedName = () => {
    selectedName.textContent = matches.selectedOptions[0]?.textContent ?? "";
    matches.title = selectedName.textContent;
  };
  matches.addEventListener("change", updateSelectedName);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const list = document.createElement("ul");
  const render = () => {
    list.replaceChildren();
    for (const [hash, spell] of selected) {
      const row = document.createElement("li");
      row.textContent = spell.name + " ";
      button(row, "Odebrat", () => { selected.delete(hash); render(); });
      list.append(row);
    }
  };
  parent.append(query);
  let candidates = [];
  let request = 0;
  const search = async () => {
    const current = ++request;
    if (!normalize(query.value)) {
      candidates = [];
      matches.replaceChildren();
      updateSelectedName();
      add.disabled = true;
      status.textContent = "";
      return;
    }
    status.textContent = "Hledám kouzlo…";
    add.disabled = true;
    try {
      const results = await searchSpells(query.value);
      if (current !== request) return;
      candidates = results.slice(0, 40);
      matches.replaceChildren();
      for (const { spell, hash, sourceLabel } of candidates) {
        const option = document.createElement("option");
        option.textContent = `${spell.name} · ${sourceLabel}`;
        option.value = hash;
        matches.append(option);
      }
      updateSelectedName();
      add.disabled = !candidates.length;
      status.textContent = candidates.length ? "" : "Kouzlo nebylo nalezeno.";
    } catch (error) {
      if (current !== request) return;
      candidates = [];
      matches.replaceChildren();
      updateSelectedName();
      status.textContent = "Katalog kouzel se nepodařilo načíst.";
    }
  };
  button(parent, "Hledat kouzlo", search);
  query.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); search(); }
  });
  parent.append(matches, selectedName);
  const add = button(parent, onAdd ? "Přidat do knihovny" : "Přidat kouzlo do akcí", () => {
    const entry = candidates[matches.selectedIndex];
    if (!entry || selected.has(entry.hash)) return;
    const { spell, hash } = entry;
    const baseLines = entryLines(spell.entries);
    const item = { hash, name: spell.name, level: spell.level, rules: spellRules(spell), baseLines,
      lines: [...baseLines, ...entryLines(spell.entriesHigherLevel), `https://5e.tools/spells.html#${hash}`] };
    if (onAdd) onAdd(item);
    else selected.set(hash, item);
    status.textContent = "";
    render();
  });
  if (addId) add.id = addId;
  add.disabled = true;
  parent.append(status);
  if (!onAdd) parent.append(list);
  render();
  return { values: () => [...selected.values()], reset() { selected.clear(); render(); } };
}

export function readCreatureImport(raw) {
  if (!raw || typeof raw.id !== "string" || !raw.id || typeof raw.name !== "string" || !raw.name.trim() ||
    !raw.stats || typeof raw.stats !== "object" || Array.isArray(raw.stats) ||
    !Array.isArray(raw.facts) || !raw.facts.every((fact) =>
      Array.isArray(fact) && fact.length === 2 && fact.every((value) => typeof value === "string")) ||
    !Array.isArray(raw.sections) || !raw.sections.every((section) =>
      typeof section?.title === "string" && Array.isArray(section.entries) &&
      section.entries.every((entry) => entry && (entry.label == null || typeof entry.label === "string") &&
        Array.isArray(entry.lines) && entry.lines.every((line) => typeof line === "string"))) ||
    !Array.isArray(raw.rolls) || !raw.rolls.every((roll) =>
      typeof roll?.label === "string" && typeof roll.formula === "string")) {
    throw new Error("Soubor neobsahuje platný export příšery.");
  }
  const { id, name, facts, sections, rolls } = raw;
  const stats = Object.fromEntries(ABILITIES.filter((key) => Number.isInteger(raw.stats[key]))
    .map((key) => [key, raw.stats[key]]));
  const creature = { id, name, stats, facts, sections: groupedActionSections(sections), rolls };
  if (Array.isArray(raw.checkboxGroups)) creature.checkboxGroups = checkboxGroups(raw.checkboxGroups);
  if (Array.isArray(raw.visibleSpellSlots)) creature.visibleSpellSlots = visibleSpellSlots(raw);
  if (Array.isArray(raw.spellLibrary)) creature.spellLibrary = validPreparedSpells(raw.spellLibrary);
  if (Array.isArray(raw.profileOrder) && raw.profileOrder.every((label) => typeof label === "string")) {
    creature.profileOrder = raw.profileOrder;
  }
  for (const key of ["source", "hash", "almanacSlug"]) {
    if (typeof raw[key] === "string") creature[key] = raw[key];
  }
  if (raw.customized === true) creature.customized = true;
  if (Number.isFinite(raw.initiativeBonus)) creature.initiativeBonus = raw.initiativeBonus;
  return withCanonicalLevel(creature);
}

function checkboxGroups(groups) {
  return Array.isArray(groups) ? groups.filter((group) =>
    typeof group?.id === "string" && typeof group.name === "string" && group.name.trim() &&
    Number.isInteger(group.count) && group.count >= 1 && group.count <= 30) : [];
}

function visibleSpellSlots(record) {
  const levels = SPELL_SLOT_COUNTS.map((_, index) => index + 1);
  return Array.isArray(record.visibleSpellSlots) ? levels.filter((level) => record.visibleSpellSlots.includes(level)) : levels;
}

const spellLibraryKey = (playerId, creatureId) =>
  `com.custom.screenchat.preparedSpells.${JSON.stringify([playerId, creatureId])}`;

function spellEntryKey(entry) {
  const link = entry.lines.find((line) => line.startsWith("https://5e.tools/spells.html#"));
  return link ? link.split("#")[1] : Number.isInteger(entry.spellLevel) ? `custom:${entry.label}` : null;
}

function cardSpells(creature) {
  const spells = [];
  for (const section of creature.sections) {
    for (const entry of section.entries) {
      const id = spellEntryKey(entry);
      if (id) spells.push({ id, entry, section: section.title, enabled: true, fromCard: true,
        rolls: creature.rolls.filter((roll) => roll.label.startsWith(entry.label + " · ")) });
    }
  }
  return spells;
}

function validPreparedSpells(spells) {
  return Array.isArray(spells) ? spells.filter((spell) => typeof spell?.id === "string" &&
    typeof spell.entry?.label === "string" && Array.isArray(spell.entry.lines) &&
    spell.entry.lines.every((line) => typeof line === "string") &&
    Array.isArray(spell.rolls) && spell.rolls.every((roll) =>
      typeof roll?.label === "string" && typeof roll.formula === "string") &&
    typeof spell.enabled === "boolean") : [];
}

function preparedSpells(key, creature) {
  let stored;
  try { stored = JSON.parse(localStorage.getItem(key)); } catch { /* Fall back to the imported library. */ }
  stored = validPreparedSpells(stored ?? creature.spellLibrary);
  const base = cardSpells(creature);
  return [...base.map((spell) => {
    const saved = stored.find(({ id }) => id === spell.id);
    return {
      ...spell, enabled: saved?.deleted ? false : saved?.enabled ?? true,
      ...(saved?.inRotation === true && !saved.deleted ? { inRotation: true } : {}),
      ...(saved?.deleted ? { deleted: true } : {})
    };
  }), ...stored.filter((spell) => !spell.fromCard && !base.some(({ id }) => id === spell.id))];
}

function activeSpellActions(key, creature) {
  const prepared = preparedSpells(key, creature);
  const hidden = prepared.filter((spell) => spell.fromCard && !spell.enabled);
  const sections = creature.sections.map((section) => ({ ...section,
    entries: section.entries.filter((entry) => !hidden.some((spell) => spell.id === spellEntryKey(entry)))
  })).filter((section) => section.entries.length);
  const rolls = creature.rolls.filter((roll) => !hidden.some((spell) => spell.rolls.includes(roll)));
  const added = prepared.filter((spell) => !spell.fromCard && spell.enabled && !spell.deleted);
  const entryRolls = new Map(added.map(({ entry, rolls }) => [entry, rolls]));
  if (added.length) {
    const actions = sections.find(({ title }) => title === "Akce");
    const entries = added.map((spell) => spell.entry);
    if (actions) actions.entries.push(...entries);
    else sections.push({ title: "Akce", entries });
  }
  return { sections, rolls, entryRolls };
}

function spellIcon(filename, label) {
  const icon = document.createElement("img");
  icon.src = "icons/" + filename + ".svg";
  icon.className = "creature-upcast-indicator";
  icon.alt = label;
  icon.title = label;
  return icon;
}

function openAnchoredPopup(popup, anchor) {
  if (!popup.matches(":popover-open")) popup.showPopover({ source: anchor });
  const rect = anchor.getBoundingClientRect();
  const below = rect.bottom + 2;
  const fitsBelow = below + popup.offsetHeight <= window.innerHeight;
  popup.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 4))}px`;
  popup.style.top = `${Math.max(4, fitsBelow ? below : rect.top - popup.offsetHeight - 2)}px`;
}

function openSidePopup(popup, anchor, parent, extendBelow = false) {
  if (!popup.matches(":popover-open")) popup.showPopover({ source: anchor });
  const rect = anchor.getBoundingClientRect();
  const side = parent.getBoundingClientRect();
  const right = side.right + 3;
  const left = right + popup.offsetWidth <= window.innerWidth ? right : side.left - popup.offsetWidth - 3;
  const top = Math.max(4, extendBelow ? rect.top - popup.firstElementChild.offsetTop :
    Math.min(rect.top, window.innerHeight - popup.offsetHeight - 4));
  popup.style.left = `${Math.max(4, left)}px`;
  popup.style.top = `${top}px`;
  if (extendBelow) popup.style.maxHeight = `${Math.max(0, window.innerHeight - top - 4)}px`;
}

function spellTileMeta(level) {
  return level === 0 ? "Cantrip · lvl. 0" : `Kouzlo${Number.isInteger(level) ? ` · lvl. ${level}` : ""}`;
}

function showActionDetails(popup, title, body, label, lines, anchor) {
  title.textContent = label;
  body.replaceChildren(...(lines.length ? lines : ["Bez dalšího popisu."]).map((line) => {
    const paragraph = document.createElement("p");
    appendSpellText(paragraph, line, plain);
    return paragraph;
  }));
  openAnchoredPopup(popup, anchor);
}

export function initSpellLibrary(OBR, creatureId, snapshot, params = new URLSearchParams()) {
  const key = spellLibraryKey(OBR.player.id, creatureId);
  const creatureKey = libraryKey(OBR.player.id);
  const container = get("spell-library-tiles");
  const status = get("spell-library-status");
  const currentCreature = () => readLibrary(creatureKey).find(({ id }) => id === creatureId) ?? snapshot;
  if (!currentCreature()) {
    showStatus(status, "Příšera nebyla nalezena.");
    return;
  }
  get("spell-library-creature").textContent = currentCreature().name;
  let descending = params.get("sort") === "desc";
  const filterButton = get("spell-library-filter");
  const filterMenu = get("spell-library-filter-menu");
  const filterLevel = get("spell-library-filter-level");
  const filterLevels = get("spell-library-filter-levels");
  const details = get("spell-library-details");
  const rotationSummary = get("spell-library-rotation-summary");
  const filterLabels = { action: "Akce", bonus: "Bonus", reaction: "Reakce" };
  for (let level = 0; level <= 9; level++) filterLabels[`lvl:${level}`] = level === 0 ? "Cantrip" : `LVL ${level}`;
  let filter = Object.prototype.hasOwnProperty.call(filterLabels, params.get("castingFilter")) ? params.get("castingFilter") : "";
  let filterTimer;
  const updateRotationSummary = () => {
    const counts = new Map();
    let total = 0;
    for (const tile of container.children) {
      if (tile.dataset.inRotation !== "true") continue;
      const value = tile.dataset.spellLevel;
      const level = /^[0-9]$/.test(value) ? Number(value) : 10;
      counts.set(level, (counts.get(level) ?? 0) + 1);
      total++;
    }
    const entries = [...counts].sort(([a], [b]) => a - b).map(([level, count]) =>
      `LVL ${level === 10 ? "?" : level}: ${count}`);
    entries.push(`Celkem: ${total}`);
    rotationSummary.replaceChildren(...entries.map((text) => {
      const item = document.createElement("span");
      item.textContent = text;
      return item;
    }));
  };
  const closeFilter = () => {
    showFilterLevels(false);
    if (filterMenu.matches(":popover-open")) filterMenu.hidePopover();
  };
  const showFilterLevels = (shown) => {
    if (shown) openSidePopup(filterLevels, filterLevel, filterMenu, true);
    else if (filterLevels.matches(":popover-open")) filterLevels.hidePopover();
    filterLevel.setAttribute("aria-expanded", String(shown));
  };
  const applyFilter = () => {
    filterButton.setAttribute("aria-pressed", String(Boolean(filter)));
    filterButton.title = filter ? `Aktivní filtr · ${filterLabels[filter]}` : "Filtr kouzel";
    for (const tile of container.children) {
      tile.hidden = Boolean(filter && (filter.startsWith("lvl:") ?
        tile.dataset.spellLevel !== filter.slice(4) : tile.dataset.castingTime !== filter));
    }
    for (const option of filterMenu.querySelectorAll("[data-casting-time], [data-filter]")) {
      option.setAttribute("aria-pressed", String((option.dataset.filter ?? option.dataset.castingTime) === filter));
    }
    filterLevel.setAttribute("aria-pressed", String(filter.startsWith("lvl:")));
    get("spell-library-filter-empty").hidden = !filter || [...container.children].some((tile) => !tile.hidden);
  };
  const setFilter = (value) => {
    filter = value;
    applyFilter();
    closeFilter();
  };
  const openFilter = () => {
    clearTimeout(filterTimer);
    if (!filterMenu.matches(":popover-open")) showFilterLevels(false);
    openAnchoredPopup(filterMenu, filterButton);
  };
  const scheduleFilterClose = () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(closeFilter, 220);
  };
  filterButton.addEventListener("pointerenter", openFilter);
  filterButton.addEventListener("pointerleave", scheduleFilterClose);
  filterButton.addEventListener("click", openFilter);
  filterMenu.addEventListener("pointerenter", () => clearTimeout(filterTimer));
  filterMenu.addEventListener("pointerleave", scheduleFilterClose);
  filterLevels.addEventListener("pointerenter", () => clearTimeout(filterTimer));
  filterLevels.addEventListener("pointerleave", scheduleFilterClose);
  filterMenu.addEventListener("beforetoggle", (event) => {
    if (event.newState === "closed") showFilterLevels(false);
  });
  for (let level = 0; level <= 9; level++) {
    const value = `lvl:${level}`;
    const option = button(filterLevels, filterLabels[value], () => setFilter(value));
    option.dataset.filter = value;
  }
  for (const option of filterMenu.querySelectorAll(":scope > button")) {
    option.addEventListener("pointerenter", () => showFilterLevels(option === filterLevel));
    option.addEventListener("focus", () => showFilterLevels(option === filterLevel));
    option.addEventListener("click", () => {
      if (option === filterLevel) showFilterLevels(true);
      else setFilter(option.dataset.castingTime);
    });
  }
  for (const element of [filterButton, filterMenu]) element.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    setFilter("");
  });
  const write = (spells) => {
    localStorage.setItem(key, JSON.stringify(spells));
    render();
  };
  const addSpell = (spell) => {
    const spells = preparedSpells(key, currentCreature());
    if (spells.some(({ id, deleted }) => id === spell.id && !deleted)) {
      showStatus(status, "Kouzlo již je v knihovně.");
      return;
    }
    write([...spells.filter(({ id }) => id !== spell.id), { ...spell, enabled: false }]);
    showStatus(status, "");
  };
  const render = () => {
    const spells = preparedSpells(key, currentCreature()).filter((spell) => !spell.deleted);
    spells.sort((a, b) => a.entry.label.localeCompare(b.entry.label, "cs") * (descending ? -1 : 1));
    container.replaceChildren();
    for (const spell of spells) {
      const tile = document.createElement("section");
      tile.className = "creature-action-tile library-spell";
      tile.classList.toggle("library-spell-active", spell.enabled);
      tile.dataset.inRotation = String(spell.inRotation === true);
      const heading = document.createElement("div");
      heading.className = "creature-action-heading library-spell-heading";
      const title = document.createElement("h3");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = spell.enabled;
      box.setAttribute("aria-label", spell.entry.label);
      box.addEventListener("change", () => {
        write(preparedSpells(key, currentCreature()).map((item) =>
          item.id === spell.id ? { ...item, enabled: box.checked } : item));
      });
      const name = button(title, spell.entry.label, () => {
        showActionDetails(details, get("spell-library-detail-title"), get("spell-library-detail-description"),
          spell.entry.label, spell.entry.lines, name);
      });
      name.className = "creature-action-open";
      name.setAttribute("aria-label", `Podrobnosti · ${spell.entry.label}`);
      name.setAttribute("aria-controls", details.id);
      heading.append(title, box);
      const meta = document.createElement("p");
      meta.className = "creature-action-meta";
      const controls = document.createElement("span");
      controls.className = "creature-level-controls";
      const footer = document.createElement("div");
      footer.className = "library-spell-footer";
      const buttons = document.createElement("div");
      buttons.className = "library-spell-buttons";
      const remove = button(buttons, "", () => {
        try {
          const spells = preparedSpells(key, currentCreature());
          write(spells.flatMap((item) => item.id !== spell.id ? [item] :
            item.fromCard ? [{ ...item, enabled: false, inRotation: false, deleted: true }] : []));
          showStatus(status, "");
        } catch (error) {
          console.error(error);
          showStatus(status, "Kouzlo se nepodařilo smazat.");
        }
      });
      remove.className = "icon-button library-spell-remove";
      remove.title = `Smazat kouzlo · ${spell.entry.label}`;
      remove.setAttribute("aria-label", remove.title);
      const trash = document.createElement("span");
      trash.className = "trash-icon";
      trash.setAttribute("aria-hidden", "true");
      remove.append(trash);
      const rotation = button(buttons, "", () => {
        try {
          write(preparedSpells(key, currentCreature()).map((item) =>
            item.id === spell.id ? { ...item, inRotation: item.inRotation !== true } : item));
          showStatus(status, "");
        } catch (error) {
          console.error(error);
          showStatus(status, "Rotaci kouzla se nepodařilo uložit.");
        }
      });
      rotation.className = "icon-button library-spell-rotation";
      rotation.setAttribute("aria-pressed", tile.dataset.inRotation);
      rotation.setAttribute("aria-label", `Rotace kouzla · ${spell.entry.label}`);
      rotation.title = spell.inRotation ? "Odebrat z rotace" : "Přidat do rotace";
      rotation.append(spellIcon("refresh-cw", ""));
      footer.append(buttons, controls);
      const indicators = (rules) => {
        const category = spell.entry.actionKind ?? spell.section;
        tile.dataset.castingTime = rules.castingTime ?? (category === "Reakce" ? "reaction" :
          category === "Bonusové akce" || category === "Bonus" ? "bonus" : "action");
        tile.dataset.spellLevel = Number.isInteger(rules.spellLevel) ? String(rules.spellLevel) : "";
        meta.textContent = spellTileMeta(rules.spellLevel);
        controls.replaceChildren();
        if (tile.dataset.castingTime === "reaction") controls.append(spellIcon("iteration-cw", "Reakce"));
        if (rules.slotScaling && rules.spellLevel > 0 && rules.spellLevel < 9) {
          let extraDice;
          try { if (rules.slotScaling.dice) extraDice = parseDiceFormula(rules.slotScaling.dice); } catch { /* Text-only rule. */ }
          if (extraDice && slotScaleRoll(spell.rolls, rules.slotScaling, extraDice)) {
            for (const direction of ["↑", "↓"]) {
              const arrow = document.createElement("span");
              arrow.className = "creature-level-indicator";
              arrow.textContent = direction;
              arrow.title = "Lze zvýšit úroveň kouzla";
              controls.append(arrow);
            }
          } else controls.append(spellIcon("sparkles", "Lze seslat ve vyšším slotu"));
        }
        controls.hidden = !controls.childElementCount;
      };
      indicators(spell.entry);
      const link = spell.entry.lines.find((line) => line.startsWith("https://5e.tools/spells.html#"));
      if (link && (!spell.entry.castingTime || !Number.isInteger(spell.entry.spellLevel))) {
        const hash = link.split("#")[1];
        loadSpell(hash.split("_").slice(-1)[0], hash, spell.entry.label).then((record) => {
          if (tile.isConnected) {
            indicators({ ...spell.entry, ...spellRules(record) });
            applyFilter();
            updateRotationSummary();
          }
        }).catch(console.error);
      }
      tile.append(heading, meta, footer);
      container.append(tile);
    }
    applyFilter();
    updateRotationSummary();
  };
  setupSpellPicker(get("spell-library-search"), { onAdd: (spell) => addSpell({
    id: spell.hash, entry: { label: spell.name, lines: spell.lines.map(plainDescription), ...spell.rules },
    rolls: actionRolls(spell.name, spell.baseLines)
  }) });
  get("spell-library-az").addEventListener("click", () => { descending = false; render(); });
  get("spell-library-za").addEventListener("click", () => { descending = true; render(); });
  get("spell-library-custom").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const form = new FormData(event.currentTarget);
      const label = String(form.get("name")).trim();
      const level = Number(form.get("level"));
      const lines = String(form.get("description")).split(/\r?\n/).filter((line) => line.trim());
      if (!label || !Number.isInteger(level) || level < 0 || level > 9) throw new Error("Zkontroluj název a úroveň kouzla.");
      addSpell({ id: `custom:${label}`, entry: { label, lines, ...spellRules({ level, entries: lines,
        time: [{ unit: form.get("castingTime") }] }) }, rolls: readRollLines(String(form.get("rolls")), label + " · ") });
    } catch (error) { showStatus(status, error.message); }
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === creatureKey || event.key === null) render();
  });
  render();
  return () => ({ castingFilter: filter, sort: descending ? "desc" : "asc" });
}

export function initBestiary(OBR, openWindow, { mobile = false } = {}) {
  const key = libraryKey(OBR.player.id);
  const status = get("bestiary-status");
  const open = (draft) => {
    showStatus(status, "");
    openWindow(draft).catch((error) => {
      console.error(error);
      showStatus(status, "Okno bestiáře se nepodařilo otevřít.");
    });
  };
  const library = get("bestiary-library");
  if (!mobile) {
    get("bestiary-tab-panel").classList.add("desktop-bestiary");
    const oldForm = get("bestiary-create").closest("details");
    const launch = button(oldForm.parentElement, "Vytvořit vlastní příšeru", () => open({ create: "1" }));
    oldForm.before(launch);
    oldForm.hidden = true;
    const list = document.createElement("details");
    list.open = true;
    const heading = library.previousElementSibling;
    const summary = document.createElement("summary");
    summary.textContent = heading.textContent;
    heading.replaceWith(list);
    list.append(summary, library);
  }
  const downloadCreature = (creature) => {
    const filename = creature.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").trim().slice(0, 100);
    const spellLibrary = preparedSpells(spellLibraryKey(OBR.player.id, creature.id), creature);
    const record = spellLibrary.length ? { ...creature, spellLibrary } : creature;
    const blob = new Blob([JSON.stringify(record, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${filename}-statblock.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const refresh = () => {
    const saved = readLibrary(key);
    library.replaceChildren();
    for (const creature of saved) {
      const item = document.createElement("li");
      const entry = button(item, creature.name + (creature.source ? ` · ${creature.source}` : ""), () => open({ creature: creature.id }));
      if (creature.customized && creature.hash) {
        const badge = document.createElement("span");
        badge.className = "creature-custom";
        badge.textContent = " custom";
        entry.append(badge);
      }
      const description = `Smazat: ${creature.name}`;
      const remove = button(item, "", () => {
        try {
          localStorage.setItem(key, JSON.stringify(readLibrary(key).filter(({ id }) => id !== creature.id)));
          refresh();
        } catch (error) {
          console.error(error);
          showStatus(status, "Příšeru se nepodařilo smazat.");
        }
      });
      remove.className = "icon-button danger-btn";
      remove.title = description;
      remove.setAttribute("aria-label", description);
      const icon = document.createElement("span");
      icon.className = "trash-icon";
      icon.setAttribute("aria-hidden", "true");
      remove.append(icon);
      const download = button(item, "", () => {
        const latest = readLibrary(key).find(({ id }) => id === creature.id);
        if (latest) downloadCreature(latest);
        else showStatus(status, "Příšera už v bestiáři není.");
      });
      download.className = "icon-button";
      download.title = `Stáhnout JSON: ${creature.name}`;
      download.setAttribute("aria-label", download.title);
      const downloadIcon = document.createElement("img");
      downloadIcon.src = "icons/download.svg";
      downloadIcon.alt = "";
      download.append(downloadIcon);
      library.append(item);
    }
  };
  const fields = get("custom-abilities");
  const extraFields = get("custom-extra-fields");
  for (const [name, multiline] of [
    ...CREATE_FACTS.map((label) => [label, false]),
    ...SECTIONS.map(([, title]) => [`section:${title}`, true])
  ]) {
    const label = document.createElement("label");
    label.className = "field";
    label.append(name.replace(/^section:/, ""));
    const input = document.createElement(multiline ? "textarea" : "input");
    input.name = name;
    if (name === "Dovednosti") input.placeholder = "stealth +6, perception +2";
    if (name === "Záchrany") input.placeholder = "STR +3, DEX +5";
    label.append(input);
    extraFields.append(label);
  }
  const spellPicker = setupSpellPicker(get("custom-spell-picker"), { addId: "custom-spell-add" });
  for (const ability of ABILITIES) {
    const label = document.createElement("label");
    label.className = "field";
    label.append(ability.toUpperCase());
    const input = document.createElement("input");
    Object.assign(input, { name: ability, type: "number", value: "10", min: "1", max: "30", required: true });
    label.append(input);
    fields.append(label);
  }
  get("bestiary-search").addEventListener("submit", (event) => {
    event.preventDefault();
    const query = get("creature-query").value.trim();
    if (query) open({ query });
  });
  const almanacFile = get("almanac-file");
  get("almanac-import").addEventListener("click", () => almanacFile.click());
  almanacFile.addEventListener("change", async () => {
    const file = almanacFile.files[0];
    almanacFile.value = "";
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const creature = typeof raw?.id === "string" && Array.isArray(raw.facts)
        ? readCreatureImport(raw) : fromAlmanac(raw);
      const saved = saveCreature(key, creature);
      refresh();
      const existing = saved ?? readLibrary(key).find((entry) => sameOriginal(entry, creature));
      if (existing) open({ creature: existing.id });
    } catch (error) {
      console.error(error);
      showStatus(status, "Statblock se nepodařilo načíst. Vyber JSON vyexportovaný z bestiáře nebo Almanacu.");
    }
  });
  get("bestiary-create").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const creature = customStatblock(new FormData(event.currentTarget), spellPicker.values());
      saveCreature(key, creature);
      refresh();
      event.currentTarget.reset();
      spellPicker.reset();
      open({ creature: creature.id });
    } catch (error) {
      showStatus(status, error.message || "Příšeru se nepodařilo uložit.");
    }
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) refresh();
  });
  refresh();
}

export async function initTokenMenus(OBR, openPicker) {
  const key = libraryKey(OBR.player.id);
  const register = (id, label, icon, action) => OBR.contextMenu.create({
    id: `com.custom.screenchat.bestiary.${id}`,
    icons: TOKEN_LAYERS.map((value) => ({
      label, icon: new URL(`icons/${icon}.svg`, location.href).href,
      filter: { every: [{ key: "layer", value }] }
    })),
    async onClick({ items }) {
      try {
        const tokens = items.filter(isToken);
        if (tokens.length) await action(tokens);
      } catch (error) {
        console.error(error);
        await OBR.notification.show("Přenos údajů tokenu se nepodařil.", "ERROR");
      }
    }
  });
  await Promise.all([
    register("readToken", "Načíst token", "download", async (items) => {
      const snapshot = readLibrary(key);
      const imported = await Promise.all(items.map((token) => fromGrimoireToken(token, snapshot)));
      const library = readLibrary(key);
      for (const [position, token] of items.entries()) {
        const { creature: linked, partial } = imported[position];
        const name = token.name?.trim() || "Token";
        const tokenId = `token:${OBR.room.id}:${token.id}`;
        let index = library.findIndex((entry) => entry.id === tokenId || (linked && sameOriginal(entry, linked)));
        if (index < 0 && !linked) index = library.findIndex((entry) => normalize(entry.name) === normalize(name));
        if (linked?.name && Array.isArray(linked.facts) && Array.isArray(linked.rolls)) {
          if (index >= 0) {
            const existing = library[index];
            library[index] = partial ? {
              ...existing,
              facts: [...new Map([...existing.facts, ...linked.facts])],
              initiativeBonus: linked.initiativeBonus ?? existing.initiativeBonus
            } : { ...linked, id: existing.id };
          }
          else library.push(linked);
        } else if (index < 0) {
          library.push({ ...normalizeStatblock({ name }), id: tokenId, source: "Token" });
        }
      }
      localStorage.setItem(key, JSON.stringify(library));
      const partial = imported.some((entry) => entry.partial);
      await OBR.notification.show(partial
        ? "Údaje tokenu jsou uložené. Nedostupnou kartu lze načíst z exportu JSON Almanacu."
        : "Vybrané tokeny jsou v bestiáři.", partial ? "INFO" : "SUCCESS");
    }),
    register("assignCreature", "Uložit do tokenu", "book", async (items) => {
      if (items.length !== 1) {
        await OBR.notification.show("Vyber jeden token.");
        return;
      }
      await OBR.player.deselect().catch(console.error);
      await openPicker(items[0].id);
    })
  ]);
}

export function initTokenPicker(OBR, tokenId, panelId) {
  const status = get("token-picker-status");
  const list = get("token-picker-list");
  const library = readLibrary(libraryKey(OBR.player.id));
  status.textContent = library.length ? "Vyber příšeru z bestiáře." : "V bestiáři zatím nejsou žádné příšery.";
  get("token-picker-close").addEventListener("click", () => OBR.popover.close(panelId).catch(console.error));
  for (const creature of library) {
    const item = document.createElement("li");
    const select = button(item, creature.name, async () => {
      select.disabled = true;
      try {
        const tokens = await OBR.scene.items.getItems([tokenId]);
        const token = tokens.find(isToken);
        if (!token) throw new Error("Token v aktuální scéně chybí.");
        await OBR.scene.items.updateItems([token], ([item]) => {
          item.metadata[TOKEN_STATBLOCK] = creature;
          item.metadata[GMG_DATA] = toGrimoireMetadata(creature, item.metadata[GMG_DATA]);
        });
        await OBR.notification.show(`Přiřazeno: ${creature.name}`, "SUCCESS");
        await OBR.popover.close(panelId);
      } catch (error) {
        console.error(error);
        status.textContent = "Příšeru se nepodařilo přiřadit k tokenu.";
        select.disabled = false;
      }
    });
    list.append(item);
  }
  OBR.viewport.getHeight().then(async (viewportHeight) => {
    const available = Math.max(30, Math.min(20 * 30, viewportHeight - 130));
    const listHeight = Math.min(library.length * 30, available);
    list.style.maxHeight = `${available}px`;
    if (!get("token-picker-content").hidden) await OBR.popover.setHeight(panelId, 100 + listHeight);
  }).catch(console.error);
}

export function creatureRoll(formula, extraBonus, mode, random = crypto) {
  const parsed = parseDiceFormula(formula);
  if (!Number.isSafeInteger(extraBonus) || Math.abs(extraBonus) > 999999) {
    throw new Error("Zadej platný celočíselný bonus.");
  }
  parsed.bonus += extraBonus;
  if (mode && parsed.dice.get(20) === 1) parsed.dice.set(20, 2);
  return rollDice(parsed, mode, random);
}

function saveEditedCreature(key, original, updated) {
  const library = readLibrary(key);
  const index = library.findIndex(({ id }) => id === original.id);
  if (index < 0) throw new Error("Příšera už v bestiáři není.");
  if (JSON.stringify(library[index]) !== JSON.stringify(original)) {
    throw new Error("Příšera byla změněna v jiném okně. Otevři úpravy znovu.");
  }
  if (updated?.id !== original.id || !Array.isArray(updated.facts) || !Array.isArray(updated.rolls) ||
    !Array.isArray(updated.sections) || typeof updated.name !== "string" || !updated.name.trim()) {
    throw new Error("Úpravy statblocku nejsou platné.");
  }
  if ((updated.hash || updated.almanacSlug) && JSON.stringify(updated) !== JSON.stringify(original)) updated.customized = true;
  library[index] = updated;
  localStorage.setItem(key, JSON.stringify(library));
}

const EDITOR_CHANNEL = "screenchat-bestiary-editor";

function openBrowserEditor(params, initial, save, onSaved) {
  const token = createId();
  const url = new URL(location.href);
  url.search = new URLSearchParams({ mode: "bestiary", standalone: "1", edit: "1",
    creature: params.get("creature"), session: token });
  const popup = window.open(url.href, "_blank", "popup,width=700,height=790,resizable=yes,scrollbars=yes");
  if (!popup) throw new Error("Prohlížeč zablokoval nové okno. Povol vyskakovací okna pro Owlbear.");
  const notify = (data) => popup.postMessage({ channel: EDITOR_CHANNEL, token, ...data }, url.origin);
  const receive = (event) => {
    const data = event.data;
    if (event.origin !== url.origin || event.source !== popup || data?.channel !== EDITOR_CHANNEL || data.token !== token) return;
    if (data.type === "ready") notify({ type: "draft", initial });
    if (data.type === "save") {
      try {
        save(data.updated);
        notify({ type: "saved" });
        onSaved(data.updated);
      } catch (error) {
        notify({ type: "error", message: error.message || "Změny se nepodařilo uložit." });
      }
    }
  };
  window.addEventListener("message", receive);
  const checkClosed = setInterval(() => {
    if (!popup.closed) return;
    clearInterval(checkClosed);
    window.removeEventListener("message", receive);
  }, 1000);
}

export function initDetachedBestiaryEditor(params) {
  const origin = location.origin;
  const owner = window.opener;
  const token = params.get("session");
  const status = get("creature-status");
  get("creature-title").textContent = "Úprava příšery";
  if (!owner || !token) {
    showStatus(status, "Editor otevři z karty příšery v Owlbearu.");
    get("creature-close").addEventListener("click", () => window.close());
    return;
  }
  let pending;
  let started = false;
  const send = (data) => owner.postMessage({ channel: EDITOR_CHANNEL, token, ...data }, origin);
  showStatus(status, "Načítám rozepsanou kartu…");
  const timeout = setTimeout(() => {
    if (!started) showStatus(status, "Původní kartu se nepodařilo spojit s editorem.");
  }, 5000);
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (event.origin !== origin || event.source !== owner || data?.channel !== EDITOR_CHANNEL || data.token !== token) return;
    if (data.type === "draft" && !started) {
      started = true;
      clearTimeout(timeout);
      const { initial } = data;
      const OBR = { player: { id: "" }, popover: { async close() { window.close(); } } };
      initBestiaryWindow(OBR, params, {
        id: "standalone", bindDrag() {}, detached: initial,
        persist: (_original, updated) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pending = undefined;
            reject(new Error("Původní karta nepotvrdila uložení."));
          }, 5000);
          pending = (error) => { clearTimeout(timer); error ? reject(new Error(error)) : resolve(); };
          send({ type: "save", updated });
        })
      });
    } else if (pending && ["saved", "error"].includes(data.type)) {
      const settle = pending;
      pending = undefined;
      settle(data.type === "error" ? data.message : undefined);
    }
  });
  send({ type: "ready" });
}

export function initBestiaryWindow(OBR, params, { mobile, id, bindDrag, detached, persist, openSpellLibrary }) {
  const key = libraryKey(OBR.player.id);
  const loadLibrary = () => detached ? [detached.base] : readLibrary(key);
  const status = get("creature-status");
  const title = get("creature-title");
  const content = get("bestiary-content");
  const measure = get("bestiary-measure");
  const header = document.querySelector("#bestiary-window header");
  const toggle = get("creature-toggle");
  const add = get("creature-add");
  const matches = get("creature-matches");
  const card = get("creature-card");
  const edit = get("creature-edit");
  const editor = get("creature-edit-form");
  const editFields = get("creature-edit-fields");
  const source = get("creature-source");
  const resultOutput = get("creature-result");
  const levelInput = get("creature-level");
  const filterButton = get("creature-filter");
  const filterMenu = get("creature-filter-menu");
  const filterSpell = get("creature-filter-spell");
  const filterLevels = get("creature-filter-levels");
  const filterEmpty = get("creature-filter-empty");
  let activePage = "general";
  let filters = {};
  const announce = detached ? async () => {} : createDiceAnnouncer(OBR, mobile);
  const query = params.get("query");
  const savedId = params.get("creature");
  const creating = !mobile && params.get("create") === "1";
  const draftKey = `screenchat.creatureEditor.${id}`;
  let resumed;
  if (!mobile && !detached && params.get("resumeEdit") === "1") {
    try {
      resumed = JSON.parse(sessionStorage.getItem(draftKey));
      sessionStorage.removeItem(draftKey);
    } catch (error) { console.error(error); }
  }
  let editorState = detached ?? resumed;
  let criticalPending = false;
  const spellActionState = ({ sections, rolls, entryRolls }) => JSON.stringify([sections, rolls, [...entryRolls]]);
  let renderedSpellActions;
  let creature;
  let request = 0;
  let edited;
  let readDraft;
  let editSpellPicker;
  let editorDraft = () => ({});
  let expandedHeight = Number(params.get("expandedHeight")) || window.innerHeight;
  let scroll = Number(params.get("scroll")) || 0;
  const report = (text) => showStatus(status, text);
  let resize = Promise.resolve();
  const fitContent = () => {
    if (detached || content.hidden || toggle.disabled) return;
    resize = resize.then(async () => {
      if (content.hidden || toggle.disabled) return;
      const viewportHeight = await OBR.viewport.getHeight();
      if (!Number.isFinite(viewportHeight) || content.hidden || toggle.disabled) return;
      const top = mobile ? 0 : Number(params.get("top")) || 0;
      const desired = header.offsetHeight + measure.offsetHeight + 16;
      if (!header.offsetHeight || !measure.offsetHeight) return;
      const height = bestiaryWindowHeight(viewportHeight, top, desired);
      if (height === expandedHeight) return;
      await OBR.popover.setHeight(id, height);
      expandedHeight = height;
    }).catch(console.error);
  };
  const slotContainer = get("creature-spell-slots");
  const libraryButton = get("creature-spellbook");
  libraryButton.hidden = !openSpellLibrary;
  libraryButton.addEventListener("click", () => {
    if (creature) openSpellLibrary(creature).catch((error) => report(error.message || "Knihovnu se nepodařilo otevřít."));
  });
  const spellSlotsKey = (creatureId) => `com.custom.screenchat.spellSlots.${JSON.stringify([OBR.player.id, creatureId])}`;
  const readUsedSlots = (key) => {
    try {
      const slots = JSON.parse(localStorage.getItem(key));
      return new Set(Array.isArray(slots) ? slots : []);
    } catch { return new Set(); }
  };
  const slotGroups = (record) => [
    ...visibleSpellSlots(record).map((level) => ({ name: `Level ${level}`, short: String(level), code: String(level), count: SPELL_SLOT_COUNTS[level - 1] })),
    ...checkboxGroups(record.checkboxGroups).map(({ id, name, count }) => ({
      name, short: name.slice(0, 3).toLocaleUpperCase("cs"), code: `custom:${id}`, count
    }))
  ];
  const slotSummaryGrid = get("creature-slot-summary-grid");
  const cardTop = get("creature-card-top");
  const cardMain = cardTop.querySelector(".creature-card-main");
  const tabsRow = cardTop.querySelector(".creature-tabs-row");
  const nav = card.querySelector(".creature-nav");
  const quickRolls = card.querySelector(".creature-quick-rolls");
  let slotRows = [];
  let slotLayout = "";
  const slotColumn = (rows) => {
    const column = document.createElement("div");
    column.className = "creature-slot-column";
    column.append(...rows);
    return column;
  };
  const layoutSlotSummary = (force = false) => {
    if (!slotRows.length) return;
    const gridStyle = getComputedStyle(slotSummaryGrid);
    const columnWidth = parseFloat(gridStyle.getPropertyValue("--slot-column-width"));
    const gap = parseFloat(gridStyle.columnGap);
    const summaryStyle = getComputedStyle(slotSummaryGrid.parentElement);
    const borderAndPadding = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
      .reduce((width, property) => width + parseFloat(summaryStyle[property]), 0);
    const navStyle = getComputedStyle(nav);
    const navWidth = [...nav.children].reduce((width, tab) => width + tab.offsetWidth, 0) +
      parseFloat(navStyle.columnGap) * (nav.children.length - 1) +
      ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
        .reduce((width, property) => width + parseFloat(navStyle[property]), 0);
    const available = cardTop.clientWidth - navWidth - quickRolls.offsetWidth - libraryButton.offsetWidth -
      6 - 5 - (libraryButton.hidden ? 0 : 6) - borderAndPadding;
    const maximum = Math.min(slotRows.length, cardTop.clientWidth ? Math.max(1,
      Math.floor((available + gap) / (columnWidth + gap))) : 2);
    if (force) slotSummaryGrid.replaceChildren(slotColumn(slotRows));
    const heights = slotRows.map((row) => row.offsetHeight || 12);
    const setWidth = (count) => {
      slotSummaryGrid.style.width = `${count * columnWidth + (count - 1) * gap}px`;
    };
    const verticalPadding = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"]
      .reduce((height, property) => height + parseFloat(summaryStyle[property]), 0);
    const outerHeight = (element) => {
      if (element.hidden) return 0;
      const style = getComputedStyle(element);
      return element.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
    };
    const availableHeight = () => {
      if (!cardTop.clientWidth) return 60;
      const style = getComputedStyle(cardMain);
      const mainHeight = tabsRow.offsetHeight + Math.max(outerHeight(resultOutput), outerHeight(filterButton)) +
        parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      return Math.max(...heights, Math.floor(mainHeight - verticalPadding));
    };
    const pack = (height) => {
      const columns = [[]];
      let used = 0;
      for (const [index, row] of slotRows.entries()) {
        if (used && used + heights[index] > height) {
          columns.push([]);
          used = 0;
        }
        columns.slice(-1)[0].push(row);
        used += heights[index];
      }
      return columns;
    };
    let count = maximum;
    for (let candidate = 1; candidate <= maximum; candidate++) {
      setWidth(candidate);
      const columns = pack(availableHeight());
      if (columns.length <= candidate) {
        count = columns.length;
        break;
      }
    }
    setWidth(count);
    let height = availableHeight();
    let upper = Math.max(height, heights.reduce((sum, size) => sum + size, 0));
    while (height < upper) {
      const middle = Math.floor((height + upper) / 2);
      if (pack(middle).length > count) height = middle + 1;
      else upper = middle;
    }
    const columns = pack(height);
    setWidth(columns.length);
    const layout = columns.map((rows) => rows.length).join(",");
    if (!force && slotLayout === layout) return;
    slotLayout = layout;
    slotSummaryGrid.replaceChildren(...columns.map(slotColumn));
  };
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => layoutSlotSummary());
    for (const element of [cardTop, tabsRow, resultOutput, filterButton, nav, quickRolls, libraryButton]) observer.observe(element);
  }
  window.addEventListener("resize", () => layoutSlotSummary());
  const updateSlotSummary = (used = readUsedSlots(spellSlotsKey(creature.id))) => {
    slotRows = [];
    for (const { name, short, code, count } of slotGroups(creature)) {
      const row = document.createElement("span");
      row.className = "creature-slot-summary-row";
      const label = document.createElement("strong");
      label.textContent = short;
      row.title = name;
      row.append(label);
      const dots = document.createElement("span");
      for (let slot = 1; slot <= count; slot++) {
        if (used.has(`${code}:${slot}`)) continue;
        const dot = button(dots, "", () => {
          const key = spellSlotsKey(creature.id);
          try {
            const latest = readUsedSlots(key);
            for (let last = count; last >= 1; last--) {
              const lastCode = `${code}:${last}`;
              if (latest.has(lastCode)) continue;
              latest.add(lastCode);
              saveUsedSlots(key, latest);
              return;
            }
            syncUsedSlots(latest);
          } catch (error) {
            console.error(error);
            report("Stav spell slotu se nepodařilo uložit.");
          }
        });
        dot.className = "creature-slot-dot";
        dot.title = `Odebrat poslední dostupné políčko · ${name}`;
        dot.setAttribute("aria-label", dot.title);
        dot.append(spellIcon("dot", ""));
      }
      row.append(dots);
      slotRows.push(row);
    }
    slotSummaryGrid.parentElement.hidden = !slotRows.length;
    if (!slotRows.length) {
      slotSummaryGrid.replaceChildren();
      slotSummaryGrid.style.width = "";
      slotLayout = "";
      return;
    }
    layoutSlotSummary(true);
  };
  const syncUsedSlots = (used) => {
    for (const box of slotContainer.querySelectorAll("input")) box.checked = !used.has(box.dataset.slot);
    updateSlotSummary(used);
  };
  const saveUsedSlots = (key, used) => {
    localStorage.setItem(key, JSON.stringify([...used]));
    syncUsedSlots(used);
  };
  const renderSpellSlots = (record) => {
    const key = spellSlotsKey(record.id);
    const used = readUsedSlots(key);
    slotContainer.replaceChildren();
    for (const { name, code: prefix, count } of slotGroups(record)) {
      const group = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = name;
      group.append(legend);
      for (let slot = 1; slot <= count; slot++) {
        const code = `${prefix}:${slot}`;
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.slot = code;
        box.setAttribute("aria-label", `${name}, slot ${slot} dostupný`);
        box.checked = !used.has(code);
        box.addEventListener("change", () => {
          try {
            const latest = readUsedSlots(key);
            if (box.checked) latest.delete(code);
            else latest.add(code);
            saveUsedSlots(key, latest);
          } catch (error) {
            syncUsedSlots(readUsedSlots(key));
            console.error(error);
            report("Stav spell slotu se nepodařilo uložit.");
          }
        });
        group.append(box);
      }
      slotContainer.append(group);
    }
    slotContainer.hidden = !slotContainer.childElementCount;
    updateSlotSummary();
  };
  window.addEventListener("storage", (event) => {
    if (creature && event.key === spellLibraryKey(OBR.player.id, creature.id) && !edited) {
      if (spellActionState(activeSpellActions(event.key, creature)) !== renderedSpellActions) render(creature);
      return;
    }
    if (!creature || (event.key !== null && event.key !== spellSlotsKey(creature.id))) return;
    syncUsedSlots(readUsedSlots(spellSlotsKey(creature.id)));
  });
  const pages = [...card.querySelectorAll("[data-creature-page]")];
  const selectPage = (page) => {
    closePopup(skillsMenu);
    closePopup(actionDetails);
    closeRoll();
    closePopup(filterMenu);
    activePage = page;
    applyFilters();
    for (const tab of pages) {
      const selected = tab.dataset.creaturePage === page;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      get(`creature-page-${tab.dataset.creaturePage}`).hidden = !selected;
    }
  };
  for (const [index, tab] of pages.entries()) {
    tab.addEventListener("click", () => selectPage(tab.dataset.creaturePage));
    tab.addEventListener("keydown", (event) => {
      const next = {
        ArrowLeft: pages[(index + pages.length - 1) % pages.length], ArrowRight: pages[(index + 1) % pages.length],
        Home: pages[0], End: pages.slice(-1)[0]
      }[event.key];
      if (!next) return;
      event.preventDefault();
      selectPage(next.dataset.creaturePage);
      next.focus();
    });
  }
  const setCollapsed = (collapsed) => {
    content.hidden = collapsed;
    if (collapsed) {
      closePopup(get("creature-skills-menu"));
      closePopup(get("creature-action-details"));
      closePopup(filterMenu);
      closeRoll();
    }
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", collapsed ? "Rozbalit kartu" : "Sbalit kartu");
    toggle.title = toggle.getAttribute("aria-label");
  };
  toggle.hidden = Boolean(detached);
  toggle.addEventListener("click", async () => {
    const collapsed = !content.hidden;
    toggle.disabled = true;
    try {
      if (collapsed) {
        expandedHeight = await OBR.popover.getHeight(id) ?? expandedHeight;
        scroll = content.scrollTop;
      }
      await OBR.popover.setHeight(id, collapsed ? Math.min(WINDOW_BAR_HEIGHT, expandedHeight) : expandedHeight);
      setCollapsed(collapsed);
      if (!collapsed) content.scrollTop = scroll;
    } catch (error) {
      console.error(error);
      report("Výšku okna se nepodařilo změnit.");
    } finally {
      toggle.disabled = false;
      fitContent();
    }
  });
  get("creature-close").addEventListener("click", () => OBR.popover.close(id).catch(console.error));
  bindDrag(header, () => {
    if (edited) sessionStorage.setItem(draftKey, JSON.stringify(snapshotEditor()));
    return {
      ...(creating ? { create: "1" } : savedId ? { creature: savedId } : { query, match: matches.value }),
      ...(edited ? { resumeEdit: "1" } : {}),
      expandedHeight, collapsed: Number(content.hidden), scroll: content.hidden ? scroll : content.scrollTop
    };
  }, () => report("Okno se nepodařilo přesunout."));
  if (!detached && typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(fitContent);
    observer.observe(measure);
    observer.observe(header);
    window.addEventListener("resize", fitContent);
  }
  fitContent();

  const performRoll = async (formula, label, mode, isAction, canDoubleDice = true) => {
    if (!creature) return;
    try {
      const parsed = parseDiceFormula(formula);
      const singleD20 = parsed.dice.size === 1 && parsed.dice.get(20) === 1;
      const critical = Boolean(isAction && criticalPending && canDoubleDice && !singleD20 && !mode);
      if (critical) {
        parsed.dice = new Map([...parsed.dice].map(([sides, count]) => [sides, count * 2]));
      } else if (mode && singleD20) {
        parsed.dice.set(20, 2);
      }
      const result = rollDice(parsed, mode);
      const face = isAction && singleD20 ? result.groups[0].kept : undefined;
      const d20Faces = [1, 20].includes(face) ? [face] : [];
      if (isAction) {
        if (critical || singleD20) criticalPending = false;
        if (critical) {
          const dice = [...parsed.dice].map(([sides, count]) => `${count}d${sides}`).join("+");
          result.detail = `${dice}${parsed.bonus ? signed(parsed.bonus) : ""} · ${result.detail}`;
        }
        if (face === 20) criticalPending = true;
        if (!mobile && !detached && d20Faces.length) {
          announceD20Effect(OBR, face).catch(console.error);
        }
      }
      const name = `${creature.name} · ${label}`;
      const detail = document.createElement("span");
      detail.className = "creature-result-detail";
      detail.textContent = `${name} = ${result.detail} = `;
      detail.title = detail.textContent;
      const total = document.createElement("strong");
      total.className = "dice-total";
      total.textContent = result.total;
      const totalGroup = document.createElement("span");
      totalGroup.className = "creature-result-total";
      totalGroup.append(total);
      if (criticalPending) {
        const marker = document.createElement("span");
        marker.className = "creature-critical-result";
        marker.textContent = "Kritický zásah!";
        totalGroup.append(marker);
      }
      resultOutput.replaceChildren(detail, totalGroup);
      report("");
      try {
        recordDiceHistory(OBR.player.id, [{ label: name, detail: result.detail, total: result.total }]);
      } catch (error) {
        console.error(error);
        report("Hod proběhl, ale historii se nepodařilo uložit.");
      }
      // Creature names from the GM's statblocks stay with the GM.
      const sharedLabel = await OBR.player.getRole() === "GM" ? "" : name;
      await announce([result], false, d20Faces, sharedLabel);
    } catch (error) {
      report(error.message || "Hod se nepodařilo provést.");
    }
  };

  const rollMenu = get("creature-roll-menu");
  const quickBonusRow = get("creature-quick-bonus-row");
  const quickBonusInput = get("creature-quick-bonus");
  const skillsMenu = get("creature-skills-menu");
  const actionDetails = get("creature-action-details");
  let skillTrigger;
  let rollAnchor;
  let contextRoll;
  let rollCloseTimer;
  let skillsCloseTimer;
  let filterCloseTimer;
  const closePopup = (popup) => {
    if (popup.matches(":popover-open")) popup.hidePopover();
  };
  const openPopup = (popup, anchor) => {
    if (popup === rollMenu && skillsMenu.contains(anchor)) {
      openSidePopup(popup, anchor, skillsMenu);
      return;
    }
    openAnchoredPopup(popup, anchor);
  };
  const closeRoll = () => {
    clearTimeout(rollCloseTimer);
    rollAnchor = undefined;
    closePopup(rollMenu);
  };
  const scheduleRollClose = () => {
    clearTimeout(rollCloseTimer);
    if (document.activeElement !== quickBonusInput) rollCloseTimer = setTimeout(closeRoll, 180);
  };
  const quickBonusKey = () => `${key}.quickBonuses.${creature.id}`;
  const readQuickBonuses = () => {
    try { return JSON.parse(localStorage.getItem(quickBonusKey())) ?? {}; } catch { return {}; }
  };
  const getQuickBonus = (type) => {
    const value = readQuickBonuses()[type];
    return Number.isInteger(value) && Math.abs(value) <= 999999 ? value : 0;
  };
  const showRoll = (control, run, quickType) => {
    clearTimeout(rollCloseTimer);
    if (rollAnchor === control && rollMenu.matches(":popover-open")) return;
    closeRoll();
    control.after(rollMenu);
    rollAnchor = control;
    contextRoll = run;
    quickBonusRow.hidden = !quickType;
    if (quickType) quickBonusInput.value = String(getQuickBonus(quickType));
    openPopup(rollMenu, control);
  };
  const bindRollOptions = (control, reveal) => {
    control.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse" || event.pointerType === "pen") reveal();
    });
    control.addEventListener("pointerleave", scheduleRollClose);
    control.addEventListener("focusout", (event) => {
      if (rollAnchor === control && !rollMenu.contains(event.relatedTarget)) closeRoll();
    });
    const focusOptions = (event) => {
      event.preventDefault();
      reveal();
      rollMenu.querySelector("button").focus();
    };
    control.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") focusOptions(event);
    });
    control.addEventListener("contextmenu", focusOptions);
  };
  quickBonusInput.addEventListener("input", () => {
    const type = rollAnchor?.dataset.quickRoll;
    if (!creature || !type || !quickBonusInput.validity.valid) return;
    const bonuses = readQuickBonuses();
    bonuses[type] = Number(quickBonusInput.value);
    try { localStorage.setItem(quickBonusKey(), JSON.stringify(bonuses)); } catch (error) {
      console.error(error);
      report("Bonus se nepodařilo uložit.");
    }
  });
  for (const control of card.querySelectorAll("[data-quick-roll]")) {
    const type = control.dataset.quickRoll;
    const run = (mode) => performRoll(
      `1d20${signed(getQuickBonus(type))}`, control.getAttribute("aria-label"), mode, true
    );
    control.addEventListener("click", () => {
      closeRoll();
      run("");
    });
    if (!detached) bindRollOptions(control, () => showRoll(control, run, type));
  }
  rollMenu.addEventListener("pointerenter", () => {
    clearTimeout(rollCloseTimer);
    if (skillsMenu.contains(rollMenu)) clearTimeout(skillsCloseTimer);
  });
  rollMenu.addEventListener("pointerleave", scheduleRollClose);
  rollMenu.addEventListener("focusout", (event) => {
    if (rollAnchor && !rollMenu.contains(event.relatedTarget) && event.relatedTarget !== rollAnchor) closeRoll();
  });
  rollMenu.addEventListener("click", (event) => {
    const mode = event.target.closest("[data-roll-mode]")?.dataset.rollMode;
    if (!mode || !contextRoll) return;
    if (rollAnchor?.dataset.quickRoll && !quickBonusInput.reportValidity()) return;
    closeRoll();
    contextRoll(mode);
  });
  skillsMenu.addEventListener("beforetoggle", (event) => {
    if (event.newState !== "closed") return;
    clearTimeout(skillsCloseTimer);
    skillTrigger?.setAttribute("aria-expanded", "false");
    skillTrigger = undefined;
    closeRoll();
  });
  const scheduleSkillsClose = () => {
    clearTimeout(skillsCloseTimer);
    skillsCloseTimer = setTimeout(() => closePopup(skillsMenu), 220);
  };
  skillsMenu.addEventListener("pointerenter", () => clearTimeout(skillsCloseTimer));
  skillsMenu.addEventListener("pointerleave", (event) => {
    if (!skillTrigger?.contains(event.relatedTarget) && !skillsMenu.contains(event.relatedTarget)) scheduleSkillsClose();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!rollAnchor?.contains(event.target) && !rollMenu.contains(event.target)) closeRoll();
    if (skillTrigger && !skillTrigger.contains(event.target) && !skillsMenu.contains(event.target)) {
      closePopup(skillsMenu);
    }
    if (!filterButton.contains(event.target) && !filterMenu.contains(event.target)) closePopup(filterMenu);
  });
  window.addEventListener("blur", () => {
    closePopup(skillsMenu);
    closePopup(filterMenu);
    closeRoll();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    closePopup(filterMenu);
    if (rollAnchor) {
      const anchor = rollAnchor;
      if (rollMenu.contains(document.activeElement)) anchor.focus();
      closeRoll();
    } else if (skillTrigger) {
      const trigger = skillTrigger;
      closePopup(skillsMenu);
      trigger.focus();
    }
  });
  setCollapsed(params.get("collapsed") === "1");

  const characterLevel = (value) => {
    const level = Number(value);
    return Number.isInteger(level) && level >= 1 && level <= 20 ? level : undefined;
  };
  const filterKey = () => `${key}.filters.${creature.id}`;
  const applyFilters = () => {
    filterButton.hidden = !["actions", "bonus"].includes(activePage);
    const active = filters[activePage];
    filterButton.setAttribute("aria-pressed", String(Boolean(active)));
    filterButton.title = active ? `Aktivní filtr · ${active.startsWith("lvl:") ?
      Number(active.slice(4)) === 0 ? "Cantrip" : "LVL " + active.slice(4) : active}` : "Filtr akcí";
    let activeMatches = 0;
    for (const tile of card.querySelectorAll("[data-action-page]")) {
      const filter = filters[tile.dataset.actionPage];
      tile.hidden = Boolean(filter && (filter.startsWith("lvl:") ?
        tile.dataset.spellLevel !== filter.slice(4) : !tile.dataset.actionTypes.split(" ").includes(filter)));
      if (!tile.hidden && tile.dataset.actionPage === activePage) activeMatches++;
    }
    get("creature-rolls").hidden = Boolean(filters.bonus);
    filterEmpty.hidden = filterButton.hidden || !active || activeMatches > 0;
  };
  const showFilterLevels = (shown) => {
    if (shown) openSidePopup(filterLevels, filterSpell, filterMenu, true);
    else closePopup(filterLevels);
    filterSpell.setAttribute("aria-expanded", String(shown));
  };
  filterMenu.addEventListener("beforetoggle", (event) => {
    if (event.newState === "closed") showFilterLevels(false);
  });
  for (let level = 0; level <= 9; level++) {
    const option = button(filterLevels, level === 0 ? "Cantrip" : `LVL ${level}`, () => setFilter(`lvl:${level}`));
    option.dataset.filter = `lvl:${level}`;
  }
  const setFilter = (value) => {
    if (!creature || filterButton.hidden) return;
    filters[activePage] = value;
    try { localStorage.setItem(filterKey(), JSON.stringify(filters)); } catch (error) { console.error(error); }
    applyFilters();
    closePopup(filterMenu);
  };
  const openFilter = () => {
    clearTimeout(filterCloseTimer);
    if (!filterMenu.matches(":popover-open")) showFilterLevels(false);
    openPopup(filterMenu, filterButton);
  };
  const scheduleFilterClose = () => {
    clearTimeout(filterCloseTimer);
    filterCloseTimer = setTimeout(() => closePopup(filterMenu), 220);
  };
  filterButton.addEventListener("pointerenter", openFilter);
  filterButton.addEventListener("pointerleave", scheduleFilterClose);
  filterButton.addEventListener("click", openFilter);
  filterMenu.addEventListener("pointerenter", () => clearTimeout(filterCloseTimer));
  filterMenu.addEventListener("pointerleave", scheduleFilterClose);
  filterLevels.addEventListener("pointerenter", () => clearTimeout(filterCloseTimer));
  filterLevels.addEventListener("pointerleave", scheduleFilterClose);
  for (const option of filterMenu.querySelectorAll(":scope > button")) {
    option.addEventListener("pointerenter", () => {
      showFilterLevels(option === filterSpell);
    });
    option.addEventListener("focus", () => showFilterLevels(option === filterSpell));
    option.addEventListener("click", () => setFilter(option.dataset.filter));
  }
  for (const element of [filterButton, filterMenu]) element.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    setFilter("");
  });
  levelInput.addEventListener("change", () => {
    if (!creature || !levelInput.validity.valid) return;
    const facts = creature.facts.filter(([label]) => label !== LEVEL_FACT);
    const level = characterLevel(levelInput.value);
    if (level !== undefined) facts.push([LEVEL_FACT, String(level)]);
    const updated = { ...creature, facts };
    try {
      if (savedId && !detached) saveEditedCreature(key, creature, updated);
      render(updated);
    } catch (error) {
      report(error.message || "Úroveň postavy se nepodařilo uložit.");
    }
  });

  const render = (record) => {
    const next = withCanonicalLevel(record);
    creature = next;
    const visibleActions = activeSpellActions(spellLibraryKey(OBR.player.id, next.id), next);
    renderedSpellActions = spellActionState(visibleActions);
    renderSpellSlots(next);
    title.textContent = next.name;
    const values = Object.fromEntries(next.facts);
    const level = characterLevel(values[LEVEL_FACT]);
    levelInput.value = level ?? "";
    get("creature-subtitle").textContent = [creatureSubtitle(values), level && `LVL ${level}`].filter(Boolean).join(" · ");
    try { filters = JSON.parse(localStorage.getItem(filterKey())) ?? {}; } catch { filters = {}; }
    const vitals = get("creature-vitals");
    vitals.replaceChildren();
    for (const label of ["HP", "AC"]) {
      if (!values[label]) continue;
      if (vitals.childNodes.length) vitals.append(" · ");
      vitals.append(statIcon(label), " " + (values[label].match(/^\d+/)?.[0] ?? values[label]));
    }
    const facts = get("creature-facts");
    const listed = listedStandardBonuses(new Map(next.facts));
    facts.replaceChildren();
    const overviewFacts = [...next.facts];
    const hpIndex = overviewFacts.findIndex(([label]) => label === "HP");
    const acIndex = overviewFacts.findIndex(([label]) => label === "AC");
    if (acIndex >= 0 && hpIndex > acIndex) {
      [overviewFacts[hpIndex], overviewFacts[acIndex]] = [overviewFacts[acIndex], overviewFacts[hpIndex]];
    }
    for (const [label, original] of overviewFacts) {
      if (["Typ", "Velikost", "Přesvědčení", LEVEL_FACT].includes(label)) continue;
      const value = label === "Dovednosti" ? original.split(/[,;]/).map((part) => part.trim())
        .filter((part) => standardBonus(part.replace(/\s+[+-]?\d+$/, ""))?.kind !== "skill").join(", ") : original;
      if (!value) continue;
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      if (label === "AC" || label === "HP") term.append(statIcon(label));
      else term.textContent = label;
      detail.textContent = value;
      facts.append(term, detail);
    }
    const levelTerm = document.createElement("dt");
    const levelLabel = document.createElement("label");
    levelLabel.htmlFor = levelInput.id;
    levelLabel.textContent = LEVEL_FACT;
    levelTerm.append(levelLabel);
    const levelDetail = document.createElement("dd");
    levelDetail.append(levelInput);
    facts.append(levelTerm, levelDetail);
    const stats = get("creature-stats");
    const actions = get("creature-actions");
    const bonus = get("creature-bonus");
    const special = get("creature-special");
    const rolls = get("creature-rolls");
    closePopup(skillsMenu);
    closePopup(actionDetails);
    closeRoll();
    for (const element of [stats, actions, bonus, special, rolls]) element.replaceChildren();
    criticalPending = false;
    resultOutput.textContent = "";
    const used = new Set();
    const fixedRolls = new Map();
    for (const roll of next.rolls) {
      const definition = standardBonus(roll.label);
      if (!definition) continue;
      if (!fixedRolls.has(definition.key)) fixedRolls.set(definition.key, roll);
      used.add(roll);
    }
    const getStandardRoll = (definition) => {
      const existing = fixedRolls.get(definition.key);
      if (existing) return existing;
      const specific = listed.get(definition.key);
      const bonus = specific?.bonus ?? abilityModifier(next.stats[definition.ability]);
      if (bonus === undefined) return undefined;
      return {
        label: definition.kind === "skill" ? specific?.label ?? definition.label : definition.label,
        formula: `1d20${signed(bonus)}`
      };
    };

    const addRoll = (parent, roll, caption = `${roll.label} ${roll.formula}`, isAction = false, afterRoll, canDoubleDice = true) => {
      used.add(roll);
      if (!roll.formula && /^-+$/.test(roll.label.split(" · ").slice(-1)[0])) {
        const gap = document.createElement("span");
        gap.className = "creature-roll-gap";
        gap.style.width = `${roll.label.split(" · ").slice(-1)[0].length * 3}px`;
        gap.setAttribute("aria-hidden", "true");
        parent.append(gap);
        return;
      }
      const target = isAction ? document.createElement("span") : parent;
      const control = button(target, caption, () => {
        closeRoll();
        const healing = /(?:heal(?:ing)?|léčení|uzdravení)/i.test(roll.label.split(" · ").slice(-1)[0]);
        performRoll(roll.formula, roll.label, "", isAction, canDoubleDice && !healing);
        afterRoll?.();
      });
      control.title = `${roll.label} · ${roll.formula}`;
      control.setAttribute("aria-label", caption.startsWith(roll.label) ? caption : `${roll.label} ${caption}`);
      if (skillsMenu.contains(parent) || parent.classList.contains("creature-stat-cell")) {
        const icons = [];
        for (const [flag, icon, label] of [["expertise", "square-letter-e", "Expertise"], ["proficiency", "square-letter-p", "Proficiency"]]) {
          if (roll[flag]) icons.push(spellIcon(icon, label));
        }
        control.prepend(...icons);
      }
      let parsed;
      try { parsed = parseDiceFormula(roll.formula); } catch { /* Older records may contain invalid formulas. */ }
      if (!detached && parsed?.dice.size === 1 && parsed.dice.get(20) === 1) {
        bindRollOptions(control, () => showRoll(control, (mode) => performRoll(roll.formula, roll.label, mode, isAction)));
      }
      if (isAction) {
        target.className = "creature-action-roll";
        parent.append(target);
      }
    };

    const statCell = (parent, text, className = "creature-stat-cell") => {
      const cell = document.createElement("div");
      cell.className = className;
      cell.textContent = text;
      parent.append(cell);
      return cell;
    };
    const labels = statCell(stats, "", "creature-stat-labels");
    for (const label of ["", "Test", "Záchrana", "Dovednosti"]) statCell(labels, label, "creature-stat-label");
    for (const ability of ABILITIES) {
      const tile = statCell(stats, "", "creature-stat-tile");
      const heading = statCell(tile, "", "creature-stat-heading");
      const label = document.createElement("strong");
      label.textContent = ability.toUpperCase();
      const score = document.createElement("span");
      score.textContent = next.stats[ability] ?? "–";
      heading.append(label, score);
      const definitions = STANDARD_BONUSES.filter((entry) => entry.ability === ability);
      for (const definition of definitions.filter((entry) => entry.kind !== "skill")) {
        const roll = getStandardRoll(definition);
        const cell = statCell(tile, roll ? "" : "–");
        if (roll) {
          let caption = roll.formula;
          try { caption = signed(parseDiceFormula(roll.formula).bonus); } catch { /* Display the original formula. */ }
          addRoll(cell, roll, caption);
        }
      }
      const key = ability.toUpperCase();
      const skillRolls = definitions.filter((entry) => entry.kind === "skill").map(getStandardRoll).filter(Boolean);
      const showSkills = () => {
        clearTimeout(skillsCloseTimer);
        if (skillTrigger === trigger) return;
        closePopup(skillsMenu);
        closeRoll();
        skillsMenu.querySelector("strong").textContent = `Dovednosti · ${key}`;
        const items = skillsMenu.querySelector("div");
        items.replaceChildren();
        for (const roll of skillRolls) {
          let value = roll.formula;
          try { value = signed(parseDiceFormula(roll.formula).bonus); } catch { /* Keep the original value. */ }
          addRoll(items, roll, `${roll.label} ${value}`);
        }
        if (!skillRolls.length) items.textContent = "Pro tuto vlastnost nejsou uvedené dovednosti.";
        skillTrigger = trigger;
        trigger.setAttribute("aria-expanded", "true");
        openPopup(skillsMenu, trigger);
      };
      const trigger = button(statCell(tile, ""), "●", (event) => {
        if (skillTrigger === trigger && event.detail === 0) closePopup(skillsMenu);
        else showSkills();
      });
      trigger.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "mouse" || event.pointerType === "pen") showSkills();
      });
      trigger.addEventListener("pointerleave", (event) => {
        if (!skillsMenu.contains(event.relatedTarget)) scheduleSkillsClose();
      });
      trigger.className = "creature-skills-trigger";
      trigger.title = `Dovednosti · ${key}`;
      trigger.setAttribute("aria-label", trigger.title);
      trigger.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-controls", skillsMenu.id);
    }

    const fillTile = (block, heading, meta, row, entry, section, label, baseRolls) => {
      const page = section === "Bonusové akce" ? "bonus" : "actions";
      const restoresHitPoints = entry.lines.some((line) => /\bregains?\b[^.!?]*\bhit points\b/i.test(line));
      const addTileRoll = (roll, caption, afterRoll) => {
        const damage = /(?:zranění|damage)/i.test(roll.label.split(" · ").slice(-1)[0]);
        addRoll(row, roll, caption, true, afterRoll, !restoresHitPoints || damage);
      };
      const link = entry.lines.find((line) => line.startsWith("https://5e.tools/spells.html#"));
      block.dataset.actionPage = page;
      const controls = document.createElement("span");
      controls.className = "creature-level-controls";
      controls.hidden = true;
      block.append(controls);
      let selectedSlot;
      let lowestSlot;
      let slots = [];
      let rules = Number.isInteger(entry.spellLevel)
        ? { ...spellRules({ level: entry.spellLevel, entries: entry.lines }), ...actionEntryMetadata(entry) }
        : actionEntryMetadata(entry);
      let currentRolls = baseRolls;
      const update = () => {
        const { spellLevel, slotScaling, characterScaling, attackTypes, castingTime } = rules;
        const spell = Number.isInteger(spellLevel) || (entry.actionKind ?? section) === "Sesílání kouzel" || Boolean(link);
        const allTypes = new Set([...(attackTypes ?? []), ...actionTypes([label, ...entry.lines])]);
        if (spell) allTypes.add("spell");
        block.dataset.actionTypes = [...allTypes].join(" ");
        block.dataset.spellLevel = Number.isInteger(spellLevel) ? String(spellLevel) : "";

        const tiers = Object.entries(characterScaling ?? {}).map(([threshold, formula]) =>
          [Number(threshold), scalableDice(formula)]).filter(([threshold, dice]) => Number.isInteger(threshold) && dice)
          .sort(([a], [b]) => a - b);
        const tierDice = tiers[0]?.[1];
        let extraDice;
        try { if (slotScaling?.dice) extraDice = parseDiceFormula(slotScaling.dice); } catch { /* Leave the rule as text. */ }
        const sides = tierDice?.dice.keys().next().value;
        const scaleRoll = tierDice ? currentRolls.find((roll) => scalableDice(roll.formula)?.dice.has(sides)) :
          extraDice && slotScaleRoll(currentRolls, slotScaling, extraDice);
        lowestSlot = spellLevel;
        const upcast = Boolean(slotScaling && Number.isInteger(spellLevel) && spellLevel > 0 && spellLevel < 9);
        const scalesRoll = Boolean(upcast && extraDice && scaleRoll);
        slots = scalesRoll ? slotScaling.levels ?? Array.from({ length: 10 - spellLevel }, (_, index) => spellLevel + index) : [];
        if (!slots.includes(selectedSlot)) selectedSlot = lowestSlot;
        reaction.hidden = castingTime !== "reaction";
        controls.hidden = !upcast && reaction.hidden;
        indicator.hidden = !upcast || scalesRoll;
        up.hidden = down.hidden = !scalesRoll;
        controls.title = slotScaling?.text ?? "";
        up.disabled = selectedSlot >= slots.slice(-1)[0];
        down.disabled = selectedSlot <= lowestSlot;
        meta.textContent = spell ? spellTileMeta(selectedSlot) : entry.actionKind ?? section;

        if (row.contains(rollAnchor)) closeRoll();
        row.replaceChildren();
        for (const roll of currentRolls) {
          if (roll !== scaleRoll) {
            const dice = scalableDice(roll.formula);
            if (tierDice && dice && scaleRoll && dice.bonus === scalableDice(scaleRoll.formula)?.bonus &&
              roll.label === scaleRoll.label && tiers.some(([, tier]) =>
                [...tier.dice].every(([die, count]) => dice.dice.get(die) === count))) continue;
            addTileRoll(roll, roll.formula);
            continue;
          }
          if (tierDice) {
            const parsed = scalableDice(roll.formula);
            const visible = level === undefined ? tiers : [tiers.slice().reverse().find(([threshold]) => threshold <= level) ?? tiers[0]];
            for (const [threshold, tier] of visible) {
              const [[die, count]] = tier.dice;
              const formula = diceFormula(die, count, parsed.bonus);
              addTileRoll({ ...roll, formula }, visible.length > 1 ? `LVL ${threshold} · ${formula}` : formula);
            }
          } else {
            const above = Math.max(lowestSlot, slotScaling.above ?? lowestSlot);
            const increases = slotScaling.levels ? slots.indexOf(selectedSlot) : Math.max(0, selectedSlot - above);
            const formula = addSlotDice(roll.formula, extraDice, increases);
            addTileRoll({ ...roll, formula }, formula, () => {
              if (selectedSlot === lowestSlot) return;
              selectedSlot = lowestSlot;
              update();
            });
          }
        }
        applyFilters();
      };
      const changeSlot = (step) => {
        selectedSlot = slots[Math.min(slots.length - 1, Math.max(0, slots.indexOf(selectedSlot) + step))];
        update();
      };
      const up = button(controls, "↑", () => changeSlot(1));
      const down = button(controls, "↓", () => changeSlot(-1));
      const indicator = document.createElement("img");
      indicator.className = "creature-upcast-indicator";
      indicator.src = "icons/sparkles.svg";
      indicator.alt = "Lze seslat ve vyšším slotu";
      controls.append(indicator);
      const reaction = spellIcon("iteration-cw", "Reakce");
      controls.append(reaction);
      for (const [control, text] of [[up, "Zvýšit úroveň kouzla"], [down, "Snížit úroveň kouzla"]]) {
        control.title = text;
        control.setAttribute("aria-label", text);
      }
      update();
      if (!link || entry.castingTime && Number.isInteger(entry.spellLevel)) return;
      const hash = link.slice(link.indexOf("#") + 1);
      loadSpell(hash.split("_").slice(-1)[0], hash, label).then((record) => {
        if (!block.isConnected) return;
        const standard = spellRules(record);
        rules = { ...rules, ...standard };
        const imported = actionRolls(label, entryLines(record.entries));
        currentRolls = [...baseRolls, ...imported.filter((roll) => !baseRolls.some((saved) => saved.label === roll.label))];
        update();
      }).catch(() => { /* Keep the saved action when its source is unavailable. */ });
    };

    for (const section of visibleActions.sections) {
      const target = section.title === "Bonusové akce" ? bonus :
        ACTION_SECTION_NAMES.includes(section.title) ? actions : special;
      if (target === special) {
        const heading = document.createElement("h2");
        heading.textContent = section.title;
        heading.className = sectionAccent(section.title);
        target.append(heading);
      }
      for (const entry of section.entries) {
        const tile = target !== special;
        const label = entry.label ?? section.title;
        const block = document.createElement("section");
        block.className = tile ? "creature-action-tile" : "stat-action";
        const heading = document.createElement("div");
        heading.className = "creature-action-heading";
        const name = document.createElement("h3");
        if (!tile) name.textContent = label;
        heading.append(name);
        block.append(heading);
        const associated = visibleActions.entryRolls.get(entry) ??
          (entry.label ? visibleActions.rolls.filter(({ label }) => label.startsWith(entry.label + " · ")) : []);
        for (const roll of associated) used.add(roll);
        if (tile) {
          const meta = document.createElement("p");
          meta.className = "creature-action-meta";
          block.append(meta);
          const open = button(name, label, () => {
            closeRoll();
            showActionDetails(actionDetails, get("creature-action-title"), get("creature-action-description"),
              label, entry.lines, open);
          });
          open.className = "creature-action-open";
          open.setAttribute("aria-label", `Podrobnosti · ${label}`);
          open.setAttribute("aria-controls", actionDetails.id);
          const row = document.createElement("div");
          row.className = "creature-action-rolls";
          block.append(row);
          target.append(block);
          fillTile(block, name, meta, row, entry, section.title, label, associated);
          continue;
        }
        if (!tile && entry.lines.length) {
          const description = document.createElement("details");
          description.className = "creature-description";
          const summary = document.createElement("summary");
          summary.textContent = "Popis";
          description.append(summary);
          for (const line of entry.lines) {
            const paragraph = document.createElement("p");
            appendSpellText(paragraph, line, plain);
            description.append(paragraph);
          }
          block.append(description);
        }
        if (entry.label) {
          const row = document.createElement("div");
          row.className = "creature-action-rolls";
          for (const roll of associated) {
            addRoll(row, roll, `${roll.label.slice(entry.label.length + 3)} ${roll.formula}`);
          }
          if (row.childElementCount) block.append(row);
        }
        target.append(block);
      }
    }
    for (const roll of visibleActions.rolls.filter((entry) => !used.has(entry))) addRoll(rolls, roll, undefined, true);
    if (!actions.childElementCount) actions.textContent = "Bez uvedených akcí.";
    if (!bonus.childElementCount && !rolls.childElementCount) bonus.textContent = "Bez bonusových akcí a hodů.";
    if (!special.childElementCount) special.textContent = "Bez zvláštních vlastností.";
    applyFilters();
    source.hidden = !next.hash;
    if (next.hash) source.href = `${BESTIARY_URL}#${next.hash}`;
    add.disabled = loadLibrary().some((entry) => sameOriginal(entry, next));
    card.hidden = false;
    edit.hidden = !savedId;
    if (!content.hidden && scroll) content.scrollTop = scroll;
  };

  const closeEditor = () => {
    closePopup(get("creature-category-menu"));
    editor.hidden = true;
    card.hidden = false;
    edit.disabled = false;
    edited = undefined;
  };
  edit.addEventListener("click", () => {
    if ((!savedId && !creating) || !creature) return;
    const saved = creating ? creature : loadLibrary().find(({ id }) => id === savedId);
    if (!saved) return report("Příšera už v bestiáři není.");
    edited = editorState?.base ?? saved;
    editFields.replaceChildren();
    closePopup(get("creature-category-menu"));
    const draft = editorState?.draft;
    const field = (parent, label, value, multiline = false) => {
      const wrapper = document.createElement("label");
      wrapper.className = "field";
      wrapper.append(label);
      const input = document.createElement(multiline ? "textarea" : "input");
      input.value = value ?? "";
      wrapper.append(input);
      parent.append(wrapper);
      return input;
    };
    const fieldset = (title, parent = editFields) => {
      const group = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = title;
      legend.className = sectionAccent(title);
      group.append(legend);
      parent.append(group);
      return group;
    };
    const labeledButton = (parent, text, label, run) => {
      const control = button(parent, text, run);
      control.title = label;
      control.setAttribute("aria-label", label);
      return control;
    };
    const makeControls = (parent, move) => {
      const controls = document.createElement("span");
      controls.className = "creature-reorder";
      parent.append(controls);
      const up = labeledButton(controls, "↑", "Posunout výš", () => move(-1));
      const down = labeledButton(controls, "↓", "Posunout níž", () => move(1));
      return { controls, up, down };
    };
    const refreshOrder = (grid, rows) => {
      rows.forEach((entry, index) => {
        grid.append(entry.row);
        entry.up.disabled = index === 0;
        entry.down.disabled = index === rows.length - 1;
      });
    };
    const reorder = (grid, rows, entry, direction) => {
      const index = rows.indexOf(entry);
      const target = index + direction;
      if (target < 0 || target >= rows.length) return;
      rows.splice(index, 1);
      rows.splice(target, 0, entry);
      const focus = document.activeElement;
      refreshOrder(grid, rows);
      const fallback = direction < 0 ? entry.down : entry.up;
      (focus.disabled ? fallback : focus).focus({ preventScroll: true });
    };
    const gridIn = (group) => {
      const grid = document.createElement("div");
      grid.className = "creature-edit-grid";
      group.append(grid);
      return grid;
    };

    const profile = fieldset("Základní údaje");
    profile.classList.add("creature-profile");
    profile.firstElementChild.classList.add("creature-edit-legend");
    const profileGrid = gridIn(profile);
    const details = new Map(edited.facts);
    const order = edited.profileOrder ?? ["", ...details.keys(), ...EDITABLE_FACTS];
    const defaultFields = [...new Set([...order, ...details.keys(), ""])].filter((label) => !MODIFIER_FACTS.includes(label));
    const profileRows = [];
    let name;
    const appendProfile = ({ label, value, custom = false, primary = false }) => {
      const row = document.createElement("div");
      row.className = "creature-profile-field";
      const top = document.createElement("div");
      top.className = "creature-editor-row";
      row.append(top);
      const caption = primary ? "Název" : label;
      const input = document.createElement("input");
      input.value = value ?? "";
      input.setAttribute("aria-label", caption || "Hodnota položky");
      if (primary) {
        name = input;
        input.required = true;
        input.maxLength = 100;
      }
      let labelInput;
      if (custom) {
        labelInput = document.createElement("input");
        labelInput.placeholder = "Název položky";
        labelInput.setAttribute("aria-label", "Název položky");
        labelInput.value = label;
        top.append(labelInput);
      } else {
        const heading = document.createElement("span");
        heading.textContent = caption;
        top.append(heading);
      }
      const entry = { row, input, label, labelInput, primary };
      Object.assign(entry, makeControls(top, (step) => reorder(profileGrid, profileRows, entry, step)));
      if (!primary) {
        const remove = labeledButton(entry.controls, "−", "Odstranit " + (caption || "položku"), () => {
          profileRows.splice(profileRows.indexOf(entry), 1);
          row.remove();
          refreshOrder(profileGrid, profileRows);
          addProfile.focus({ preventScroll: true });
        });
        remove.className = "creature-edit-remove";
      }
      row.append(input);
      profileRows.push(entry);
      profileGrid.append(row);
      return entry;
    };
    const addProfile = labeledButton(profile.firstElementChild, "+", "Přidat základní údaj", () => {
      const entry = appendProfile({ label: "", value: "", custom: true });
      refreshOrder(profileGrid, profileRows);
      entry.labelInput.focus();
    });
    addProfile.className = "creature-edit-add";
    const initialProfile = draft?.profile ?? defaultFields.map((label) => ({
      label, value: label ? details.get(label) ?? "" : edited.name, primary: !label
    }));
    for (const entry of initialProfile) {
      if (!MODIFIER_FACTS.includes(entry.label)) appendProfile(entry);
    }
    if (!name) appendProfile({ label: "", value: edited.name, primary: true });
    refreshOrder(profileGrid, profileRows);

    const slotSettings = fieldset("Zobrazit spell sloty", profile);
    slotSettings.classList.add("creature-slot-settings");
    const slotSettingsGrid = document.createElement("div");
    slotSettingsGrid.className = "creature-slot-settings-grid";
    slotSettings.append(slotSettingsGrid);
    const initialVisibleSlots = draft?.visibleSpellSlots ?? visibleSpellSlots(edited);
    const slotVisibility = SPELL_SLOT_COUNTS.map((_, index) => {
      const level = index + 1;
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = initialVisibleSlots.includes(level);
      input.setAttribute("aria-label", `Zobrazit spell sloty Level ${level}`);
      label.append(input, String(level));
      slotSettingsGrid.append(label);
      return { level, input };
    });
    const readVisibleSlots = () => slotVisibility.filter(({ input }) => input.checked).map(({ level }) => level);

    const checkboxList = document.createElement("div");
    checkboxList.className = "creature-checkbox-editor";
    profile.append(checkboxList);
    const checkboxRows = [];
    const appendCheckboxGroup = (group = { id: createId(), name: "", count: 1 }) => {
      const row = document.createElement("div");
      row.className = "creature-checkbox-editor-row";
      const name = field(row, "Název políček", group.name);
      const count = field(row, "Počet", group.count);
      count.type = "number";
      count.min = "1";
      count.max = "30";
      const entry = { id: group.id, name, count };
      checkboxRows.push(entry);
      const remove = labeledButton(row, "−", "Odstranit zaškrtávací políčka", () => {
        checkboxRows.splice(checkboxRows.indexOf(entry), 1);
        row.remove();
      });
      remove.className = "creature-edit-remove";
      checkboxList.append(row);
      return name;
    };
    for (const group of draft?.checkboxGroups ?? checkboxGroups(edited.checkboxGroups)) appendCheckboxGroup(group);
    button(profile, "+ Přidat zaškrtávací políčka", () => appendCheckboxGroup().focus());
    const readCheckboxGroups = () => checkboxRows.map(({ id, name, count }) =>
      ({ id, name: name.value.trim(), count: count.valueAsNumber }));

    const abilities = document.createElement("div");
    abilities.className = "creature-abilities";
    fieldset("Vlastnosti").append(abilities);
    const scores = ABILITIES.map((key) => {
      const input = field(abilities, key.toUpperCase(), draft?.scores?.[key] ?? edited.stats[key]);
      input.type = "number";
      input.min = "1";
      input.max = "30";
      return [key, input];
    });
    const rollGroup = fieldset("Bonusové hody");
    const groups = EDIT_CATEGORIES.map(([title, caption]) => {
      const group = fieldset(caption);
      return { title, caption, group, grid: gridIn(group), entries: [] };
    });
    const assigned = new Set();
    const categoryMenu = get("creature-category-menu");
    let categoryAnchor;
    let categoryTimer;
    const hideCategory = () => {
      clearTimeout(categoryTimer);
      closePopup(categoryMenu);
      categoryAnchor = undefined;
    };
    const scheduleCategoryClose = () => {
      clearTimeout(categoryTimer);
      categoryTimer = setTimeout(hideCategory, 220);
    };
    categoryMenu.onpointerenter = () => clearTimeout(categoryTimer);
    categoryMenu.onpointerleave = scheduleCategoryClose;
    categoryMenu.onbeforetoggle = (event) => {
      if (event.newState === "closed") categoryAnchor = undefined;
    };
    const buildEntry = (category, value) => {
      const { label, lines } = value;
      const row = document.createElement("div");
      row.className = "creature-edit-entry";
      const titleRow = document.createElement("div");
      titleRow.className = "creature-editor-row";
      row.append(titleRow);
      const entry = {
        row, category,
        name: field(titleRow, "Název", label),
        body: field(row, "Popis", typeof lines === "string" ? lines : lines.join("\n"), true),
        metadata: actionEntryMetadata(value)
      };
      Object.assign(entry, makeControls(titleRow, (step) => reorder(entry.category.grid, entry.category.entries, entry, step)));
      const showCategories = () => {
        clearTimeout(categoryTimer);
        if (categoryAnchor === categoryButton && categoryMenu.matches(":popover-open")) return;
        categoryAnchor = categoryButton;
        categoryMenu.replaceChildren();
        for (const destination of groups.filter((group) => group !== entry.category)) {
          button(categoryMenu, destination.caption, () => {
            const previous = entry.category;
            previous.entries.splice(previous.entries.indexOf(entry), 1);
            entry.category = destination;
            if (entry.metadata.actionKind !== "Sesílání kouzel") delete entry.metadata.actionKind;
            destination.entries.push(entry);
            refreshOrder(previous.grid, previous.entries);
            refreshOrder(destination.grid, destination.entries);
            hideCategory();
            categoryButton.focus({ preventScroll: true });
          });
        }
        openPopup(categoryMenu, categoryButton);
      };
      const categoryButton = labeledButton(entry.controls, "⇄", "Změnit kategorii", showCategories);
      categoryButton.addEventListener("pointerenter", showCategories);
      categoryButton.addEventListener("pointerleave", scheduleCategoryClose);
      const prefix = label ? label + " · " : "";
      const linked = prefix ? edited.rolls.filter((roll) =>
        roll.label.startsWith(prefix) && !assigned.has(roll) && !standardBonus(roll.label)) : [];
      for (const roll of linked) assigned.add(roll);
      const formulaText = value.rollText ?? linked.map(({ label, formula }) =>
        formatRollLine(label.slice(prefix.length), formula)).join("\n");
      entry.rolls = field(row, "Hody této akce (jeden na řádek)", formulaText, true);
      entry.rolls.placeholder = "zásah = 1d20+5\n----\nzranění = 2d6+3";
      category.entries.push(entry);
      category.grid.append(row);
      return entry;
    };
    const storedSections = draft?.sections ?? groupedActionSections(edited.sections);
    for (const category of groups) {
      const entries = storedSections.find(({ title }) => title === category.title)?.entries ?? [];
      for (const entry of entries) buildEntry(category, entry);
      if (!draft && category.title === "Akce" && !entries.length) buildEntry(category, { lines: [] });
      refreshOrder(category.grid, category.entries);
      button(category.group, category.title === "Akce" ? "Přidat další akci" : "Přidat položku", () => {
        const entry = buildEntry(category, { lines: [] });
        refreshOrder(category.grid, category.entries);
        entry.name.focus();
      });
    }
    const picker = document.createElement("details");
    const pickerTitle = document.createElement("summary");
    pickerTitle.textContent = "Kouzla z 5etools";
    picker.append(pickerTitle);
    groups[0].group.append(picker);
    picker.open = draft?.pickerOpen ?? true;
    editSpellPicker = setupSpellPicker(picker, { initial: editorState?.spells });
    const sourceRolls = edited.rolls.filter((roll) => !assigned.has(roll));
    const initialRolls = draft?.bonusRollRows ?? (draft?.bonusRolls !== undefined
      ? readRollLines(draft.bonusRolls) : sourceRolls);
    const modifierFacts = new Map(details);
    for (const entry of draft?.profile ?? []) {
      if (MODIFIER_FACTS.includes(entry.label)) modifierFacts.set(entry.label, entry.value);
    }
    const listed = listedStandardBonuses(modifierFacts);
    const storedFixed = new Map();
    for (const roll of draft?.fixedBonusRows ? sourceRolls : initialRolls) {
      const definition = standardBonus(roll.label);
      if (definition && !storedFixed.has(definition.key)) storedFixed.set(definition.key, roll);
    }
    const fixedDraft = new Map((draft?.fixedBonusRows ?? []).map((row) => [row.key, row]));
    const scoreInputs = new Map(scores);
    const appendBonusFlags = (row, roll) => {
      const flags = {};
      for (const [flag, filename, caption] of [["expertise", "square-letter-e", "Expertise"], ["proficiency", "square-letter-p", "Proficiency"]]) {
        const wrapper = document.createElement("label");
        wrapper.className = "creature-bonus-flag";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = Boolean(roll[flag]);
        input.setAttribute("aria-label", caption);
        wrapper.append(spellIcon(filename, caption), input);
        row.append(wrapper);
        flags[flag] = input;
      }
      return flags;
    };
    const fixedGrid = gridIn(rollGroup);
    const fixedRows = [];
    for (const ability of ABILITIES) {
      const group = document.createElement("div");
      group.className = "creature-fixed-bonus-group";
      const heading = document.createElement("strong");
      heading.textContent = ability.toUpperCase();
      group.append(heading);
      for (const definition of STANDARD_BONUSES.filter((entry) => entry.ability === ability)) {
        const existing = storedFixed.get(definition.key);
        const specific = listed.get(definition.key);
        const previous = abilityModifier(edited.stats[ability]);
        const current = abilityModifier(scoreInputs.get(ability).valueAsNumber);
        const initial = bonusValue(existing?.formula ?? "") ?? specific?.bonus ?? previous;
        const saved = fixedDraft.get(definition.key);
        const automatic = saved?.automatic ?? (!specific && !existing?.expertise && !existing?.proficiency && initial === previous);
        const row = document.createElement("div");
        row.className = "creature-fixed-bonus-row";
        const caption = document.createElement("label");
        caption.textContent = definition.kind === "test" ? "Test" : definition.kind === "save" ? "Záchrana" : definition.label;
        const input = document.createElement("input");
        input.id = `creature-bonus-${definition.key.replace(":", "-")}`;
        input.type = "number";
        input.step = "1";
        input.min = "-999999";
        input.max = "999999";
        input.value = saved?.value ?? (automatic ? current : initial) ?? "";
        input.setAttribute("aria-label", definition.label);
        caption.htmlFor = input.id;
        row.append(caption, input);
        const entry = { definition, existing, specific, input, automatic, ...appendBonusFlags(row, saved ?? existing ?? {}) };
        input.addEventListener("input", () => { entry.automatic = false; });
        fixedRows.push(entry);
        group.append(row);
      }
      fixedGrid.append(group);
    }
    for (const [ability, input] of scores) {
      input.addEventListener("input", () => {
        const modifier = abilityModifier(input.valueAsNumber);
        for (const row of fixedRows) {
          if (row.definition.ability === ability && row.automatic) row.input.value = modifier ?? "";
        }
      });
    }
    const customBonus = document.createElement("details");
    const customBonusTitle = document.createElement("summary");
    customBonusTitle.textContent = "Vlastní bonusové hody";
    customBonus.append(customBonusTitle);
    rollGroup.append(customBonus);
    const bonusGrid = gridIn(customBonus);
    const bonusRows = [];
    const appendBonusRoll = (roll = { label: "", formula: "" }) => {
      const row = document.createElement("div");
      row.className = "creature-bonus-editor-row";
      const label = field(row, "Název", displayedRoll(roll.label));
      let value = roll.formula;
      try {
        const parsed = parseDiceFormula(value);
        if (parsed.dice.size === 1 && parsed.dice.get(20) === 1) value = signed(parsed.bonus);
      } catch { /* Preserve spacer or legacy formula. */ }
      const formula = field(row, "Hod / bonus", value);
      formula.placeholder = "+2 nebo 2d6+3";
      const entry = { label, formula, ...appendBonusFlags(row, roll) };
      const remove = labeledButton(row, "−", "Odstranit bonusový hod", () => {
        bonusRows.splice(bonusRows.indexOf(entry), 1);
        row.remove();
      });
      remove.className = "creature-edit-remove";
      bonusRows.push(entry);
      bonusGrid.append(row);
      return label;
    };
    const customRolls = initialRolls.filter((roll) => !standardBonus(roll.label));
    for (const roll of customRolls) appendBonusRoll(roll);
    customBonus.open = draft?.customBonusOpen ?? Boolean(customRolls.length);
    button(customBonus, "+ Přidat vlastní hod", () => appendBonusRoll().focus());
    const readBonusRows = () => bonusRows.map(({ label, formula, expertise, proficiency }) => ({
      label: rollLabel(label.value.trim()), formula: formula.value.trim(),
      ...(expertise.checked ? { expertise: true } : {}),
      ...(proficiency.checked ? { proficiency: true } : {})
    }));
    const readFixedRows = () => fixedRows.map(({ definition, input, automatic, expertise, proficiency }) => ({
      key: definition.key, value: input.value, automatic,
      expertise: expertise.checked, proficiency: proficiency.checked
    }));
    const readFixedRolls = (stats) => fixedRows.map(({ definition, existing, specific, input, automatic, expertise, proficiency }) => {
      const baseline = abilityModifier(stats[definition.ability]);
      const bonus = automatic || !input.value ? baseline ?? (expertise.checked || proficiency.checked ? 0 : undefined) : input.valueAsNumber;
      if (bonus === undefined) return { definition, specific };
      if (!Number.isSafeInteger(bonus) || Math.abs(bonus) > 999999) throw new Error(`Zadej celou hodnotu bonusu pro ${definition.label}.`);
      const flags = expertise.checked || proficiency.checked;
      if (!existing && !specific && !flags && bonus === baseline) return { definition, specific, bonus };
      const previousFormula = existing?.formula ?? "";
      const formula = bonusValue(previousFormula) === bonus && /d/i.test(previousFormula)
        ? previousFormula : `1d20${signed(bonus)}`;
      parseDiceFormula(formula);
      const roll = { ...existing,
        label: existing?.label ?? (definition.kind === "skill" ? specific?.label ?? definition.label : definition.label),
        formula };
      if (expertise.checked) roll.expertise = true;
      else delete roll.expertise;
      if (proficiency.checked) roll.proficiency = true;
      else delete roll.proficiency;
      return { definition, specific, bonus, roll };
    });
    editorDraft = () => ({
      profile: profileRows.map(({ label, labelInput, input, primary }) =>
        ({ label: labelInput?.value ?? label, value: input.value, primary, custom: Boolean(labelInput) })),
      scores: Object.fromEntries(scores.map(([key, input]) => [key, input.value])),
      sections: groups.map(({ title, entries }) => ({
        title, entries: entries.map(({ name, body, rolls, metadata }) =>
          ({ label: name.value, lines: body.value, rollText: rolls.value, ...metadata }))
      })),
      bonusRollRows: readBonusRows(),
      fixedBonusRows: readFixedRows(),
      customBonusOpen: customBonus.open,
      visibleSpellSlots: readVisibleSlots(),
      checkboxGroups: readCheckboxGroups(),
      pickerOpen: picker.open
    });
    readDraft = () => {
      const title = name.value.trim();
      if (!title) throw new Error("Zadej název příšery.");
      const stats = Object.fromEntries(scores.map(([key, input]) => [key, input.value ? input.valueAsNumber : undefined]));
      const actions = groups.map(({ title, entries }) => ({
        title, entries: entries.map(({ name, body, metadata }) => ({
          label: name.value.trim() || undefined, lines: body.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
          ...metadata
        })).filter(({ label, lines }) => label || lines.length)
      })).filter(({ entries }) => entries.length);
      const actionRollsDraft = groups.flatMap(({ entries }) => entries.flatMap(({ name, rolls }) => {
        if (!rolls?.value.trim()) return [];
        const label = name.value.trim();
        if (!label) throw new Error("Akce s hody musí mít název.");
        return readRollLines(rolls.value, label + " · ");
      }));
      const fixed = readFixedRolls(stats);
      const custom = readBonusRows().filter(({ label, formula }) => label || formula).map((roll) => {
        const { label } = roll;
        let { formula } = roll;
        if (!label) throw new Error("Zadej název bonusového hodu.");
        if (standardBonus(label)) throw new Error(`Bonus pro ${label} uprav v pevném seznamu vlastností.`);
        if (/^[+-]?\d+$/.test(formula)) formula = `1d20${signed(Number(formula))}`;
        if (formula || !/^-+$/.test(label)) parseDiceFormula(formula);
        return { ...roll, formula };
      });
      const updatedRolls = [...fixed.flatMap(({ roll }) => roll ? [roll] : []), ...custom];
      updatedRolls.push(...actionRollsDraft);
      for (const spell of editSpellPicker.values()) {
        const source = `https://5e.tools/spells.html#${spell.hash}`;
        if (actions.some(({ entries }) => entries.some(({ lines }) => lines.includes(source)))) continue;
        const group = actions.find(({ title }) => title === "Akce");
        const entry = { label: spell.name, lines: spell.lines.map(plainDescription), spellLevel: spell.level, ...spell.rules };
        if (group) group.entries.push(entry);
        else actions.push({ title: "Akce", entries: [entry] });
        updatedRolls.push(...actionRolls(spell.name, spell.baseLines ?? spell.lines));
      }
      const previousOrder = new Map(edited.rolls.map(({ label, formula }, index) => [`${label}=${formula}`, index]));
      const rank = ({ label, formula }) => previousOrder.get(`${label}=${formula}`) ?? Infinity;
      if (!updatedRolls.some(({ formula }) => !formula) && updatedRolls.every((roll) => Number.isFinite(rank(roll)))) {
        updatedRolls.sort((a, b) => rank(a) - rank(b));
      }
      const profileOrder = [];
      const currentFacts = new Map();
      const labels = new Set(["Název", ...MODIFIER_FACTS].map(normalize));
      for (const { primary, label, labelInput, input } of profileRows) {
        if (primary) {
          profileOrder.push("");
          continue;
        }
        let heading = (labelInput?.value ?? label).trim();
        if (heading === LEGACY_LEVEL_FACT) heading = LEVEL_FACT;
        const key = normalize(heading);
        const value = input.value.trim();
        if (!key && !value) continue;
        if (!key) throw new Error("Zadej název základního údaje.");
        if (labels.has(key)) throw new Error(`Položka „${heading}“ je v základních údajích vícekrát.`);
        labels.add(key);
        profileOrder.push(heading);
        if (value) currentFacts.set(heading, value);
      }
      for (const [fact, kind] of [["Dovednosti", "skill"], ["Záchrany", "save"]]) {
        const entries = String(modifierFacts.get(fact) ?? "").split(/[,;]/).map((part) => part.trim()).filter((part) => {
          const pair = numberPairs(part)[0];
          if (!pair) return Boolean(part);
          const definition = standardBonus(kind === "save" ? `${pair[0]} · záchrana` : pair[0]);
          return definition?.kind !== kind;
        });
        for (const { definition, specific, bonus, roll } of fixed) {
          if (definition.kind !== kind || !roll) continue;
          if (!specific && !roll.expertise && !roll.proficiency && bonus === abilityModifier(stats[definition.ability])) continue;
          const label = specific?.label ?? (kind === "save" ? definition.ability.toUpperCase() : definition.label);
          entries.push(`${label} ${signed(bonus)}`);
        }
        if (entries.length) currentFacts.set(fact, entries.join(", "));
      }
      const initiative = currentFacts.get("Bonus iniciativy");
      const checkedGroups = readCheckboxGroups();
      if (checkboxGroups(checkedGroups).length !== checkedGroups.length) throw new Error("Zkontroluj název a počet zaškrtávacích políček (1–30).");
      const selectedSlots = readVisibleSlots();
      return { ...edited, name: title, stats, sections: actions, rolls: updatedRolls,
        ...(selectedSlots.length !== SPELL_SLOT_COUNTS.length || edited.visibleSpellSlots ? { visibleSpellSlots: selectedSlots } : {}),
        ...(checkedGroups.length || edited.checkboxGroups ? { checkboxGroups: checkedGroups } : {}),
        initiativeBonus: initiative && /^[+-]?\d+$/.test(initiative) ? Number(initiative)
          : details.has("Bonus iniciativy") ? undefined : edited.initiativeBonus,
        facts: [...currentFacts],
        ...(edited.profileOrder || profileOrder.join("\n") !== defaultFields.join("\n") ? { profileOrder } : {}) };
    };
    card.hidden = true;
    editor.hidden = false;
    edit.disabled = true;
    report("");
    name.focus();
  });
  get("creature-edit-cancel").addEventListener("click", () => {
    if (creating || params.get("edit") === "1") {
      OBR.popover.close(id).catch(console.error);
      return;
    }
    closeEditor();
    report("");
  });
  const snapshotEditor = () => ({
    base: edited, spells: editSpellPicker.values(), draft: editorDraft()
  });
  const restoreEditor = () => {
    edit.click();
    if (!detached) editorState = undefined;
  };
  const editorWindowButton = get("creature-edit-window");
  editorWindowButton.hidden = Boolean(detached) || creating;
  editorWindowButton.addEventListener("click", () => {
    if (!edited || detached) return;
    const original = edited;
    try {
      openBrowserEditor(params, snapshotEditor(), (updated) => saveEditedCreature(key, original, updated), (updated) => {
        if (!edited) render(updated);
      });
      closeEditor();
      report("");
    } catch (error) {
      console.error(error);
      report(error.message || "Editor se nepodařilo otevřít v novém okně.");
    }
  });
  editor.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!edited || !readDraft) return;
    const submit = editor.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const updated = readDraft();
      if (creating) {
        saveCreature(key, updated);
        await OBR.popover.close(id);
        return;
      }
      if (persist) await persist(edited, updated);
      else saveEditedCreature(key, edited, updated);
      if (detached) {
        OBR.popover.close(id).catch(console.error);
        return;
      }
      closeEditor();
      render(updated);
      report("Změny příšery jsou uložené.");
    } catch (error) {
      report(error.message || "Změny se nepodařilo uložit.");
    } finally { submit.disabled = false; }
  });

  add.hidden = Boolean(savedId) || creating;
  add.addEventListener("click", () => {
    if (!creature) return;
    try {
      const saved = saveCreature(key, creature);
      if (saved && saved.id !== creature.id) render(saved);
      add.disabled = true;
      report("Příšera je v bestiáři.");
    } catch (error) {
      console.error(error);
      report("Příšeru se nepodařilo uložit.");
    }
  });
  if (creating) {
    const stats = Object.fromEntries(ABILITIES.map((ability) => [ability, 10]));
    creature = editorState?.base ?? {
      ...normalizeStatblock({ name: "", ac: [10], hp: { average: 1 }, speed: { walk: 30 }, ...stats }),
      id: `custom:${createId()}`, facts: [
        ["AC", "10"], ["HP", "1"], ["Rychlost", "walk 30 ft."], ["Zdroj", "Vlastní příšera"]
      ]
    };
    title.textContent = "Vytvořit vlastní příšeru";
    restoreEditor();
    return;
  }
  if (savedId) {
    const saved = loadLibrary().find(({ id }) => id === savedId);
    if (saved) {
      render(saved);
      if (editorState) restoreEditor();
    }
    else report("Tato příšera v místním bestiáři chybí.");
    window.addEventListener("storage", (event) => {
      if (detached || (event.key !== key && event.key !== null) || edited) return;
      const next = readLibrary(key).find(({ id }) => id === savedId);
      if (next) render(next);
      else {
        card.hidden = true;
        edit.hidden = true;
        report("Tato příšera v místním bestiáři chybí.");
      }
    });
    return;
  }
  report("Hledám v bestiáři 5etools…");
  searchBestiary(query ?? "").then((results) => {
    if (!results.length) {
      report(`Příšeru „${query ?? ""}“ jsem nenašel.`);
      return;
    }
    for (const match of results) {
      const option = document.createElement("option");
      option.value = match.hash;
      option.textContent = `${match.name} · ${match.source}`;
      matches.append(option);
    }
    const matchesRow = get("creature-matches-row");
    const fullMatch = get("creature-match-full");
    matchesRow.hidden = false;
    matches.hidden = results.length === 1;
    if (results.some(({ hash }) => hash === params.get("match"))) matches.value = params.get("match");
    const load = async () => {
      const number = ++request;
      const match = results[matches.selectedIndex];
      if (!match) return;
      fullMatch.textContent = matches.selectedOptions[0].textContent;
      matches.title = fullMatch.textContent;
      report("Načítám statblock…");
      add.disabled = true;
      card.hidden = true;
      try {
        const next = await loadCreature(match);
        if (number !== request) return;
        const library = loadLibrary();
        const saved = library.find((entry) => sameOriginal(entry, next));
        if (saved) {
          render(saved);
        } else {
          let previewId = next.id;
          let suffix = 1;
          while (library.some(({ id }) => id === previewId)) previewId = `${next.id}:original-${suffix++}`;
          render({ ...next, id: previewId });
        }
        report("");
      } catch (error) {
        if (number !== request) return;
        report(error.message + " ");
        const link = document.createElement("a");
        link.href = `${BESTIARY_URL}#${match.hash}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Otevřít záznam na 5etools";
        status.append(link);
      }
    };
    matches.addEventListener("change", () => { scroll = 0; load(); });
    return load();
  }).catch((error) => {
    console.error(error);
    report("Katalog 5etools se nepodařilo načíst.");
  });
}
