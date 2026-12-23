---
name: mash-ocr-scan-engine
description: Scan, straighten and read documents - photos, PDFs, IDs, licences, receipts, Bangla. Use for OCR, page alignment like CamScanner, searchable PDFs, or adding a scanner to an app.
---

# MASH OCR Scan Engine

Turns a phone photo or PDF into a straight page, its text, and named fields. Everything runs on the user's own machine. Repository: `https://github.com/kdbn121/mash-ocr-scan-engine`.

## 1. Get the engine

Look for a folder holding `src/index.js` and `models/det.onnx` (this skill's own folder, the current project, or `~/mash-ocr-scan-engine`). If there is none:

```bash
git clone https://github.com/kdbn121/mash-ocr-scan-engine ~/mash-ocr-scan-engine
cd ~/mash-ocr-scan-engine && npm install          # Node 22 or newer
npm run models:flatten                            # optional: curled or folded pages, 16 MB
```

If the clone is refused, the repository is private: ask the user to connect GitHub. Do not rebuild the engine from memory.

## 2. Pick the way in

| The user wants | Do this |
|---|---|
| Text or fields from files | `node src/cli.js photo.jpg --format txt,json` |
| A clean searchable PDF | `node src/cli.js photo.jpg --format pdf` |
| To move the corners by hand | `npm start`, then open http://localhost:4141 |
| Bangla | add `--lang ben+eng` |
| A scanner inside a Node app | `createScanner()`, section 4 |
| A scanner on a website | `npm run build:static` and host `dist/`, or `npm start` behind the site's login |

`node src/cli.js --help` lists every option. Document types: uk_licence, phd, mrz (passport or ID), insurance, plate, mot, v5c, dvla_summary, bank, vat, ni, invoice, text. `auto` picks one.

## 3. Alignment rules

1. The engine finds the corners by itself. `needsReview: true` means it is not sure.
2. When `needsReview` is true, show the user the straightened page and offer the corner screen. Never hide it.
3. Corners a person placed always win. Pass them as `corners: [[x,y],[x,y],[x,y],[x,y]]` in photo pixels, any order.
4. If a page is curled or folded, use `--flatten true` (needs `models:flatten`).

## 4. In code

```js
import { createScanner } from 'mash-ocr-scan-engine';
const scanner = await createScanner();                 // keep one; it queues scans and frees memory when idle
const r = await scanner.scan(fileBuffer, { type: 'auto', lang: 'eng' });
r.text; r.markdown; r.document.type; r.fields; r.warnings; r.entities; r.needsReview;
r.pages[0].corners;                                    // send to the app so the user can adjust them
const again = await scanner.scan(fileBuffer, { corners: userCorners });
const pdf = scanner.toPdf(again, { filter: 'magic' }); // magic | original | grey | bw
await scanner.close();
```

HTTP, while `npm start` runs: `POST /api/scan`, `/api/corners`, `/api/pdf` with the file as the body and options in the address, for example `/api/scan?type=mot&lang=eng`. It listens on this computer only. Before opening it to a network, put it behind the app's own login.

## 5. Rules for results

- Treat every field as a proposal. For identity, legal or money documents a person must compare it with the photo before it is accepted.
- Report `warnings`, `needsReview` and low confidence to the user. Never fill a missing field with a guess.
- Never send documents to an outside OCR service unless the user asks.
- Do not log document text or keep scans the user did not ask to keep.

## 6. When something reads badly

1. Read `pages[n].photo.advice` (blurred, dark, too small) and ask for a better photo if it lists a problem.
2. Check the corners, then `--flatten true`, then `--model medium` (after `npm run models:medium`).
3. For a new document type, add a reader in `src/fields/parsers.js`, its signs in `src/fields/index.js`, its name in `src/fields/names.js`, and a test with invented data.
4. After any change to the engine run `npm test` and `npm run bench`; after a screen change run `npm run build` and `npm run test:ui`.
