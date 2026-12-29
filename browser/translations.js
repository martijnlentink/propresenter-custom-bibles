// Network access is restricted to public catalogue files and a user-requested
// version lookup. No pasted URL or local file ever becomes a request body.
const Translations = (() => {
  "use strict";
  const { check } = Bible;
  const catalogBase = "https://bible.helloao.org/api/";
  const versionBase = "https://nodejs.bible.com/api/bible/version/3.3?id=";
  const shortName = translation => translation.shortName?.trim() || translation.id.replace(/_$/, "").toUpperCase();
  // The complete download includes any additional books. The catalogue
  // reports them separately from the main book and chapter totals.
  const bookCount = t => (t.numberOfBooks || 0) + (t.numberOfApocryphalBooks || 0);
  const chapterCount = t => (t.totalNumberOfChapters || 0) + (t.totalNumberOfApocryphalChapters || 0);

  function externalLink(value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password) return url.href;
    } catch { /* Missing or non-URL licence field */ }
    return "";
  }

  function versionId(input) {
    const value = input.trim();
    if (/^[1-9]\d{0,7}$/.test(value)) return value;
    let url;
    try {
      url = new URL(value.includes("://") ? value : "https://" + value);
    } catch { return ""; }
    if (!/^(www\.)?bible\.com$/.test(url.hostname) || !/^https?:$/.test(url.protocol)
        || url.port || url.username || url.password) return "";
    const match = url.pathname.match(/^\/(?:[\w-]+\/)?(?:bible|versions)\/([1-9]\d{0,7})(?:[/-]|$)/i);
    return match?.[1] || "";
  }

  // This is a regular user-initiated download, never a fetch. Restricted or
  // missing offline packages must not be substituted with guessed URLs.
  function archiveLink(data) {
    const offline = data.offline;
    if (!offline?.url || offline.require_email_agreement || offline.agreement_version) return "";
    const url = externalLink(offline.url.startsWith("//") ? "https:" + offline.url : offline.url);
    if (!url) return "";
    const { origin, pathname } = new URL(url);
    const match = pathname.match(/^\/bible\/text\/offline\/(\d+)-\d+\.zip$/i);
    return origin === "https://offline-bibles-cdn.youversionapi.com" && match?.[1] === String(data.id)
      ? url : "";
  }

  function version(data, expectedId) {
    check(data && Array.isArray(data.books) && data.books.length && data.language
          && (!expectedId || String(data.id) === expectedId), "That link did not return a readable Bible version.");
    const books = data.books.filter(book => book.text !== false && Bible.validCode(book.usfm)).map(book => ({
      code: book.usfm, name: book.human, long: book.human_long, abbr: book.abbreviation,
      refs: (book.chapters || []).map(c => c.usfm).filter(ref => /^[A-Z0-9]{3}\.\d+(?:_\d+)?$/.test(ref))
    }));
    check(books.length && (data.local_title || data.title), "That edition has no text to import.");
    return {
      id: data.id, title: data.title, name: data.local_title || data.title,
      abbreviation: data.abbreviation, display: data.local_abbreviation || data.abbreviation,
      iso: data.language.iso_639_3, language: data.language.name, direction: data.language.text_direction,
      publisher: data.publisher?.local_name || data.publisher?.name,
      copyright: data.copyright_short?.text || data.copyright_long?.text,
      licenseUrl: externalLink(data.publisher?.url), archive: archiveLink(data), books
    };
  }

  async function getJSON(url, source, signal, maxBytes) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const response = await fetch(url, {
        credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: controller.signal
      });
      if (!response.ok) throw new Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let size = 0;
      let text = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) {
          await reader.cancel();
          throw new Error();
        }
        text += decoder.decode(value, { stream: true });
      }
      return JSON.parse(text + decoder.decode());
    } catch {
      throw new Error(`Couldn't read ${source}. Check your connection or try again later. You can also import a file directly.`);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
    }
  }

  async function lookup(input, signal) {
    const id = versionId(input);
    check(id, "Paste the address of a Bible.com chapter or version, such as bible.com/bible/206/GEN.1.WEBUS.");
    return version(await getJSON(versionBase + id, "this Bible.com version", signal, 3_000_000), id);
  }

  async function catalog(signal) {
    const data = await getJSON(catalogBase + "available_translations.json", "the library", signal, 8_000_000);
    const translations = data.translations?.filter(t =>
      t.id && /^[\w-]+$/.test(t.id) && t.name && t.language && bookCount(t) > 0);
    check(translations?.length, "The library has no readable translations. Please try again later.");
    return translations;
  }

  function fromComplete(data) {
    const t = data?.translation;
    const invalid = "Choose a complete translation from the Free Use Bible library (complete.simple.json).";
    check(t?.name && typeof t.id === "string" && Array.isArray(data.books), invalid);
    const books = data.books.map(book => {
      check(Array.isArray(book.chapters) && (!book.numberOfChapters || book.chapters.length === book.numberOfChapters),
        `Incomplete book ${book.id}. Download this translation again.`);
      return {
        code: book.id, name: book.name || book.commonName, long: book.title, abbr: book.shortName,
        chapters: book.chapters.map(({ chapter }) => {
          check(Array.isArray(chapter?.content), invalid);
          const items = [];
          for (const part of chapter.content) {
            if (part.type !== "heading" && part.type !== "verse") continue;
            check(typeof part.text === "string", invalid);
            if (part.type === "heading") items.push({ text: part.text });
            else {
              check(part.number != null, invalid);
              items.push({ number: part.number, text: part.text });
            }
          }
          return { number: chapter.number, items };
        })
      };
    });
    const display = shortName(t);
    const meta = {
      title: t.englishName, name: t.name, abbreviation: display, display,
      iso: t.language, language: t.languageEnglishName || t.languageName,
      direction: t.textDirection, licenseUrl: externalLink(t.licenseUrl),
      copyright: [t.name, t.license?.publicDomain ? "Public domain" : ""]
        .filter(Boolean).join(" · ")
    };
    const result = Bible.prepare(meta, books);
    check(result.books.length >= bookCount(t) && result.chapters >= chapterCount(t),
      "This translation is incomplete. Download it again before continuing.");
    return result;
  }

  async function download(id, signal) {
    check(/^[\w-]+$/.test(id), "Choose a translation from the list.");
    const data = await getJSON(catalogBase + id + "/complete.simple.json", "the selected translation", signal, 80_000_000);
    check(data.translation?.id === id, "The library returned a different Bible. Please try again.");
    return fromComplete(data);
  }

  return { lookup, catalog, download, externalLink, version, fromComplete, shortName, bookCount };
})();
