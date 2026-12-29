import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, firefox, webkit } from "playwright";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";

const source = new URL("../index.html", import.meta.url).href;
const portable = new URL("../../dist/Bible-Importer.html", import.meta.url).href;
const engine = process.env.TEST_BROWSER || "chromium";
let browser;
before(async () => { browser = await ({ chromium, firefox, webkit })[engine].launch(); });
after(async () => { await browser?.close(); });

async function open(t, url = portable) {
  const page = await browser.newPage({ acceptDownloads: true });
  const errors = [];
  const unexpected = [];
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, [], "uncaught page errors");
    assert.deepEqual(unexpected, [], "unexpected network requests");
  });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(7500);
  // Never send a real network request in the regression suite.
  await page.route(/^https?:/, route => {
    unexpected.push(route.request().url());
    return route.abort();
  });
  await page.goto(url);
  assert.equal(await page.locator("#startup").isVisible(), false);
  return page;
}

const jsonResponse = json => ({ json, headers: { "Access-Control-Allow-Origin": "*" } });
const file = (name, data) => ({ name, buffer: Buffer.from(data), mimeType: "application/octet-stream" });
const zip = files => file("Bible.zip", zipSync(Object.fromEntries(
  Object.entries(files).map(([path, text]) => [path, strToU8(text)]))));
const verse = (number, content) => `<span class="verse v${number}"><span class="label">${number}</span><span class="content">${content}</span></span>`;
const chapter = (number, html, id = 206) =>
  `<div data-vid="${id}" data-iso6393="eng"><div class="chapter" data-usfm="GEN.${number}">${html}</div></div>`;
const usx = `<usx version="3.0"><book code="GEN" style="id">GEN</book>
  <para style="toc2">Genesis</para><chapter number="1" sid="GEN 1" style="c"/>
  <para style="s1">A &amp; B</para>
  <para style="p"><verse number="1" sid="GEN 1:1" style="v"/>Test <char style="it">verse</char><note>private</note>.<verse eid="GEN 1:1"/></para>
  <chapter eid="GEN 1"/></usx>`;
const version = {
  id: 206, title: "Test", local_title: "Test & Co.", abbreviation: "engTEST", local_abbreviation: "TEST",
  language: { name: "English", iso_639_3: "eng", text_direction: "ltr" },
  books: [{ usfm: "GEN", human: "Genesis", chapters: [{ usfm: "GEN.1" }, { usfm: "GEN.2" }] }],
  offline: { url: "//offline-bibles-cdn.youversionapi.com/bible/text/offline/206-102.zip" }
};

async function download(page, selector) {
  if (selector === "#download-file") await page.click('[data-os="mac"]');
  const pending = page.waitForEvent("download");
  await page.click(selector);
  const result = await pending;
  assert.equal(await result.failure(), null);
  return { name: result.suggestedFilename(), entries: unzipSync(await readFile(await result.path())) };
}

