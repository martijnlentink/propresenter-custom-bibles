# Bible Importer for ProPresenter

Double-click **Bible-Importer.html** if you have the single-file edition.
From a repository download, extract the ZIP first and open **browser/index.html**
with the other files in the browser folder alongside it. Use a current desktop
browser. No sign-in, API key, browser extension, terminal or local server is needed.

## Choose a translation

| Source | What to do |
| --- | --- |
| **Bible.com** | Open [Bible versions](https://www.bible.com/versions), select a version and copy the address of a chapter or version page. Paste it into the importer and click **Find Bible**. If **Download ZIP** appears, save the ZIP, then drop it back onto the page. If it opens as a folder, select that folder instead. |
| **Browse library** | Search by language, name or abbreviation. Select an edition, check the source terms and click **Review Bible**. The [Free Use Bible library](https://bible.helloao.org/) supplies the translation directly. Its selection differs from Bible.com's. |
| **My files** | Drag in a ZIP or USX books, or use **Choose folder** for one translation from the desktop importer's `download` or `output` directory. This works offline. |

For a quick trial, click **World English Bible** under the link box, or search for
**Dutch** in the library. Use only material you are allowed to convert and display.
Review the source terms for any attribution or use requirements.

## Review and install

Check the book and chapter counts and preview several verses. Fill in the name
and abbreviation if missing, then click **Create Bible file**.

### Windows

Close ProPresenter and back up your whole Bibles folder. In the review step, click **Create Bible file**, then follow **Register manually with a Windows ZIP**. Select the current BibleData.proPref and an unused free Bible slot. Extract the generated ZIP and copy its UUID folder and updated BibleData.proPref together into %ProgramData%\RenewedVision\ProPresenter\Bibles. Reopen ProPresenter and check the Bible.

If you choose sideloading, copy the .rvbible archive into the sideload subfolder instead. ProPresenter unpacks it into a Bible folder on startup. Every time ProPresenter starts with the archive there, it copies the entire Bible into a new folder and keeps all previous copies. Disk usage grows with every startup. Registering through BibleData.proPref uses one stable folder. To stop repeat extraction, close ProPresenter, move the archive out of sideload and remove only duplicate UUID folders after checking they contain the same Bible. Keep a backup first.

### Mac

Select **macOS**, download the `.rvbible` file and leave it zipped.
Close ProPresenter and back up your Bibles. In Finder press Shift + Command + G
and paste `~/Library/Application Support/RenewedVision/RVBibles/v2`.
Older installations may use `/Library/Application Support/RenewedVision/RVBibles/v2`.
Copy the file there, reopen ProPresenter and verify several verses.

## Network and file handling

- Opening the page and converting local files require no network. Selecting a
  local file or folder gives the page read access to that selection. No files
  are uploaded. An optional **Look up names on Bible.com** button uses the
  version number found in local chapter files.
- A Bible.com lookup sends only the numeric version ID to `nodejs.bible.com`.
  Cross-origin browser requests to the main site's chapter pages and the ZIP
  host are restricted. The app uses a normal download link supplied by the
  version metadata, then reads the user's chosen copy. It does not retrieve
  web-only chapters or offer packages that require an agreement. If no ZIP is
  offered, try the library or an authorized local copy. No proxy or changes to
  browser security are involved.
- The library reads the [catalogue](https://bible.helloao.org/docs/reference/translations/)
  and [selected translation](https://bible.helloao.org/docs/reference/translations/simplified/)
  from public static JSON files at `bible.helloao.org`. Searches run on the device.
- Local inputs include USX 2/3 books, chapter HTML such as `GEN.1`, offline
  chapter ZIPs, and complete library files (`complete.simple.json`). A folder
  or ZIP can include `metadata.xml` for USX or `version.json` for chapter files.
  Local files without a book list can represent a partial Bible. Check the
  preview and counts. Use a single translation per import.
- Conversion retains book names when available, chapter and verse numbers,
  section headings and plain verse text. Notes, introductions, rich formatting
  and a search index are not included. The result is a ZIP containing
  `metadata.xml`, `rvmetadata.xml` and `USX_1/<book code>.usx`.
- The importer only creates downloads. Close the tab to discard the current import.

## Development

The checked-in static files work without a build. They can also be served as
ordinary static files. To build a portable HTML file or run tests, use Node.js
22 or newer and run the following from the `browser` folder.

```sh
npm ci
npx playwright install chromium
npm test
```

`npm run build` writes `dist/Bible-Importer.html` at the repository root.
It embeds the styles and scripts, including the MIT-licensed fflate library,
and hashes the scripts for the content security policy. Use `npm run sync`
after updating fflate or `Resources/available_bibles.json`. It refreshes the
vendored file with its license and the Windows slot list. Neither command
packages Bible content.

The browser tests run against local `file:` URLs and intercept network requests
with synthetic data. They exercise source and portable entry points, the
desktop parser's golden example, both output formats and error handling. To
test another engine, install it with Playwright, set `TEST_BROWSER` to
`firefox` or `webkit` and run `npm test`. Live source availability and a
ProPresenter installation are separate manual checks.
