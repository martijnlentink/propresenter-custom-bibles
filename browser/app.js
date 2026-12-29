(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const count = n => n.toLocaleString("en-US");
  const steps = ["choose", "review", "ready"];
  let step = "choose";
  let currentVersion, translations, selected, bible, preferences;
  let maxResults = 25;
  let task;
  const setText = (id, value) => { $(id).textContent = value || ""; };

  function showStep(next) {
    step = next;
    steps.forEach((id, i) => {
      $(id).hidden = next !== id;
      const marker = all(".steps span")[i];
      marker.classList.toggle("done", i < steps.indexOf(next));
      if (next === id) marker.setAttribute("aria-current", "step");
      else marker.removeAttribute("aria-current");
    });
    $("error").hidden = true;
    $((next === "ready") ? "ready-guide" : "guide-content").append($("instructions"));
    document.querySelector(".steps").scrollIntoView({ block: "nearest" });
    $(next).querySelector('h2[tabindex="-1"]:not([hidden]), button[aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  function progress(current, total) {
    const bar = document.querySelector("progress");
    bar.max = total;
    bar.value = current;
    setText("status", `Reading Bible files · ${count(current)} of ${count(total)}`);
  }

  // A cancelled or superseded request cannot populate the next view.
  async function run(label, action, done) {
    if (task) return;
    const controller = new AbortController();
    task = controller;
    $("error").hidden = true;
    $("busy").hidden = false;
    const screen = $(step);
    screen.inert = true;
    setText("status", label);
    document.querySelector("progress").removeAttribute("value");
    $("busy").scrollIntoView({ block: "nearest" });
    $("cancel").focus({ preventScroll: true });
    try {
      await new Promise(resolve => setTimeout(resolve, 20));
      controller.signal.throwIfAborted();
      const data = await action(controller.signal);
      controller.signal.throwIfAborted();
      screen.inert = false;
      done(data);
    } catch (error) {
      if (!controller.signal.aborted) {
        setText("error", error.message || "Could not read this Bible. Please try another copy.");
        $("error").hidden = false;
        $("error").scrollIntoView({ block: "nearest" });
      }
    } finally {
      if (task === controller) {
        screen.inert = false;
        $("busy").hidden = true;
        task = null;
      }
    }
  }

  $("cancel").onclick = () => {
    task?.abort();
    $(step).inert = false;
    task = null;
    $("busy").hidden = true;
  };

  function credit(id, text, url) {
    setText(id, text);
    if (!Translations.externalLink(url)) return;
    const link = document.createElement("a");
    link.href = url;
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    link.textContent = "Source and terms ↗";
    $(id).append(link);
  }

  function panel(id) {
    $("error").hidden = true;
    for (const button of all("[data-panel]")) {
      const active = id === button.dataset.panel;
      button.setAttribute("aria-pressed", active);
      $(button.dataset.panel).hidden = !active;
    }
    if (id === "catalog") {
      if (translations) renderResults();
      else loadLibrary();
    }
  }
  for (const button of all("[data-panel]")) button.onclick = () => panel(button.dataset.panel);

  // Bible.com: a metadata request followed by an explicit browser download.
  function resetVersion() {
    currentVersion = null;
    $("example-line").hidden = false;
    $("version").hidden = true;
    $("error").hidden = true;
    $("archive").removeAttribute("href");
  }
  $("address").oninput = resetVersion;
  $("lookup").onsubmit = event => {
    event.preventDefault();
    resetVersion();
    run("Looking up this translation…", signal => Translations.lookup($("address").value, signal), meta => {
      currentVersion = meta;
      $("example-line").hidden = true;
      $("version").hidden = false;
      setText("version-label", meta.display?.slice(0, 7));
      setText("version-title", meta.name);
      setText("version-info", [meta.language, meta.books.length + " books"].filter(Boolean).join(" · "));
      credit("version-credit", meta.copyright || meta.publisher, meta.licenseUrl);
      $("available").hidden = !meta.archive;
      $("unavailable").hidden = !!meta.archive;
      if (meta.archive) $("archive").href = meta.archive;
      $("version-title").focus();
    });
  };
  $("example").onclick = () => {
    $("address").value = "https://www.bible.com/bible/206/GEN.1.WEBUS";
    $("lookup").requestSubmit();
  };
  $("alternative").onclick = () => {
    $("search").value = currentVersion?.iso || "";
    selected = null;
    panel("catalog");
  };

  // Search the downloaded listing locally. Only the chosen edition is fetched.
  function loadLibrary() {
    $("retry").hidden = false;
    run("Loading translations…", Translations.catalog, data => {
      translations = data;
      $("retry").hidden = true;
      renderResults();
      $("search").focus();
    });
  }
  const normalized = value => String(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  function renderResults() {
    if (!translations) return;
    const query = normalized($("search").value.trim());
    const words = query.split(/\s+/);
    const matches = translations.filter(t => {
      const index = normalized([t.id, t.name, t.shortName, t.englishName, t.languageName,
        t.languageEnglishName, t.language].join(" "));
      return words.every(word => index.includes(word));
    });
    const exact = t => query && [t.id, t.shortName, t.language, t.languageName, t.languageEnglishName, t.name]
      .some(value => normalized(value) === query);
    if (query) matches.sort((a, b) => Number(exact(b)) - Number(exact(a)));
    $("results").replaceChildren();
    setText("matches", `${count(matches.length)} ${matches.length === 1 ? "translation" : "translations"}`);
    if (!matches.length) {
      setText("results", "No matches. Try a language name, a shorter search or another source.");
    }
    for (const t of matches.slice(0, maxResults)) {
      const row = document.createElement("button");
      row.className = "edition";
      row.setAttribute("aria-pressed", t === selected);
      const label = document.createElement("span");
      const title = document.createElement("strong");
      title.dir = "auto";
      title.textContent = t.name;
      const subtitle = document.createElement("small");
      const books = Translations.bookCount(t);
      subtitle.textContent = [t.languageEnglishName || t.languageName, Translations.shortName(t),
        books + (books === 1 ? " book" : " books")].filter(Boolean).join(" · ");
      label.append(title, subtitle);
      row.append(label);
      row.onclick = () => {
        selected = t;
        for (const button of all(".edition")) button.setAttribute("aria-pressed", button === row);
        showSelection();
        $("selection").scrollIntoView({ block: "nearest" });
      };
      $("results").append(row);
    }
    $("more").hidden = matches.length <= maxResults;
    showSelection();
  }
  function showSelection() {
    $("selection").hidden = !selected;
    if (!selected) return;
    const license = selected.license?.publicDomain ? "Public domain" : "Check the terms for your use";
    credit("library-credit", selected.name + " · " + license, selected.licenseUrl);
  }
  $("search").oninput = () => {
    selected = null;
    maxResults = 25;
    renderResults();
    $("results").scrollTop = 0;
  };
  $("more").onclick = () => {
    const previous = maxResults;
    maxResults += 25;
    renderResults();
    $("results").children[previous]?.focus();
  };
  $("retry").onclick = loadLibrary;
  $("get-edition").onclick = () => run("Reading this translation…",
    signal => Translations.download(selected.id, signal), review);

  // Files are read only after selection or a drop. Clear the input so the
  // same file can be selected again after a mistake.
  function readFiles(files, fromLink) {
    run("Opening Bible files…", signal => BibleFiles.load(files, fromLink ? currentVersion : null, progress, signal), review);
  }
  for (const button of all("[data-pick]")) button.onclick = () => $(button.dataset.pick).click();
  for (const input of all('input[type="file"]')) {
    input.onchange = () => {
      const files = Array.from(input.files);
      input.value = "";
      if (!files.length) return;
      if (input.id === "pref-input") choosePreferences(files[0]);
      else readFiles(files, input.id === "zip-input" || input.id === "zip-folder");
    };
  }
  for (const target of all(".drop")) {
    target.ondragover = event => { event.preventDefault(); target.classList.add("over"); };
    target.ondragleave = () => target.classList.remove("over");
    target.ondrop = event => {
      event.preventDefault();
      target.classList.remove("over");
      readFiles(Array.from(event.dataTransfer.files), target.id === "zip-drop");
    };
  }
  for (const type of ["dragover", "drop"]) {
    document.addEventListener(type, event => {
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
    });
  }

  function review(data) {
    bible = data;
    const { meta, books, chapters, verses } = data;
    $("get-details").hidden = !!meta.name || !/^[1-9]\d{0,7}$/.test(meta.id);
    setText("counts", `${books.length} ${books.length === 1 ? "book" : "books"} · ${count(chapters)} ch. · ${count(verses)} ${verses === 1 ? "verse" : "verses"}`);
    $("name").value = meta.name || "";
    $("display").value = meta.display || "";
    $("iso").value = meta.iso || "";
    $("language").value = meta.language || "";
    if (!meta.language && meta.iso) {
      try { $("language").value = new Intl.DisplayNames(["en"], { type: "language" }).of(meta.iso); }
      catch { /* Leave unknown language names editable. */ }
    }
    $("direction").value = meta.direction === "rtl" ? "rtl" : "ltr";
    $("language-details").open = false;
    languageChanged();
    credit("review-credit", meta.copyright || meta.publisher, meta.licenseUrl);
    $("book-select").replaceChildren(...books.map((book, i) => new Option(book.name || book.code, i)));
    updateBook();
    showStep("review");
  }
  $("fill-details").onclick = () => {
    run("Looking up book names…", signal => Translations.lookup(String(bible.meta.id), signal), meta => {
      BibleFiles.applyNames(bible.books, meta);
      review({ ...bible, meta });
    });
  };
  function languageChanged() {
    const name = $("language").value.trim();
    const iso = $("iso").value.trim();
    setText("language-summary", name || iso ? "Language settings · " + (name || iso) : "Optional language settings");
    $("verses").dir = $("direction").value;
  }
  for (const id of ["language", "iso", "direction"]) $(id).oninput = languageChanged;
  function updateBook() {
    const book = bible.books[$("book-select").value];
    $("chapter-select").replaceChildren(...book.chapters.map((chapter, i) => new Option("Ch. " + chapter.number, i)));
    preview();
  }
  function preview() {
    const book = bible.books[$("book-select").value];
    const chapter = book.chapters[$("chapter-select").value];
    const container = $("verses");
    container.replaceChildren();
    for (const item of chapter.items) {
      const p = document.createElement(item.number == null ? "strong" : "p");
      if (item.number != null) {
        const number = document.createElement("sup");
        number.textContent = item.number;
        p.append(number);
      }
      p.append(item.text);
      container.append(p);
    }
    container.scrollTop = 0;
  }
  $("book-select").onchange = updateBook;
  $("chapter-select").onchange = preview;

  function details() {
    const display = $("display").value.trim();
    return {
      ...bible.meta, name: $("name").value.trim(), display,
      abbreviation: bible.meta.abbreviation || display,
      language: $("language").value.trim() || "Undetermined",
      iso: $("iso").value.trim().toLowerCase() || "und",
      direction: $("direction").value
    };
  }

  function revoke(id) {
    const link = $(id);
    if (link.href) URL.revokeObjectURL(link.href);
    link.removeAttribute("href");
    link.removeAttribute("download");
  }
  function makeDownload(id, bytes, name) {
    revoke(id);
    const link = $(id);
    link.href = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    link.download = name;
  }
  function resetRegistration() {
    preferences = null;
    $("registration").hidden = true;
    $("registered").hidden = true;
    $("make-windows").hidden = false;
    $("windows-sideload").open = false;
    revoke("windows-file");
  }
  $("create").onsubmit = event => {
    event.preventDefault();
    const meta = details();
    run("Creating your Bible file…", () => Bible.pack(bible, meta), bytes => {
      const name = Bible.filename(meta.display) + ".rvbible";
      makeDownload("download-file", bytes, name);
      makeDownload("sideload-file", bytes, name);
      setText("filename", `${name} · ${(bytes.length / 1e6).toFixed(2)} MB`);
      $("filename").dataset.file = $("filename").textContent;
      $("filename").dataset.title = meta.name;
      resetRegistration();
      showStep("ready");
      platform($("windows-zip").hidden ? "mac" : "windows");
    });
  };

  $("edit").onclick = () => {
    revoke("download-file");
    revoke("sideload-file");
    resetRegistration();
    showStep("review");
  };
  for (const button of all(".back")) {
    button.onclick = () => {
      bible = null;
      $("verses").replaceChildren();
      $("book-select").replaceChildren();
      revoke("download-file");
      revoke("sideload-file");
      resetRegistration();
      showStep("choose");
    };
  }

  function choosePreferences(file) {
    $("registration").hidden = true;
    $("registered").hidden = true;
    $("make-windows").hidden = false;
    revoke("windows-file");
    run("Checking available slots…", async () => {
      Bible.check(file.size <= 2_000_000, "Choose the original BibleData.proPref.");
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      return Bible.readPreferences(text);
    }, prefs => {
      preferences = prefs;
      $("registration").hidden = false;
      $("slot").replaceChildren(...prefs.available.map(([code, name, language]) =>
        new Option(`${code} · ${language} · ${name}`, code)));
      $("slot").focus();
    });
  }
  $("slot").onchange = () => {
    revoke("windows-file");
    $("registered").hidden = true;
    $("make-windows").hidden = false;
  };
  $("make-windows").onclick = () => {
    const meta = details();
    run("Creating a Windows ZIP…", () => Bible.pack(bible, meta, { preferences, slot: $("slot").value }), bytes => {
      makeDownload("windows-file", bytes, Bible.filename(meta.display) + "-Windows.zip");
      $("registered").hidden = false;
      $("make-windows").hidden = true;
      $("windows-file").focus();
    });
  };

  function platform(os) {
    const mac = os === "mac";
    for (const button of all("[data-os]")) button.setAttribute("aria-pressed", button.dataset.os === os);
    setText("open-path", mac ? "In Finder, press Shift + Command + G. Paste this path and press Return."
      : "Press Windows + R and paste this path.");
    setText("path", mac ? "~/Library/Application Support/RenewedVision/RVBibles/v2"
      : "%ProgramData%\\RenewedVision\\ProPresenter\\Bibles");
    setText("path-hint", mac ? "Older installations may use /Library/Application Support/RenewedVision/RVBibles/v2 without the ~."
      : "After creating your Bible file, use the Windows ZIP to register it with BibleData.proPref.");
    $("windows-zip").hidden = $("windows-sideload").hidden = mac;
    $("mac-copy").hidden = $("mac-reopen").hidden = !mac;
    $("download-file").hidden = !mac;
    setText("filename", mac ? $("filename").dataset.file : $("filename").dataset.title);
    $("ready").querySelector("h2").textContent = mac ? "Your Bible is ready" : "Ready to register";
    $("download-file").className = mac ? "primary" : "secondary";
    $("copy-path").querySelector("span").textContent = "Copy";
  }
  for (const button of all("[data-os]")) button.onclick = () => platform(button.dataset.os);
  $("guide").onclick = () => {
    $("guide-content").append($("instructions"));
    $("help").showModal();
  };
  $("close-guide").onclick = () => $("help").close();
  $("help").onclose = () => {
    if (step === "ready") $("ready-guide").append($("instructions"));
  };
  $("copy-path").onclick = async () => {
    try {
      await navigator.clipboard.writeText($("path").textContent);
      $("copy-path").querySelector("span").textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents($("path"));
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      $("copy-path").querySelector("span").textContent = "Press Ctrl/Cmd + C";
    }
  };

  platform(/Mac/i.test(navigator.platform) ? "mac" : "windows");
  $("startup").hidden = !!(window.fflate && Bible && Translations && Parsers && BibleFiles && windowsSlots);
})();
