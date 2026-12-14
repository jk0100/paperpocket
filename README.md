# PaperPocket

A small, private document scanner for your phone. Take photos of paper (or pick photos you already have), and PaperPocket finds the page, straightens it, cleans it up and saves all the pages as one PDF.

No ads, no account, no tracking, and nothing is uploaded. Every step runs on the phone, and it keeps working with no internet connection once it's installed.

## What it does

- **Scan or import.** The Scan button opens the phone's camera. Import picks one or many photos from your library.
- **Finds the page.** It spots the edges of the paper automatically. You can drag the four corner dots to fix them, with a magnifier under your finger for precision. "Find page" puts the detected corners back, and "Whole photo" uses the full picture.
- **Straightens it.** The page is flattened as if shot straight on, and it works out the page's real shape (so a tilted Letter page still comes out Letter-shaped).
- **Cleans it up.** Four looks:
  - **Auto:** bright white paper, shadows removed, colors kept.
  - **Black & white:** crisp, like a photocopy. Best for text.
  - **Gray:** shadows removed, no color.
  - **Original:** just straightened.
- **Rotate, reorder, delete.** Rotate a page in 90° steps, move pages earlier or later, or delete them. Tap a page to change its corners or look later; the original photo is kept so nothing is lost.
- **Save as PDF.** Makes one PDF from all the pages. By default each PDF page matches the shape of the paper with no margins: Letter, A4, Legal and #10 envelopes get their real size, and other paper (receipts, cards) keeps its shape at 11 inches on the long side. US Letter or A4 with margins are in settings. On a phone, "Share or save to Files" opens the share sheet, so you can save it to Files or Google Drive, email it or message it. "Download" saves it directly.
- **Remembers your work.** Pages are kept on the phone until you tap "New document", so closing the app doesn't lose a half-finished scan.

## Why it's built this way

It's an installable web app (a "PWA") written in plain HTML, CSS and JavaScript, with no libraries and no build step.

- **One app for iPhone and Android.** It installs to the home screen on both, opens full screen like a normal app, and works offline.
- **No app store.** Nothing to submit or pay for, and no developer account needed.
- **Private by design.** There's no server code at all. Photos are processed in the browser on the phone and stored in the phone's own browser storage (IndexedDB).
- **Easy to change.** Every part is a short, readable file. The image processing (`src/imaging.js`) and the PDF writer (`src/pdf.js`) are written from scratch, so there are no third-party packages to keep up to date.

## Try it on your computer

You need any simple web server. Either of these works from this folder:

```sh
python3 -m http.server 8080
```

```sh
npm start
```

Then open http://localhost:8080. On a laptop, Scan and Import both open a file picker, so you can try it with any photo of a document.

## Put it on your phone

Phones only allow installing and offline use for apps served over **https**, so the app needs to be hosted somewhere. It's just static files, and nothing you scan ever goes to that host. A few options:

1. **Netlify or Cloudflare Pages (free).** Create a free account, connect this GitHub repo (or drag the folder onto Netlify's "Deploy manually" page), and you get an https address like `your-name.netlify.app`. The site is reachable by anyone who has the address, but it holds only the app itself, never your scans.
2. **GitHub Pages.** Works from the repo's Settings, but on a free GitHub plan the repo has to be public first. On a paid plan it can stay private.
3. **Same Wi-Fi, just to try it.** Run the server above on your computer and open `http://<your-computer's-IP>:8080` on the phone. Scanning works, but it can't be installed or used offline this way because it isn't https.

Once it's at an https address:

- **iPhone:** open the address in Safari, tap the Share button, then **Add to Home Screen**.
- **Android:** open it in Chrome, tap the ⋮ menu, then **Install app** (or **Add to Home screen**).

After that, open PaperPocket from the home screen icon. It works with no connection.

## How to scan

1. Tap **Scan** and take a photo of the page. Dark, plain backgrounds help it find the edges.
2. Check the corners and drag any that are off, then tap **Next**.
3. Pick a look (Auto, Black & white, Gray, Original), rotate if needed, then **Save page**, or **Save & scan next** to keep going.
4. Tap **Save PDF**. The file is called "Scan" unless you tap the name (at the top of the main screen, or in the Save PDF window) and type a new one.

The settings button (top right) sets the page size, the look new pages start with, and image quality.

## Project layout

```
index.html            screens and buttons
styles.css            look and layout
manifest.webmanifest  install details (name, icons, colors)
sw.js                 offline cache
src/app.js            the app's screens and flow
src/imaging.js        page finding, straightening, cleanup filters, rotation
src/pdf.js            PDF writer (embeds the JPEG pages as they are)
src/store.js          keeps the current scan on the phone (IndexedDB)
icons/                app icons
test/                 automated tests
```

## Tests

```sh
npm test
```

The tests (Node 18 or newer, no installs needed) check page finding on tilted and shadowed pages, the straightening math, recovering a page's true shape from a tilted shot, the cleanup filters, rotation, and that the PDFs are well formed. A sample PDF is written to `test/output/sample.pdf`.

## Releasing a change

The app is cached on the phone for offline use. After changing any file, bump `VERSION` in `sw.js` (for example to `paperpocket-v2`) and add any new files to its list, so phones pick up the new version. Phones load it the next time the app is opened with a connection, and use it from the launch after that.

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE).