for (const url of [source, portable]) {
  test(`${url.split("/").at(-1)} opens without a server or any network requests`, async t => {
    const page = await open(t, url);
    const ids = await page.locator("[id]").evaluateAll(elements => elements.map(el => el.id));
    assert.equal(new Set(ids).size, ids.length);
    await page.click("#guide");
    await page.click('[data-os="mac"]');
    assert.match(await page.innerText("#path"), /^~\/Library\/Application Support\/RenewedVision\/RVBibles\/v2$/);
    await page.click('[data-os="windows"]');
    assert.equal(await page.innerText("#path"), "%ProgramData%\\RenewedVision\\ProPresenter\\Bibles");
    await page.click("#close-guide");
    await page.setViewportSize({ width: 360, height: 720 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}

test("Bible.com resolves a version, offers a normal ZIP link and validates the returned chapters", async t => {
  const page = await open(t);
  await page.route("https://nodejs.bible.com/api/bible/version/3.3?id=206", route => route.fulfill(jsonResponse(version)));
  await page.fill("#address", "https://www.bible.com/nl/versions/206-test");
  await page.click("#lookup button[type=submit]");
  await page.locator("#archive").waitFor();
  assert.equal(await page.getAttribute("#archive", "href"), "https:" + version.offline.url);
  await page.setInputFiles("#zip-input", zip({ "GEN.1": chapter(1, verse(1, "Sample"), 99) }));
  await page.locator("#error").waitFor();
  assert.match(await page.innerText("#error"), /different translation/);
  await page.setInputFiles("#zip-input", zip({ "GEN.1": chapter(1, verse(1, "Sample")) }));
  await page.waitForFunction(() => document.querySelector("#error").textContent.includes("GEN.2"));
  const text = '<div><span class="heading">Creation</span></div><div>' +
    verse(1, " In the beginning  , God. ") + "</div>";
  await page.setInputFiles("#zip-input", zip({
    "test/GEN.2": chapter(2, verse(1, "Other &amp; text.")), "test/GEN.1": chapter(1, text)
  }));
  await page.locator("#review").waitFor();
  assert.equal(await page.inputValue("#name"), "Test & Co.");
  await page.selectOption("#chapter-select", "1");
  assert.match(await page.innerText("#verses"), /Other & text/);
  await page.click("#create .primary");
  const { name, entries } = await download(page, "#download-file");
  assert.equal(name, "TEST.rvbible");
  assert.deepEqual(Object.keys(entries).sort(), ["USX_1/", "USX_1/GEN.usx", "metadata.xml", "rvmetadata.xml"]);
  // The first chapter is the Python golden test, followed by chapter 2.
  assert.equal(strFromU8(entries["USX_1/GEN.usx"]), '<usx version="2.0"><book code="GEN">GEN</book>' +
    '<chapter number="1" style="c"/><para style="s1">Creation</para>' +
    '<para style="p"><verse number="1" style="v"/>In the beginning, God.</para>' +
    '<chapter number="2" style="c"/><para style="p"><verse number="1" style="v"/>Other &amp; text.</para></usx>');
  assert.match(strFromU8(entries["rvmetadata.xml"]), /<RVBibleMetdata><name>Test &amp; Co\.<\/name><abbreviation>engTEST/);
  assert.doesNotMatch(strFromU8(entries["metadata.xml"]), /NBV21|kjv|<!--/i);
});

test("restricted, missing and unrelated download links stay unavailable", async t => {
  const page = await open(t);
  for (const offline of [null, { url: null }, { ...version.offline, require_email_agreement: true },
    { url: "https://example.org/bible/text/offline/206-102.zip" }, { url: version.offline.url.replace("206-", "99-") }]) {
    const link = await page.evaluate(data => Translations.version(data).archive, { ...version, offline });
    assert.equal(link, "");
  }
  await page.route("https://nodejs.bible.com/**", route => route.fulfill(jsonResponse({ ...version, offline: null })));
  await page.click("#example");
  await page.locator("#unavailable").waitFor();
  assert.equal(await page.locator("#archive").getAttribute("href"), null);
});

test("invalid addresses are never fetched, and failed lookups leave local import usable", async t => {
  const page = await open(t);
  await page.fill("#address", "https://www.bible.com.evil.example/bible/206/GEN.1");
  await page.click("#lookup button[type=submit]");
  await page.locator("#error").waitFor();
  assert.match(await page.innerText("#error"), /Paste the address/);
  await page.route("https://nodejs.bible.com/**", route => route.abort());
  await page.click("#example");
  await page.waitForFunction(() => document.querySelector("#error").textContent.includes("connection"));
  await page.click('[data-panel="local"]');
  await page.setInputFiles("#file-input", file("GEN.usx", usx));
  await page.locator("#review").waitFor();
});

test("library search works by language, retrieves only the selected Bible and preserves RTL", async t => {
  const page = await open(t);
  const translation = { id: "ara_demo", language: "ara", name: "مثال", shortName: "DEMO",
    languageEnglishName: "Arabic", numberOfBooks: 1, totalNumberOfChapters: 1, textDirection: "rtl" };
  const complete = { translation, books: [{ id: "MAT", name: "متى", chapters: [{ chapter: {
    number: 1, content: [{ type: "heading", text: "Title" }, { type: "verse", number: 1, text: "نص المثال" }]
  } }] }] };
  const base = "https://bible.helloao.org/api/";
  await page.route(base + "available_translations.json", route =>
    route.fulfill(jsonResponse({ translations: [translation,
      { id: "B", language: "eng", name: "Other", numberOfBooks: 66, numberOfApocryphalBooks: 15 },
      { id: "C", language: "eng", name: "Empty", numberOfBooks: 0 }] })));
  await page.route(base + "ara_demo/complete.simple.json", route => route.fulfill(jsonResponse(complete)));
  await page.click('[data-panel="catalog"]');
  await page.locator(".edition").first().waitFor();
  assert.equal(await page.locator(".edition").count(), 2);
  assert.match(await page.locator(".edition").last().innerText(), /81 books/);
  await page.fill("#search", "araBIC");
  assert.equal(await page.locator(".edition").count(), 1);
  await page.click(".edition");
  await page.click("#get-edition");
  await page.locator("#review").waitFor();
  assert.match(await page.innerText("#verses"), /نص المثال/);
  assert.equal(await page.locator("#verses").getAttribute("dir"), "rtl");
  await page.click("#create .primary");
  const { entries } = await download(page, "#download-file");
  assert.match(strFromU8(entries["metadata.xml"]), /<scriptDirection>rtl<\/scriptDirection>/);
  assert.match(strFromU8(entries["USX_1/MAT.usx"]), /نص المثال/);
});

test("offline USX conversion and Windows package preserve the original index and unused slots", async t => {
  const page = await open(t);
  await page.context().setOffline(true);
  await page.click('[data-panel="local"]');
  await page.setInputFiles("#file-input", file("GEN.usx", usx));
  await page.fill("#name", "Lent & Easter");
  await page.fill("#display", "LE");
  await page.click("#create .primary");
  const regular = await download(page, "#download-file");
  const gen = strFromU8(regular.entries["USX_1/GEN.usx"]);
  assert.match(gen, /<para style="s1">A &amp; B<\/para>/);
  assert.match(gen, /Test verse\./);
  assert.doesNotMatch(gen, /private|eid=|sid=/);
  await page.click('[data-os="windows"]');
  assert.ok(await page.isVisible('[data-pick="pref-input"]'));
  assert.equal(await page.isVisible("#sideload-file"), false);
  await page.click("#windows-sideload > summary");
  assert.match(await page.innerText("#windows-sideload"), /Every time ProPresenter starts.*entire Bible.*new folder/);
  assert.deepEqual(await download(page, "#sideload-file"), regular);
  const prefs = '\uFEFFOther=true;\r\nInstalledBiblesNew=["000|rva|Bible [old] | edition|1"];\r\nTheme="A";\r\n';
  await page.setInputFiles("#pref-input", file("BibleData.proPref", prefs));
  await page.locator("#slot").waitFor();
  assert.equal(await page.locator('#slot option[value="RVA"]').count(), 0);
  await page.selectOption("#slot", "BKR");
  await page.click("#make-windows");
  const { name, entries } = await download(page, "#windows-file");
  assert.equal(name, "LE-Windows.zip");
  const updated = Buffer.from(entries["BibleData.proPref"]).toString("utf8");
  const folder = Object.keys(entries).find(path => path.endsWith("/rvmetadata.xml")).split("/")[0];
  assert.match(folder, /^[0-9a-f-]{36}$/);
  assert.equal(updated, prefs.replace('"];', `", "${folder}|BKR|Lent & Easter|1"];`));
  assert.equal(strFromU8(entries[folder + "/USX_1/GEN.usx"]), gen);
  assert.match(strFromU8(entries[folder + "/rvmetadata.xml"]), /<abbreviation>BKR<\/abbreviation><displayAbbreviation>LE/);
  await page.click("#ready .back");
  await page.locator("#choose").waitFor();
  assert.equal(await page.getAttribute("#windows-file", "href"), null);
});

test("Yves input handles an odd byte count and UTF-8, and a cached folder prefers the decoded copy", async t => {
  const page = await open(t);
  // A synthetic, single-verse chapter in the same format as the Python decoder.
  const bytes = Buffer.from("jIfOLWwELI1ubkSnDWwOLKyORE6MBI4spSxurq3MRKeo6MXJRCaHxy2Mx85uhywOBM2NbG4sp27ORE6srG7OBEQmh8cObs0sbAQsjW5uRKcsjaxMRI0mx+WHDm7NLIfHDm7NLGwELI1ubkSn7WyOzc2sRI7px4yMHgRy84cTbuUsDsfN5YcObs0sh8eM5c4th8eM5c4txw==", "base64");
  await page.click('[data-panel="local"]');
  await page.setInputFiles("#file-input", file("books.zip", zipSync({ "GEN/1.yves": bytes })));
  await page.locator("#review").waitFor();
  assert.match(await page.innerText("#verses"), /Odd 📘/);
  await page.click("#review .back");
  await page.setInputFiles("#file-input", file("cached.zip", zipSync({
    "test/yves/GEN/1.yves": bytes, "test/GEN.1": strToU8(chapter(1, verse(1, "Cached")))
  })));
  await page.locator("#review").waitFor();
  assert.match(await page.innerText("#verses"), /Cached/);
  // Metadata lookup for a local file is opt-in. The source text must stay local.
  await page.route("https://nodejs.bible.com/api/bible/version/3.3?id=206", route => {
    assert.equal(route.request().method(), "GET");
    assert.equal(route.request().postData(), null);
    return route.fulfill(jsonResponse(version));
  });
  await page.click("#fill-details");
  await page.locator("#get-details").waitFor({ state: "hidden" });
  assert.equal(await page.inputValue("#name"), "Test & Co.");
  assert.match(await page.innerText("#verses"), /Cached/);
});

test("verse ranges, continuation lines, note removal and inert markup survive HTML import", async t => {
  const page = await open(t);
  const html = chapter(1, `<div><span class="heading">A &amp; B</span></div>
    <div><span class="verse v3 v4"><span class="label">3-4</span>
      <span class="content">Start ¶  , </span><span class="note"><span class="content">omit</span></span>
      <span class="content">end<img src="https://example.org/never" onerror="window.unsafe = 1"></span></span></div>
    <div><span class="verse v3 v4"><span class="content">Line two</span></span></div>
    <div><span class="verse v5"><span class="label">-</span><span class="content">&lt;safe&gt;</span></span></div>`);
  await page.click('[data-panel="local"]');
  await page.setInputFiles("#file-input", zip({ "GEN.10": chapter(10, verse(1, "Last")), "GEN.1": html }));
  await page.locator("#review").waitFor();
  assert.equal(await page.locator("#chapter-select option").first().innerText(), "Ch. 1");
  assert.equal(await page.locator("#verses p").first().textContent(), "3-4Start, end\nLine two");
  assert.equal(await page.locator("#verses p").last().textContent(), "5<safe>");
  assert.equal(await page.locator("#verses img").count(), 0);
  assert.equal(await page.evaluate(() => window.unsafe), undefined);
});

test("invalid inputs do not produce partial downloads", async t => {
  const page = await open(t);
  await page.click('[data-panel="local"]');
  for (const [input, pattern] of [
    [zip({ "../GEN.usx": usx }), /Unsafe path/],
    [zip({ "GEN.usx": usx, "GEN2.usx": usx }), /occurs twice/],
    [file("GEN.usx", '<!DOCTYPE usx><usx/>'), /Unsupported XML/],
    [file("GEN.usx", "<usx><book>"), /not valid/],
    [file("GEN.usx", usx.replace('code="GEN"', 'code="../"')), /invalid book code/],
    [file("broken.zip", "not a zip"), /Could not open/],
    [file("incomplete.json", "{"), /incomplete/],
    [zip({ "GEN.1": chapter(2, verse(1, "Test")) }), /contains GEN.2/],
    [file("empty.html", chapter(1, "<div>Empty</div>")), /No readable verses/]
  ]) {
    await page.setInputFiles("#file-input", input);
    await page.locator("#error").waitFor();
    assert.match(await page.innerText("#error"), pattern);
    assert.equal(await page.locator("#review").isVisible(), false);
    assert.equal(await page.getAttribute("#download-file", "href"), null);
  }
  const rejected = await page.evaluate(() => ["", "InstalledBiblesNew=[123];", "InstalledBiblesNew=[];\nInstalledBiblesNew=[];"]
    .every(value => {
      try { Bible.readPreferences(value); return false; } catch { return true; }
    }));
  assert.ok(rejected);
});

test("a cancelled lookup never replaces a local import", async t => {
  const page = await open(t);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("https://nodejs.bible.com/**", async route => {
    await gate;
    await route.fulfill(jsonResponse(version));
  });
  const requested = page.waitForRequest("https://nodejs.bible.com/**");
  await page.click("#example");
  await requested;
  await page.click("#cancel");
  await page.click('[data-panel="local"]');
  await page.setInputFiles("#file-input", file("GEN.usx", usx));
  await page.locator("#review").waitFor();
  release();
  await page.click("#review .back");
  await page.click('[data-panel="online"]');
  assert.equal(await page.locator("#version").isVisible(), false);
});
