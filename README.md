# MASH OCR Scan Engine

A document scanner and OCR engine that runs on your own computer, server or phone browser. It finds the page in a photo, makes it straight, removes shadows, reads the text and fills in the fields. If the automatic alignment is not right, drag the corners yourself.

![Your photo, the page it finds, the clean page and the fields, as four layers](docs/layers.jpg)

<!-- film:start -->
## Watch it

https://github.com/user-attachments/assets/6646ddfe-5f70-489d-838b-fe9931d82381

Turn the sound on. 46 seconds. The screens are the real ones, and every document in them is invented. [Download it in full size](https://github.com/kdbn121/mash-ocr-scan-engine/raw/main/docs/glass-film.mp4).

| | |
|---|---|
| ![Crooked photo. Clean page. Written in rainbow and blue glass](docs/glass-1.webp) | ![A corner of the page is pulled into place on the real screen](docs/glass-2.webp) |
| **1. Take the photo**<br>Any photo or PDF will do, even at an angle. | **2. You stay in charge**<br>Not quite right? Pull a corner. |
| ![One click and the invoice is straight](docs/glass-3.webp) | ![The invoice fields fill in by themselves](docs/glass-4.webp) |
| **3. One click**<br>The page is flat and straight. | **4. It reads every line**<br>English and Bangla text you can search and copy. |

<!-- film:end -->

![Four crooked photos, each with the finished page in front](docs/papers.jpg)

## Start

**Download first:** [Node.js 22 or newer](https://nodejs.org). The reading models are already in this repo.

```bash
npm install
npm start            # open http://localhost:4141
```

Or from the command line:

```bash
node src/cli.js photo.jpg --format txt,json,pdf
```

## What it does

![Straight, clean, read, documents, codes, private](docs/signs/does.jpg)

![What goes in, the engine, what comes out](docs/signs/files.jpg)

- **Alignment:** two independent page finders, exact edge fitting, true paper shape, automatic turning and levelling. It refuses an outline that would cut text off, and says so when it is not sure.
- **Manual alignment:** drag 4 corners or 4 sides, with a magnifier and a live result. Arrow keys work too.
- **Looks:** clean colour, original, grey, black and white. Portraits and coloured cards keep their colour.
- **Reading:** PP-OCRv6 reads each line. Difficult lines are read again in other ways, with Tesseract as a second opinion, and the readings vote.
- **Languages:** English, European languages, Chinese and Japanese. Bangla through Tesseract; other Tesseract languages with `npm install @tesseract.js-data/<code>`.
- **Documents:** UK driving licence, passport and ID (check digits), private hire licences, motor insurance, MOT, V5C, DVLA summary, bank statement, VAT, National Insurance, invoices and receipts, with cross-checks.
- **QR codes and barcodes:** with `--codes`.
- **Files in:** JPG, PNG, WEBP, HEIC, PDF. **Files out:** searchable PDF, JPG, TXT, Markdown with tables, JSON.

## Screens

| | |
|---|---|
| ![Moving the corners of the page](docs/signs/align.jpg) | ![The clean page](docs/signs/clean.jpg) |
| ![Text and fields](docs/signs/read.jpg) | ![Ways to save](docs/signs/save.jpg) |

![The scanner on a phone](docs/signs/phone.jpg)

## Accuracy, measured

![99.9% of characters right, 74 of 74 fields right, 20 of 20 corners found](docs/signs/accuracy.jpg)

`npm run bench` makes 20 "phone photos" of invented documents (angled, shadowed, noisy, sideways, upside down) with known text and corners.

| | This engine | Previous MASH Scanner Version (19 photos, no Bangla) |
|---|---|---|
| Characters right | 99.9% | 77.5% |
| Fields exactly right (driver and vehicle documents) | 74 of 74 | 46 of 74 |
| Corners within 1% | 20 of 20 | does not find corners |

These are generated photos, so real ones will do worse, above all with glare, blur, heavy security patterns or handwriting. A person must still check identity and legal documents.

## Limits

- Handwriting is read only partly.
- Bangla needs the local server or command line; it is not read inside a browser-only page. Conjunct-heavy or low quality Bangla print will have errors.
- The scanner screen needs about 31 MB of models on the first visit, then keeps them.
- The live camera needs `https` or `localhost`. "Take a photo" works everywhere.

## Commands

| Command | Use |
|---|---|
| `npm test` | engine, document and server tests |
| `npm run test:ui` | drives the real screen in Chrome, phone and desktop size |
| `npm run bench` | accuracy test |
| `npm run build` / `build:static` | rebuild the screen / write a website to `dist/` |
| `npm run models:flatten` / `models:medium` | optional extra models |

The engine uses WebAssembly, which works everywhere, small servers included. On a computer with 300 MB to spare, `npm run fast` installs the native runtime, which reads faster. On a small server use `createScanner({ lowMemory: true })`: in our test one scan needed about 650 MB instead of 780 MB, with the same bench accuracy (99.9%). See `SKILL.md` for use from code and `THIRD_PARTY_NOTICES.md` for credits.

## Licence

[MIT](LICENSE), copyright 2026 MASH (kdbn121). The reading models and npm packages keep their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The film is made by `demo/record.mjs` (drives the real scanner) and `demo/render.mjs` (edits it). The two big pictures come from `demo/pictures.mjs`.

<!-- sign:start -->
![MASHWOOD CREATIONS, in fire coloured glass over broken blue glass](docs/signs/signature.jpg)

The glass film and signs on this page are made with [`mash-tube-glass-effect-promo`](https://github.com/kdbn121/mash-mighty/tree/main/skills/mash-tube-glass-effect-promo).
<!-- sign:end -->
