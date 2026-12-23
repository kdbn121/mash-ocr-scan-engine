# MASH OCR Scan Engine

A document scanner and OCR engine that runs on your own computer, server or phone browser. It finds the page in a photo, makes it straight, removes shadows, reads the text and fills in the fields. If the automatic alignment is not right, drag the corners yourself.

## Start

Node 22 or newer.

```bash
npm install
npm start            # open http://localhost:4141
```

Or from the command line:

```bash
node src/cli.js photo.jpg --format txt,json,pdf
```

## What it does

- **Alignment:** two independent page finders, exact edge fitting, true paper shape, automatic turning and levelling. It refuses an outline that would cut text off, and says so when it is not sure.
- **Manual alignment:** drag 4 corners or 4 sides, with a magnifier and a live result. Arrow keys work too.
- **Looks:** clean colour, original, grey, black and white. Portraits and coloured cards keep their colour.
- **Reading:** PP-OCRv6 reads each line. Difficult lines are read again in other ways, with Tesseract as a second opinion, and the readings vote.
- **Languages:** English, European languages, Chinese and Japanese. Bangla through Tesseract; other Tesseract languages with `npm install @tesseract.js-data/<code>`.
- **Documents:** UK driving licence, passport and ID (check digits), private hire licences, motor insurance, MOT, V5C, DVLA summary, bank statement, VAT, National Insurance, invoices and receipts, with cross-checks.
- **QR codes and barcodes:** with `--codes`.
- **Files in:** JPG, PNG, WEBP, HEIC, PDF. **Files out:** searchable PDF, JPG, TXT, Markdown with tables, JSON.

## Accuracy, measured

`npm run bench` makes 20 "phone photos" of invented documents (angled, shadowed, noisy, sideways, upside down) with known text and corners.

| | This engine | Previous Scanner Version (19 photos, no Bangla) |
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

The engine uses WebAssembly, which works everywhere, small servers included. On a computer with 300 MB to spare, `npm run fast` installs the native runtime, which reads faster. See `SKILL.md` for use from code and `THIRD_PARTY_NOTICES.md` for credits.
