import { timeoutSignal } from "./browser-compat.js?v=0.12.47";
const OFFICIAL = "https://raw.githubusercontent.com/5etools-mirror-3/5etools-src/main/data/spells/";
const SUPPLEMENTS = "https://raw.githubusercontent.com/TheGiddyLimit/homebrew/master/collection/";
const PACKS = {
  GHPG: "Ghostfire Gaming; Grim Hollow - Player's Guide - 2014.json",
  GrimHollowPG24: "Ghostfire Gaming; Grim Hollow - Player's Guide - 2024.json",
  HumblewoodCampaignSetting: "Hit Point Press; Humblewood Campaign Setting.json",
  ValdaPlayerPack2: "Mage Hand Press; Valda's Spire of Secrets - Player Pack 2.json",
  HelianasGuidetoMonsterHunting: "Loot Tavern; Heliana's Guide To Monster Hunting.json"
};
const EDITIONS = { XPHB: "PHB 2024", PHB: "PHB 2014" };
const requests = new Map();
const normalize = (text) => text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");

function readJson(url) {
  if (!requests.has(url)) {
    requests.set(url, fetch(url, { signal: timeoutSignal(10000) }).then((response) => {
      if (!response.ok) throw new Error(`Katalog kouzel: HTTP ${response.status}`);
      return response.json();
    }).catch((error) => {
      requests.delete(url);
      throw error;
    }));
  }
  return requests.get(url);
}

function spellFile(file) {
  return typeof file === "string" && /^spells-[\w-]+\.json$/i.test(file);
}

function packRecords(data) {
  const sources = new Map((data._meta?.sources ?? []).map(({ json, full }) => [json, full]));
  return (data.spell ?? []).filter(({ name, source }) => typeof name === "string" && typeof source === "string")
    .map((spell) => ({
      spell,
      hash: [spell.name, spell.source].map((part) => encodeURIComponent(part.trim().toLowerCase())).join("_"),
      sourceLabel: EDITIONS[spell.source] ?? sources.get(spell.source) ?? spell.source
    }));
}

async function officialRecords() {
  const index = await readJson(OFFICIAL + "index.json");
  const results = await Promise.allSettled([...new Set(Object.values(index).filter(spellFile))]
    .map((file) => readJson(OFFICIAL + file)));
  if (!results.some(({ status }) => status === "fulfilled")) throw new Error("Hlavní katalog kouzel není dostupný.");
  return results.flatMap((result) => result.status === "fulfilled" ? packRecords(result.value) : []);
}

function oneTypo(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  const shorter = a.length > b.length ? b : a;
  const longer = a.length > b.length ? a : b;
  let first = 0;
  while (first < shorter.length && shorter[first] === longer[first]) first++;
  if (shorter.length !== longer.length) return shorter.slice(first) === longer.slice(first + 1);
  return shorter.slice(first + 1) === longer.slice(first + 1) ||
    (shorter[first] === longer[first + 1] && shorter[first + 1] === longer[first] &&
      shorter.slice(first + 2) === longer.slice(first + 2));
}

export async function searchSpells(query) {
  const target = normalize(query);
  if (!target) return [];
  const results = await Promise.allSettled([
    officialRecords(),
    ...Object.values(PACKS).map(async (file) => packRecords(await readJson(SUPPLEMENTS + encodeURIComponent(file))))
  ]);
  if (!results.some(({ status }) => status === "fulfilled")) throw new Error("Katalog kouzel není dostupný.");
  const records = new Map(results.flatMap((result) => result.status === "fulfilled"
    ? result.value.map((entry) => [entry.hash, entry]) : []));
  const scored = [];
  for (const entry of records.values()) {
    const names = [entry.spell.name, ...(Array.isArray(entry.spell.alias) ? entry.spell.alias : [])]
      .filter((name) => typeof name === "string").map(normalize);
    if (names.includes(target)) scored.push({ entry, rank: 0 });
    else if (names.some((name) => name.includes(target))) scored.push({ entry, rank: 1 });
    else if (target.length >= 5 && names.some((name) => oneTypo(name, target))) scored.push({ entry, rank: 2 });
  }
  const rank = Math.min(...scored.map((item) => item.rank));
  return scored.filter((item) => item.rank === rank).map(({ entry }) => entry).sort((a, b) =>
    a.spell.name.localeCompare(b.spell.name) ||
    Number(b.spell.source === "XPHB") - Number(a.spell.source === "XPHB") ||
    Number(b.spell.source === "GrimHollowPG24") - Number(a.spell.source === "GrimHollowPG24") ||
    a.sourceLabel.localeCompare(b.sourceLabel));
}

export async function loadSpell(source, hash, name) {
  const pack = Object.keys(PACKS).find((key) => key.toLowerCase() === source.toLowerCase());
  let data;
  if (pack) {
    data = await readJson(SUPPLEMENTS + encodeURIComponent(PACKS[pack]));
  } else {
    const index = await readJson(OFFICIAL + "index.json");
    const key = Object.keys(index).find((candidate) => candidate.toLowerCase() === source.toLowerCase());
    if (!spellFile(index[key])) throw new Error("Zdroj kouzla chybí.");
    data = await readJson(OFFICIAL + index[key]);
  }
  const expected = normalize(decodeURIComponent(hash.slice(0, hash.lastIndexOf("_"))));
  const spell = data.spell.find((entry) => normalize(entry.name) === expected && entry.source.toLowerCase() === source.toLowerCase()) ??
    data.spell.find((entry) => normalize(entry.name) === normalize(name));
  if (!spell) throw new Error("Kouzlo nebylo nalezeno.");
  return spell;
}
