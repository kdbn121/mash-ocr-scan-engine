// Writes a PDF from page photos, with the text laid invisibly on top so the PDF can be
// searched and copied in any language. No PDF library needed.
const enc = new TextEncoder();

const CMAP = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;

const hex = (s) => { let o = ''; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, '0'); return o; };
const pdfText = (s) => `<FEFF${hex(s)}>`;
const f = (v) => (Math.round(v * 100) / 100).toString();

/** pages: [{ jpeg: Uint8Array, width, height, lines?: [{ text, quad }] }] -> Uint8Array. A4 width unless `dpi` is set. */
export function makePdf(pages, { title = 'Scan', dpi = null } = {}) {
  const parts = [], offs = []; let len = 0;
  const push = (b) => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); len += u.length; };
  const obj = (id, body, stream) => { offs[id] = len; push(`${id} 0 obj\n`); if (stream) { push(`<< ${body} /Length ${stream.length} >>\nstream\n`); push(stream); push('\nendstream'); } else push(body); push('\nendobj\n'); };
  push('%PDF-1.7\n'); push(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const first = 8;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + i * 3} 0 R`).join(' ')}] >>`);
  obj(3, '<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 6 0 R >>');
  obj(4, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Helvetica /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 /FontDescriptor 5 0 R >>');
  obj(5, '<< /Type /FontDescriptor /FontName /Helvetica /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>');
  obj(6, '', enc.encode(CMAP));
  obj(7, `<< /Title ${pdfText(title)} /Producer (mash-ocr-scan-engine) >>`);
  pages.forEach((p, i) => {
    const id = first + i * 3, W = dpi ? p.width * 72 / dpi : (p.width > p.height ? 841.89 : 595.28), k = W / p.width, H = p.height * k;
    let s = `q ${f(W)} 0 0 ${f(H)} 0 0 cm /Im Do Q\n`;
    if (p.lines?.length) {
      s += 'BT 3 Tr\n';
      for (const l of p.lines) {
        const [tl, tr, , bl] = l.quad, w = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) * k, h = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) * k; if (w < 1 || h < 1 || !l.text) continue;
        const a = Math.atan2(-(tr[1] - tl[1]), tr[0] - tl[0]), size = h * 0.8, natural = l.text.length * 0.5 * size, z = Math.max(1, w / natural * 100);
        const x = (bl[0] + (tl[0] - bl[0]) * 0.22) * k, y = H - (bl[1] + (tl[1] - bl[1]) * 0.22) * k;
        s += `/F ${f(size)} Tf ${f(z)} Tz ${Math.cos(a).toFixed(5)} ${Math.sin(a).toFixed(5)} ${(-Math.sin(a)).toFixed(5)} ${Math.cos(a).toFixed(5)} ${f(x)} ${f(y)} Tm <${hex(l.text)}> Tj\n`;
      }
      s += 'ET\n';
    }
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /XObject << /Im ${id + 1} 0 R >> /Font << /F 3 0 R >> >> /Contents ${id + 2} 0 R >>`);
    obj(id + 1, `/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, p.jpeg);
    obj(id + 2, '', enc.encode(s));
  });
  const n = offs.length, at = len;
  push(`xref\n0 ${n}\n0000000000 65535 f \n${offs.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${n} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${at}\n%%EOF\n`);
  const out = new Uint8Array(len); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out;
}
