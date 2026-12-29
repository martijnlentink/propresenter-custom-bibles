// All sources use the same small model. Only validated book codes and newly
// constructed XML are written to the archive, never file paths supplied by a ZIP.
const Bible = (() => {
  "use strict";

  const encoder = new TextEncoder();
  const order = ("GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB " +
    "PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL " +
    "MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS " +
    "1PE 2PE 1JN 2JN 3JN JUD REV").split(" ");

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function xml(value) {
    return String(value ?? "").replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function clean(text) {
    return text.replace(/¶/g, "").replace(/[^\S\n]+/g, " ")
      .replace(/ +([.,!:;])/g, "$1")
      .replace(/(["'“”‘’«»‹›„‚]) +(["'“”‘’«»‹›„‚.,!:;])/g, "$1$2")
      .replace(/ *\n */g, "\n").trim();
  }

  const validCode = code => /^[A-Z0-9]{3}$/.test(code) && !/^(?:AUX|CON|NUL|PRN)$/.test(code);
  const numberOf = chapter => Number(chapter.number);
  const sortIndex = code => order.includes(code) ? order.indexOf(code) : order.length;

  function prepare(meta, books) {
    check(books.length, "No Bible books were found. Choose a Bible ZIP, USX books or a chapter folder.");
    const seen = new Set();
    let chapters = 0;
    let verses = 0;
    for (const book of books) {
      check(validCode(book.code), `Unrecognized book code “${book.code}”.`);
      check(!seen.has(book.code), `The book ${book.code} occurs twice. Choose one translation at a time.`);
      seen.add(book.code);
      book.chapters.sort((a, b) => numberOf(a) - numberOf(b));
      let previous = -1;
      check(book.chapters.length, `No chapters found in ${book.code}.`);
      for (const chapter of book.chapters) {
        const ref = `${book.code} ${chapter.number}`;
        check(/^\d{1,4}$/.test(chapter.number), `Invalid chapter number in ${ref}.`);
        check(numberOf(chapter) !== previous, `There are two copies of ${ref}. Select only one.`);
        previous = numberOf(chapter);
        chapters++;
        let hasText = false;
        for (const part of chapter.items) {
          if (part.number == null) continue;
          check(String(part.number).trim() && String(part.number).length < 64, `Missing or invalid verse number in ${ref}.`);
          verses++;
          if (part.text.trim()) hasText = true;
        }
        check(hasText, `No readable verses in ${ref}. Check that the source is complete.`);
      }
    }
    return { meta, books, chapters, verses };
  }

  function renderBook(book) {
    const chunks = [`<usx version="2.0"><book code="${book.code}">${book.code}</book>`];
    for (const chapter of book.chapters) {
      chunks.push(`<chapter number="${numberOf(chapter)}" style="c"/>`);
      for (const part of chapter.items) {
        chunks.push(part.number == null
          ? `<para style="s1">${xml(part.text)}</para>`
          : `<para style="p"><verse number="${xml(part.number)}" style="v"/>${xml(part.text)}</para>`);
      }
    }
    return chunks.join("") + "</usx>";
  }

  function tag(name, value) {
    return `<${name}>${xml(value)}</${name}>`;
  }

  function metadata(meta, books) {
    const identity = tag("name", meta.title || meta.name) + tag("nameLocal", meta.name)
      + tag("abbreviation", meta.abbreviation) + tag("abbreviationLocal", meta.display);
    const used = new Set();
    const names = books.map(book => {
      const long = book.long || book.name || book.code;
      let short = book.name || book.code;
      if (used.has(short)) short = used.has(long) ? `${long} (${book.code})` : long;
      used.add(short);
      return `<book code="${book.code}">${tag("long", long)}${tag("short", short)}${tag("abbr", book.abbr || book.code)}</book>`;
    });
    const codes = books.map(book => `<book code="${book.code}"/>`);
    // Match Resources/metadata.xml without its example-specific names and credits.
    return `<DBLMetadata revision="1" type="text" typeVersion="1.2">
<identification>${identity}</identification>
<agencies><etenPartner>NON-DBL</etenPartner></agencies>
<language>${tag("iso", meta.iso)}${tag("name", meta.language)}${tag("scriptDirection", meta.direction)}</language>
<bookNames>${names.join("")}</bookNames>
<contents><bookList id="1" default="yes">${identity}${tag("description", meta.name)}${tag("range", books.length + " books")}<books>${codes.join("")}</books></bookList></contents>
<contact>${tag("rightsHolder", meta.publisher)}${tag("rightsHolderLocal", meta.publisher)}<rightsHolderAbbreviation/>${tag("rightsHolderURL", meta.licenseUrl)}</contact>
${meta.copyright ? "<copyright>" + tag("statement", meta.copyright) + "</copyright>" : ""}
<promotion/><format>text/xml</format></DBLMetadata>`;
  }

  function rvMetadata(meta, internal) {
    // The misspelling "Metdata" is intentional and matches ProPresenter.
    return "<RVBibleMetdata>" + tag("name", meta.name) + tag("abbreviation", internal)
      + tag("displayAbbreviation", meta.display)
      + "<version>1</version><revision>0</revision><licenseType>0</licenseType><license/></RVBibleMetdata>";
  }

  function filename(display) {
    const name = display.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/^[. ]+|[. ]+$/g, "");
    return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) || !name ? "Bible" : name;
  }

  function packageFiles(bible, meta, registration) {
    check(meta.name && meta.display, "Enter a name and a short label for this Bible.");
    const files = {};
    const root = registration ? (registration.id || crypto.randomUUID()) + "/" : "";
    const internal = registration?.slot || meta.abbreviation;
    const add = (path, text) => { files[root + path] = encoder.encode(text); };
    // Include the explicit directory entry emitted by shutil.make_archive.
    files[root + "USX_1/"] = new Uint8Array();
    add("metadata.xml", metadata(meta, bible.books));
    add("rvmetadata.xml", rvMetadata(meta, internal));
    for (const book of bible.books) add(`USX_1/${book.code}.usx`, renderBook(book));
    if (registration) {
      const { preferences, slot } = registration;
      check(preferences.available.some(([code]) => code === slot), "Choose an unused Bible slot.");
      check(!/[|\r\n]/.test(meta.name), "Remove the vertical bar or line break from the Bible name.");
      const entry = [root.slice(0, -1), slot, meta.name, "1"].join("|");
      files["BibleData.proPref"] = encoder.encode(preferences.append(entry));
    }
    return files;
  }

  function pack(...args) {
    return fflate.zipSync(packageFiles(...args), { level: 6 });
  }

  // Keep the rest of the user's preferences intact, including other settings,
  // BOM and line endings. Only accept one well-formed InstalledBiblesNew array.
  function readPreferences(text) {
    const matches = [...text.matchAll(/^(?:\uFEFF)?[ \t]*InstalledBiblesNew[ \t]*=[ \t]*(\[(?:\s|"(?:[^"\\]|\\.)*"|,)*\])(?=[ \t]*;?[ \t]*\r?$)/gm)];
    const invalid = "Choose the current BibleData.proPref from your ProPresenter Bibles folder.";
    check(matches.length === 1 && text.match(/^\uFEFF?[ \t]*InstalledBiblesNew[ \t]*=/gm)?.length === 1, invalid);
    const match = matches[0];
    let entries;
    try { entries = JSON.parse(match[1]); } catch { throw new Error(invalid); }
    check(entries.every(entry => typeof entry === "string" && entry.split("|").length >= 4), invalid);
    const used = new Set(entries.map(entry => entry.split("|")[1].trim().toUpperCase()));
    const available = windowsSlots.filter(([code]) => !used.has(code.toUpperCase()));
    check(available.length, "No unused free Bible slots remain.");
    const end = match.index + match[0].length - 1;
    return {
      available, entries,
      replace: next => text.slice(0, end + 1 - match[1].length) + JSON.stringify(next) + text.slice(end + 1),
      append: entry => text.slice(0, end) + (entries.length ? ", " : "") + JSON.stringify(entry) + text.slice(end)
    };
  }

  return { check, clean, validCode, sortIndex, prepare, renderBook, packageFiles, pack, filename, readPreferences };
})();
