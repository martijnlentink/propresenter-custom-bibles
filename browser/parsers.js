// Read source documents as data. Never insert a source node into the page.
const Parsers = (() => {
  "use strict";
  const { check } = Bible;
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  function decode(bytes, name) {
    try { return utf8.decode(bytes); }
    catch { throw new Error(`Could not read ${name}. Choose an intact, UTF-8 Bible file.`); }
  }

  // The same offline chapter format as propresenter_bible/services/decoder.py.
  function readYves(bytes, name) {
    const data = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      const pair = i ^ 1;
      const byte = bytes[pair < bytes.length ? pair : i];
      data[i] = (byte >>> 5) | (byte << 3);
    }
    return decode(data, name);
  }

  function htmlChapter(text, filename) {
    // A template has inert contents, including images and scripts. Collect only
    // text inside chapter headings and verse contents, excluding notes.
    const template = document.createElement("template");
    template.innerHTML = text;
    const root = template.content;
    const chapters = root.querySelectorAll(".chapter[data-usfm]");
    check(chapters.length === 1, `Expected one Bible chapter in ${filename}.`);
    const chapter = chapters[0];
    const ref = chapter.dataset.usfm;
    const match = ref.match(/^([A-Z0-9]{3})\.(\d+)(?:_\d+)?$/);
    check(match, `Unrecognized chapter reference in ${filename}.`);
    const version = chapter.closest("[data-vid], [data-iso6393]")?.dataset;
    const items = [];
    const byVerse = new Map();
    for (const note of chapter.querySelectorAll(".note,script,style")) note.remove();
    for (const element of chapter.querySelectorAll(".heading, .verse")) {
      if (element.classList.contains("heading")) {
        if (!element.parentElement.closest(".heading, .verse") && element.textContent.trim()) {
          items.push({ text: element.textContent.trim() });
        }
        continue;
      }
      const label = element.querySelector(".label")?.textContent.trim();
      const digits = [...element.classList].filter(c => /^v\d+$/.test(c)).map(c => c.slice(1));
      const key = element.dataset.usfm || digits.join("-") || label;
      const block = element.closest("div");
      let verse = byVerse.get(key);
      // A labelled span starts a verse. Subsequent unlabelled spans contribute
      // lines, even in a different paragraph. Distinguish split labels 2a/2b.
      if (!verse || (label && label !== verse.label)) {
        const fallback = digits.length > 1 ? digits[0] + "-" + digits.at(-1) : digits[0];
        const number = label && /\p{N}/u.test(label) ? label : fallback;
        if (!number) continue;
        verse = { number, label, text: "", block };
        byVerse.set(key, verse);
        items.push(verse);
      }
      for (const content of element.querySelectorAll(".content")) {
        if (content.parentElement.closest(".content")) continue;
        if (verse.block !== block) verse.text += "\n";
        verse.block = block;
        verse.text += content.textContent;
      }
    }
    // Do not retain references to parsed DOMs across an entire translation.
    for (const item of items) {
      if (item.number != null) {
        item.text = Bible.clean(item.text);
        delete item.block;
        delete item.label;
      }
    }
    return {
      ref, code: match[1], number: Number(match[2]), items,
      id: version?.vid, iso: version?.iso6393
    };
  }

  function parseXML(text, rootName, name) {
    check(!/<!DOCTYPE|<!ENTITY/i.test(text), `Unsupported XML declaration in ${name}.`);
    const doc = new DOMParser().parseFromString(text, "application/xml");
    check(doc.documentElement.localName === rootName && !doc.querySelector("parsererror"),
      `${name} is not valid ${rootName} XML.`);
    return doc;
  }

  // Read USX 2 and 3. Rebuild the same simple USX 2 that the desktop app
  // emits. Do not copy comments, executable markup, notes or end milestones.
  function usxBook(text, name) {
    const doc = parseXML(text, "usx", name);
    const code = doc.querySelector("book")?.getAttribute("code")?.toUpperCase();
    check(Bible.validCode(code), `Missing or invalid book code in ${name}.`);
    const paragraph = style => doc.querySelector(`para[style="${style}"]`)?.textContent.trim();
    const book = {
      code, name: paragraph("toc2") || paragraph("h"), long: paragraph("toc1"), abbr: paragraph("toc3"), chapters: []
    };
    for (const node of doc.querySelectorAll("note, figure, sidebar, char[style='va'], char[style='vp']")) node.remove();
    let chapter;
    let verse;
    function collect(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (verse) verse.text += node.data;
      } else if (node.localName === "verse") {
        verse = null;
        if (node.hasAttribute("eid")) return;
        check(chapter, `A verse precedes its chapter in ${name}.`);
        const number = node.getAttribute("number");
        check(number, `A verse has no number in ${name}.`);
        verse = { number, text: "" };
        chapter.items.push(verse);
      } else if (node.localName === "optbreak") {
        if (verse) verse.text += "\n";
      } else {
        for (const child of node.childNodes) collect(child);
      }
    }
    for (const el of doc.documentElement.children) {
      if (el.localName === "chapter") {
        verse = null;
        chapter = null;
        if (el.hasAttribute("eid")) continue;
        chapter = { number: el.getAttribute("number"), items: [] };
        book.chapters.push(chapter);
      } else if (el.localName === "para" || el.localName === "table") {
        if (!chapter) continue;
        const style = el.getAttribute("style") || "";
        if (/^(s|ms|is|mr|r|d|sr|sp|cl)\d*$/.test(style) && !el.querySelector("verse")) {
          if (el.textContent.trim()) chapter.items.push({ text: el.textContent.trim() });
          verse = null;
        } else {
          if (verse) verse.text += "\n";
          collect(el);
        }
      }
    }
    for (const ch of book.chapters) {
      for (const part of ch.items) part.text = part.text.trim();
    }
    return book;
  }

  function dblMetadata(text) {
    const doc = parseXML(text, "DBLMetadata", "metadata.xml");
    const get = selector => doc.querySelector(selector)?.textContent.trim();
    return {
      title: get("identification > name"), name: get("identification > nameLocal") || get("identification > name"),
      abbreviation: get("identification > abbreviation"), display: get("identification > abbreviationLocal"),
      iso: get("language > iso"), language: get("language > name"), direction: get("language > scriptDirection"),
      publisher: get("contact > rightsHolder"), copyright: get("copyright > statement"),
      licenseUrl: Translations.externalLink(get("contact > rightsHolderURL")),
      books: [...doc.querySelectorAll("bookNames > book")].map(b => ({
        code: b.getAttribute("code"), name: b.querySelector("short")?.textContent,
        long: b.querySelector("long")?.textContent, abbr: b.querySelector("abbr")?.textContent
      }))
    };
  }

  return { decode, readYves, htmlChapter, usxBook, dblMetadata };
})();
