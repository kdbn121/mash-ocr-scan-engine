# Credits and licences

Models in `models/`:

| File | Source | Licence |
|---|---|---|
| `det.onnx`, `rec.onnx`, `dict.txt` | PP-OCRv6 small, [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), ONNX files from the [RapidOCR](https://github.com/RapidAI/RapidOCR) 3.10.1 package | Apache-2.0 |
| `corners.onnx` | [DocAligner](https://github.com/DocsaidLab/DocAligner) lcnet100, compressed to int8 by [nota-kit](https://www.npmjs.com/package/@nota-kit/models) | Apache-2.0 |
| `orientation.onnx` | PaddleOCR page orientation, from the [RapidOrientation](https://pypi.org/project/rapid-orientation/) 0.0.11 package | Apache-2.0 |
| `uvdoc.onnx` (optional download) | [UVDoc](https://github.com/tanguymagne/UVDoc), from the docuwarp 1.0.2 package, which states no licence of its own | see UVDoc |
| `medium/` (optional download) | PP-OCRv6 medium, from the light-ocr package | Apache-2.0 |

The Apache-2.0 text is in `models/LICENSE-APACHE-2.0.txt`. npm packages keep their own licences.

Ideas studied, no code copied: PaddleOCR and MinerU (text-map processing, reading order, tables), Tesseract (local thresholds, invisible PDF text), Umi-OCR (local-first screen, paragraph joining), paperless-ngx (document sorting, barcodes), funNLP (fact extraction from text). paperless-ngx is GPL-3.0 and MinerU has extra terms, so their code must not be pasted in here.
