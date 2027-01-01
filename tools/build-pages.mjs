// Builds the GitHub Pages site into _site. Every commit gets its own folder
// whose files never change, so a browser can never mix files of two versions:
//
//   manifest.json        points to the newest release
//   release.json         lets open rooms notice a newer release
//   v/<version>-<sha>/   the newest releases, for rooms that are still open
//   index.html, ...      the last version from before this layout, for rooms
//                        opened with it (can be dropped later)
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

const KEPT_RELEASES = 20;
const SITE = "_site";
const BASE = "/owlbearchat";
const SCRIPT = "tools/build-pages.mjs";
const NOT_PUBLISHED = [".github", ".gitignore", "tools", "README.md", "info.txt", "manifest.json",
  "package.json", "package-lock.json", "relay.js", "render.yaml"];

const git = (...args) => execFileSync("git", args, { maxBuffer: 2 ** 28 });
const lines = (...args) => git(...args).toString().split("\n").filter(Boolean);
const readManifest = (commit) => JSON.parse(git("show", `${commit}:manifest.json`));

function extract(commit, folder) {
  mkdirSync(folder, { recursive: true });
  const archive = git("archive", commit, "--", ".", ...NOT_PUBLISHED.map((path) => `:(exclude)${path}`));
  execFileSync("tar", ["-x", "-C", folder], { input: archive });
}

if (git("rev-parse", "--is-shallow-repository").toString().trim() === "true") {
  throw new Error("Sestavení potřebuje celou historii repozitáře (fetch-depth: 0).");
}

// The commit that introduced this script is the first one with the new layout.
const first = lines("log", "--first-parent", "--diff-filter=A", "--format=%H", "--", SCRIPT).at(-1);
if (!first) throw new Error(`${SCRIPT} ještě není v historii větve.`);
const legacy = lines("rev-parse", `${first}^1`)[0];
const commits = lines("rev-list", "--first-parent", `--max-count=${KEPT_RELEASES}`, "HEAD", `^${legacy}`);

rmSync(SITE, { recursive: true, force: true });
extract(legacy, SITE);
const releases = commits.map((commit) => {
  const release = `${readManifest(commit).version}-${commit.slice(0, 8)}`;
  extract(commit, `${SITE}/v/${release}`);
  return release;
});

const release = releases[0];
const manifest = readManifest("HEAD");
const publish = (path) => path.replace(`${BASE}/`, `${BASE}/v/${release}/`);
manifest.background_url = publish(manifest.background_url);
manifest.action.icon = publish(manifest.action.icon);
manifest.action.popover = publish(manifest.action.popover);
writeFileSync(`${SITE}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
writeFileSync(`${SITE}/release.json`, JSON.stringify({ release, publishedAt: Date.now() }) + "\n");
writeFileSync(`${SITE}/.nojekyll`, "");
console.log(`Vydání ${release}, ponecháno celkem ${releases.length}.`);
