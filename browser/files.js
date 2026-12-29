// File import is intentionally independent of network access, even if a chapter
// has a Bible.com ID. Optional metadata is supplied by the caller.
const BibleFiles = (() => {
  "use strict";
  const { check } = Bible;
  const maxInput = 90 * 1024 * 1024;
  const maxExpanded = 140 * 1024 * 1024;
  const maxFiles = 6000;
  const chapterName = /^([a-z0-9]{3})\.(\d+(?:_\d+)?)(?:\.html?)?$/i;
  const yvesName = /(?:^|\/)([a-z0-9]{3})\/(\d+(?:_\d+)?)\.yves$/i;
  const basename = path => path.split("/").at(-1);

  function kind(path) {
    const name = basename(path);
    if (!name || path.startsWith("__MACOSX/") || name.startsWith(".")) return;
    if (yvesName.test(path)) return "yves";
    if (/\.usx$/i.test(name)) return "usx";
    if (/^metadata\.xml$/i.test(name)) return "metadata";
    if (/^(?:version|metadata)\.json$/i.test(name)) return "version";
    if (chapterName.test(name) || /\.html?$/i.test(name)) return "chapter";
  }

  function archiveEntries(bytes) {
    let count = 0;
    let size = 0;
    const names = new Set();
    let files;
    try {
      files = fflate.unzipSync(bytes, {
        filter(entry) {
          const path = entry.name;
          check(++count <= maxFiles, "Too many files in this ZIP. Choose a single Bible.");
          check(!/^[a-zA-Z]:|^\/|\\|\0/.test(path) && !path.split("/").includes(".."),
            "Unsafe path in this ZIP. Please choose another copy.");
          if (!kind(path)) return false;
          check(!names.has(path), `Duplicate file in this ZIP: ${basename(path)}.`);
          names.add(path);
          check(entry.compression !== 0 || entry.size === entry.originalSize, "Damaged file in this ZIP.");
          size += entry.originalSize;
          check(entry.originalSize <= 12 * 1024 * 1024 && size <= maxExpanded, "This ZIP expands to too much data.");
          return true;
        }
      });
    } catch (error) {
      if (error.constructor === Error && !("code" in error)) throw error;
      throw new Error("Could not open this ZIP. Choose the original, unencrypted Bible download.");
    }
    return Object.entries(files).map(([path, data]) => ({ path, bytes: async () => data }));
  }

  function parseJSON(text) {
    try { return JSON.parse(text); }
    catch { throw new Error("This JSON file is incomplete or unreadable. Please select a fresh download."); }
  }

  function chapterRef(path) {
    const match = path.match(yvesName) || basename(path).match(chapterName);
    return match && match[1].toUpperCase() + "." + match[2];
  }

  function applyNames(books, meta) {
    const names = new Map((meta?.books || []).map((b, i) => [b.code, { ...b, i }]));
    const index = book => names.get(book.code)?.i ?? (names.size + Bible.sortIndex(book.code));
    books.sort((a, b) => index(a) - index(b) || a.code.localeCompare(b.code));
    for (const book of books) {
      const match = names.get(book.code);
      book.name = match?.name || book.name || book.code;
      book.long = match?.long || book.long || book.name;
      book.abbr = match?.abbr || book.abbr || book.code;
    }
  }

  // Reading thousands of small files one round trip at a time is slow in
  // desktop browsers. Limit simultaneous reads and keep yielding to the UI.
  async function* readBatches(source, signal) {
    const batchSize = 12;
    for (let start = 0; start < source.length; start += batchSize) {
      signal.throwIfAborted();
      const batch = source.slice(start, start + batchSize);
      const data = await Promise.all(batch.map(file => file.bytes()));
      for (let i = 0; i < batch.length; i++) yield [start + i, batch[i].path, data[i]];
    }
  }

  async function load(selection, version, progress, signal) {
    const files = Array.from(selection);
    check(files.length && files.length <= maxFiles, "Select a single Bible or a folder of Bible chapters.");
    check(files.reduce((sum, f) => sum + f.size, 0) <= maxInput, "Choose files totalling less than 90 MB.");
    let entries = files.map(file => ({
      path: file.webkitRelativePath || file.name, bytes: async () => new Uint8Array(await file.arrayBuffer())
    }));
    const first = entries[0];
    check(files.length === 1 || !entries.some(e => !e.path.includes("/") && /\.zip$/i.test(e.path)),
      "Choose one ZIP at a time, without additional files.");
    const isArchive = files.length === 1 && /\.zip$/i.test(first.path);
    if (isArchive) {
      entries = archiveEntries(await first.bytes());
    } else if (files.length === 1 && /\.json$/i.test(first.path)) {
      check(!version, "Choose the ZIP downloaded for the selected Bible.com version.");
      return Translations.fromComplete(parseJSON(Parsers.decode(await first.bytes(), first.path)));
    }
    const byKind = type => entries.filter(e => kind(e.path) === type);
    const metadata = [...byKind("metadata"), ...byKind("version")];
    check(metadata.length <= 1, "There are multiple sets of Bible details. Choose a single translation folder.");
    if (metadata.length && !version) {
      const entry = metadata[0];
      const text = Parsers.decode(await entry.bytes(), entry.path);
      version = kind(entry.path) === "metadata" ? Parsers.dblMetadata(text) : Translations.version(parseJSON(text));
    }
    const usx = byKind("usx");
    const html = byKind("chapter");
    // A desktop download folder can contain both unpacked Yves and matching
    // decoded chapter files. Prefer the decoded copy without double-counting it.
    const decoded = new Set(html.map(e => chapterRef(e.path)));
    const chapters = [...html, ...byKind("yves").filter(e => !decoded.has(chapterRef(e.path)))];
    check(!(usx.length && chapters.length), "Choose either USX books or downloaded chapters, not both at once.");
    check(!version?.id || chapters.length, "Choose the Bible.com ZIP for this version, or import USX using My files.");
    const source = usx.length ? usx : chapters;
    check(source.length, "No supported Bible files found. Choose USX books, a Bible ZIP or a downloaded chapter folder.");

    const books = [];
    const chapterBooks = new Map();
    const refs = new Set();
    let id = version?.id;
    let iso = version?.iso;
    let lastYield = 0;
    for await (const [i, path, bytes] of readBatches(source, signal)) {
      if (performance.now() - lastYield > 65) {
        progress(i, source.length);
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
      signal.throwIfAborted();
      const name = basename(path);
      if (usx.length) {
        books.push(Parsers.usxBook(Parsers.decode(bytes, name), name));
        continue;
      }

      const text = kind(path) === "yves" ? Parsers.readYves(bytes, name) : Parsers.decode(bytes, name);
      const ch = Parsers.htmlChapter(text, name);
      const expected = chapterRef(path);
      check(!expected || ch.ref === expected, `${name} contains ${ch.ref}. Choose an unmodified Bible download.`);
      check(!id || !ch.id || String(id) === ch.id,
        "These chapters belong to a different translation. Choose the matching ZIP or a single Bible folder.");
      check(!iso || !ch.iso || iso === ch.iso, "These files contain more than one language.");
      id ||= ch.id;
      iso ||= ch.iso;
      refs.add(ch.ref);
      if (!chapterBooks.has(ch.code)) chapterBooks.set(ch.code, { code: ch.code, chapters: [] });
      chapterBooks.get(ch.code).chapters.push(ch);
    }
    books.push(...chapterBooks.values());
    const missing = (version?.books || []).flatMap(b => b.refs || []).filter(ref => !refs.has(ref));
    check(!missing.length, `This download is incomplete. Missing ${missing[0]}${missing.length > 1 ? " and " + (missing.length - 1) + " more" : ""}. Choose a fresh ZIP.`);

    applyNames(books, version);
    const folder = files[0].webkitRelativePath?.split("/")[0];
    const display = version?.display || version?.abbreviation || (/^(yves|USX_1)$/i.test(folder) ? "" : folder || "");
    const meta = { ...version, display, iso, id };
    return Bible.prepare(meta, books);
  }

  return { load, applyNames };
})();
