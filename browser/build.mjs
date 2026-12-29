// Maintenance only. The checked-in page works directly from disk, including offline.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";

const file = path => new URL(path, import.meta.url);
const read = path => readFileSync(file(path), "utf8").replace(/\r\n/g, "\n");
const sync = process.argv.includes("--sync");

function asset(path, expected) {
  if (sync) writeFileSync(file(path), expected);
  else if (read(path) !== expected) throw new Error(`${path} is stale. Run npm run sync.`);
}

mkdirSync(file("vendor"), { recursive: true });
const license = read("node_modules/fflate/LICENSE");
asset("vendor/fflate.js", `/* fflate · ${license}*/\n${read("node_modules/fflate/umd/index.js")}\n`);
const choices = JSON.parse(read("../Resources/available_bibles.json"))
  .map(({internalAbbreviation, name, language}) => [internalAbbreviation, name, language]);
asset("windows-slots.js", `// Generated from Resources/available_bibles.json by npm run sync.
const windowsSlots = [
${choices.map(choice => "  " + JSON.stringify(choice)).join(",\n")}
];
`);

// Inline only our known local resources. Keep a restrictive CSP, even when shared
// as one HTML file. Hash normalized LF text, as parsed by the browser.
const hashes = [];
const digest = text => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const styles = read("styles.css");
let html = read("index.html")
  .replace('<link rel="stylesheet" href="styles.css">', () => `<style>${styles}</style>`)
  .replace(/<script src="([\w./-]+\.js)"><\/script>/g, (_, path) => {
    const source = read(path);
    if (/<\/script/i.test(source)) throw new Error(`Unexpected closing script tag in ${path}`);
    hashes.push(digest(source));
    return `<script>${source}</script>`;
  });
html = html.replace("script-src 'self'", "script-src " + hashes.join(" "))
           .replace("style-src 'self'", "style-src " + digest(styles));
mkdirSync(file("../dist"), { recursive: true });
writeFileSync(file("../dist/Bible-Importer.html"), html);
console.log("Built dist/Bible-Importer.html");
