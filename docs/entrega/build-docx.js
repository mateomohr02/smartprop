// Genera docs/entrega/SmartProp-Diseno-Integral.docx a partir de los .md de docs/ y los recursos de /media.
// Uso: npm install docx@9.5.1 (en cualquier carpeta) y luego
//      NODE_PATH=<carpeta>/node_modules node docs/entrega/build-docx.js
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, ImageRun, PageBreak, TableOfContents, Footer, Header, PageNumber,
  LevelFormat, PageOrientation, TabStopType, VerticalAlign, TableLayoutType,
} = require('docx');

const ROOT = path.resolve(__dirname, '..', '..');
const DOCS = path.join(ROOT, 'docs');
const IMG = path.join(DOCS, 'img', 'v0.1');
const MEDIA = path.join(ROOT, 'media');
const OUT = path.join(DOCS, 'entrega', 'SmartProp-Diseno-Integral.docx');

// ---------- identidad visual (colores tomados de los isotipos) ----------
const C = { navy: '0B1F3A', blue: '0645E4', mid: '0255F4', cyan: '03A9E8', tint: 'EAF3FF', zebra: 'F6F9FE', line: 'D6E3F5', text: '27313D', muted: '6B7685' };
const FONT = 'Segoe UI', FONT_H = 'Segoe UI Semibold';
const PAGE_W = 11906, PAGE_H = 16838, MARGIN = 1134, CONTENT_W = PAGE_W - 2 * MARGIN; // A4, 2 cm
const LAND_W = PAGE_H - 2 * MARGIN;
const imgFiles = fs.readdirSync(IMG);
const media = f => fs.readFileSync(path.join(MEDIA, f));

// ---------- inline ----------
const EMOJI = [
  ['🔴', { t: '●', color: 'C62828' }], ['🟠', { t: '●', color: 'EF6C00' }], ['🟡', { t: '●', color: 'C9A400' }],
  ['⚪', { t: '○', color: '777777' }], ['✅', { t: 'Sí', color: '2E7D32', bold: true }], ['❌', { t: 'No', color: 'C62828', bold: true }],
  ['⚠️', { t: 'Atención:', color: 'EF6C00', bold: true }], ['⚠', { t: 'Atención:', color: 'EF6C00', bold: true }],
  ['✔', { t: '✔', color: '2E7D32', bold: true }], ['◐', { t: '◐', color: 'EF6C00', bold: true }],
  ['💡', { t: 'Idea:', bold: true }], ['🔒', { t: '(bloqueado)' }], ['⏳', { t: 'pendiente' }], ['⭐', { t: '★' }],
];
function clean(s) { return s.replace(/<br\s*\/?>/gi, ' / ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }
function runs(text, base = {}) {
  text = clean(text);
  const out = [];
  const re = /(\*\*[^*]+?\*\*|`[^`]+`|~~[^~]+~~|!?\[[^\]]*\]\([^)]+\)|(?<![\w*])\*[^*\s][^*]*?\*(?![\w*]))/g;
  let last = 0, m;
  const pushPlain = (s, fmt) => {
    if (!s) return;
    let buf = '';
    for (let i = 0; i < s.length;) {
      const hit = EMOJI.find(([e]) => s.startsWith(e, i));
      if (hit) {
        if (buf) { out.push(new TextRun({ text: buf, ...fmt })); buf = ''; }
        const v = hit[1];
        out.push(new TextRun({ text: v.t, ...fmt, color: v.color || fmt.color, bold: v.bold || fmt.bold }));
        i += hit[0].length; if (s[i] === '️') i++;
      } else { buf += s[i]; i++; }
    }
    if (buf) out.push(new TextRun({ text: buf, ...fmt }));
  };
  while ((m = re.exec(text))) {
    pushPlain(text.slice(last, m.index), base);
    const tok = m[0];
    if (tok.startsWith('**')) out.push(...runs(tok.slice(2, -2), { ...base, bold: true }));
    else if (tok.startsWith('`')) out.push(new TextRun({ text: tok.slice(1, -1), ...base, font: 'Consolas', size: base.size ? base.size - 1 : 18, color: '0B3D91' }));
    else if (tok.startsWith('~~')) out.push(...runs(tok.slice(2, -2), { ...base, strike: true }));
    else if (tok.startsWith('[') || tok.startsWith('![')) {
      const mm = tok.match(/!?\[([^\]]*)\]\(([^)]+)\)/);
      const label = mm[1], url = mm[2];
      out.push(...runs(label, base));
      if (/^https?:/.test(url) && !label.includes(url)) out.push(new TextRun({ text: ` (${url})`, ...base, color: C.muted, size: base.size ? base.size - 2 : 16 }));
    } else out.push(...runs(tok.slice(1, -1), { ...base, italics: true }));
    last = m.index + tok.length;
  }
  pushPlain(text.slice(last), base);
  return out;
}

// ---------- imágenes ----------
function pngSize(file) { const b = fs.readFileSync(file); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; }
const SLICES = path.join(IMG, 'slices');
const sliceFiles = fs.existsSync(SLICES) ? fs.readdirSync(SLICES) : [];
function imagePara(full, caption, maxW = 620, maxH = 840) {
  const { w, h } = pngSize(full);
  let tw = maxW, th = Math.round(h * tw / w);
  if (w < maxW * 1.2) { tw = Math.min(maxW, w); th = Math.round(h * tw / w); }
  if (th > maxH) { th = maxH; tw = Math.round(w * th / h); }
  const ps = [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 60 }, keepNext: true,
    border: { top: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 6 }, bottom: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 6 } },
    children: [new ImageRun({ type: 'png', data: fs.readFileSync(full), transformation: { width: tw, height: th } })] })];
  if (caption) ps.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 220 },
    children: [new TextRun({ text: 'Figura · ', bold: true, size: 16, color: C.blue }), new TextRun({ text: caption, italics: true, size: 16, color: C.muted })] }));
  return ps;
}
function imageBlock(file, caption, isDiagram) {
  const base = file.replace(/\.png$/, '');
  const parts = sliceFiles.filter(f => f.startsWith(base + '--p')).sort();
  if (parts.length) {
    const nodes = [];
    parts.forEach((p, k) => nodes.push(...imagePara(path.join(SLICES, p), `${caption} (parte ${k + 1} de ${parts.length})`, 620, 860)));
    return { landscape: false, nodes };
  }
  const { w, h } = pngSize(path.join(IMG, file));
  if (isDiagram && w / h >= 1.4) return { landscape: true, nodes: imagePara(path.join(IMG, file), caption, 940, 540) };
  return { landscape: false, nodes: imagePara(path.join(IMG, file), caption, 620, 840) };
}
const diagramFor = code => imgFiles.find(f => f.startsWith(code + '-'));

// ---------- tablas ----------
const thin = { style: BorderStyle.SINGLE, size: 4, color: C.line };
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
function splitRow(line) {
  let s = line.trim(); if (s.startsWith('|')) s = s.slice(1); if (s.endsWith('|')) s = s.slice(0, -1);
  const cells = []; let cur = '', tick = false;
  for (const ch of s) { if (ch === '`') tick = !tick; if (ch === '|' && !tick) { cells.push(cur.trim()); cur = ''; } else cur += ch; }
  cells.push(cur.trim()); return cells;
}
function buildTable(lines, totalW = CONTENT_W) {
  const rows = lines.filter((l, i) => !(i === 1 && /^\s*\|?\s*:?-{2,}/.test(l))).map(splitRow);
  const n = Math.max(...rows.map(r => r.length));
  rows.forEach(r => { while (r.length < n) r.push(''); });
  const weights = Array.from({ length: n }, (_, c) => Math.min(70, Math.max(10, ...rows.map(r => clean(r[c]).replace(/[*`]/g, '').length))));
  const tot = weights.reduce((a, b) => a + b, 0);
  // ancho mínimo para que la palabra más larga de cada columna no se corte (≈110 DXA por carácter a 8 pt)
  const minW = Array.from({ length: n }, (_, c) => Math.min(2600, 200 + 105 * Math.max(...rows.map(r => Math.max(0, ...clean(r[c]).replace(/[*`]/g, '').split(/\s+/).map(x => x.length))))));
  const sumMin = minW.reduce((a, b) => a + b, 0);
  if (sumMin > totalW * 0.85) minW.forEach((m, c) => { minW[c] = Math.floor(m * totalW * 0.85 / sumMin); });
  let widths = weights.map(w => Math.floor(totalW * w / tot));
  for (let pass = 0; pass < 3; pass++) {
    const short = widths.map((w, c) => Math.max(0, minW[c] - w));
    const need = short.reduce((a, b) => a + b, 0); if (!need) break;
    const donors = widths.map((w, c) => (short[c] ? 0 : Math.max(0, w - minW[c])));
    const pool = donors.reduce((a, b) => a + b, 0); if (!pool) break;
    widths = widths.map((w, c) => short[c] ? minW[c] : w - Math.floor(need * donors[c] / pool));
  }
  widths = widths.map(w => Math.max(300, w));
  widths[widths.length - 1] += totalW - widths.reduce((a, b) => a + b, 0);
  return new Table({
    width: { size: totalW, type: WidthType.DXA }, columnWidths: widths,
    rows: rows.map((r, ri) => new TableRow({ tableHeader: ri === 0,
      children: r.map((c, ci) => new TableCell({ width: { size: widths[ci], type: WidthType.DXA },
        borders: { top: ri === 0 ? none : thin, bottom: thin, left: none, right: none },
        margins: { top: 60, bottom: 60, left: 90, right: 90 },
        shading: ri === 0 ? { type: ShadingType.CLEAR, color: 'auto', fill: C.navy } : (ri % 2 === 0 ? { type: ShadingType.CLEAR, color: 'auto', fill: C.zebra } : undefined),
        children: [new Paragraph({ spacing: { before: 0, after: 0, line: 252 }, children: runs(c, ri === 0 ? { size: 16, bold: true, color: 'FFFFFF' } : { size: 16 }) })] })) })),
  });
}

// ---------- markdown → bloques ----------
let listInstance = 0;
function md(text, opts = {}) {
  const shift = opts.shift || 0;
  const lines = text.replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0, firstH1Skipped = !opts.skipTitle, inList = false;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```mermaid/.test(line)) {
      const block = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) block.push(lines[i++]);
      i++;
      const t = block.find(l => l.startsWith('title:'));
      const code = t ? t.replace('title:', '').trim().split(' ')[0] : null;
      const f = code && diagramFor(code);
      if (f) {
        const b = imageBlock(f, t.replace('title:', '').trim(), true);
        if (b.landscape) { const prev = out.length && out[out.length - 1].__heading ? out.pop() : null; out.push({ LS: [...(prev ? [prev] : []), ...b.nodes] }); }
        else out.push(...b.nodes);
      }
      continue;
    }
    if (/^```/.test(line)) {
      const block = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) block.push(lines[i++]);
      i++;
      block.forEach((b, k) => out.push(new Paragraph({ spacing: { before: k === 0 ? 80 : 0, after: k === block.length - 1 ? 140 : 0, line: 240 },
        shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F2F5F9' }, indent: { left: 120, right: 120 },
        children: [new TextRun({ text: b || ' ', font: 'Consolas', size: 15, color: C.navy })] })));
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      if (!firstH1Skipped && h[1].length === 1) { firstH1Skipped = true; i++; continue; }
      const lvl = Math.min(4, h[1].length + shift);
      const map = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3, 4: HeadingLevel.HEADING_4 };
      const hp = new Paragraph({ heading: map[lvl], children: runs(h[2]) }); hp.__heading = true; out.push(hp);
      i++; inList = false; continue;
    }
    if (/^\s*\|/.test(line)) {
      const tl = []; while (i < lines.length && /^\s*\|/.test(lines[i])) tl.push(lines[i++]);
      out.push(buildTable(tl)); out.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
      inList = false; continue;
    }
    const img = line.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
    if (img) { const f = path.basename(img[2]); if (imgFiles.includes(f)) out.push(...imageBlock(f, img[1], false).nodes); i++; continue; }
    if (/^\s*---+\s*$/.test(line)) { i++; continue; }
    if (/^>\s?/.test(line)) {
      const q = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
      out.push(callout(q.join(' ')));
      inList = false; continue;
    }
    const li = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (li) {
      if (!inList) { listInstance++; inList = true; }
      const level = Math.min(2, Math.floor(li[1].length / 2));
      const numbered = /\d+\./.test(li[2]);
      out.push(new Paragraph({ numbering: { reference: numbered ? 'num' : 'bul', level, instance: listInstance }, spacing: { after: 50 }, children: runs(li[3]) }));
      i++; continue;
    }
    if (!line.trim()) { inList = false; i++; continue; }
    const p = [line.trim()]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#|\s*\||```|>|\s*([-*]|\d+\.)\s|!\[)/.test(lines[i])) p.push(lines[i++].trim());
    out.push(new Paragraph({ spacing: { after: 120 }, children: runs(p.join(' ')) }));
    inList = false;
  }
  return out;
}
function callout(text, title) {
  return new Paragraph({ spacing: { before: 120, after: 160 }, indent: { left: 140, right: 140 },
    shading: { type: ShadingType.CLEAR, color: 'auto', fill: C.tint },
    border: { left: { style: BorderStyle.SINGLE, size: 24, color: C.cyan, space: 10 } },
    children: [...(title ? [new TextRun({ text: title + '  ', bold: true, color: C.blue })] : []), ...runs(text, { color: C.navy })] });
}
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const h1 = t => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(t)] });
const bar = (w = CONTENT_W / 15, file = 'brand-bar.png', hpx = 8) => new Paragraph({ spacing: { before: 0, after: 200 },
  children: [new ImageRun({ type: 'png', data: media(file), transformation: { width: 642, height: hpx } })] });

// ---------- piezas de diseño ----------
function partPage(code, title, intro, items) {
  return [
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({ spacing: { before: 1800, after: 0 }, children: [new ImageRun({ type: 'png', data: media('brand-smartprop.png'), transformation: { width: 64, height: 71 } })] }),
    new Paragraph({ spacing: { before: 300, after: 60 }, children: [new TextRun({ text: code.toUpperCase(), font: FONT_H, size: 22, color: C.cyan, characterSpacing: 60 })] }),
    new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: title, font: FONT_H, size: 60, color: C.navy })] }),
    bar(),
    new Paragraph({ spacing: { after: 300 }, children: runs(intro, { size: 22, color: C.text }) }),
    ...items.map(([k, v]) => new Paragraph({ spacing: { after: 90 }, indent: { left: 0 },
      children: [new TextRun({ text: k + '   ', font: FONT_H, color: C.blue, size: 20 }), new TextRun({ text: v, size: 20, color: C.text })] })),
  ];
}
function statTiles(stats) {
  const cols = 4, w = Math.floor(CONTENT_W / cols);
  const rows = [];
  for (let r = 0; r < stats.length; r += cols) {
    rows.push(new TableRow({ children: stats.slice(r, r + cols).map(([n, label]) => new TableCell({
      width: { size: w, type: WidthType.DXA }, margins: { top: 140, bottom: 140, left: 140, right: 140 },
      shading: { type: ShadingType.CLEAR, color: 'auto', fill: C.tint },
      borders: { top: { style: BorderStyle.SINGLE, size: 18, color: C.blue }, bottom: { style: BorderStyle.SINGLE, size: 8, color: 'FFFFFF' }, left: { style: BorderStyle.SINGLE, size: 8, color: 'FFFFFF' }, right: { style: BorderStyle.SINGLE, size: 8, color: 'FFFFFF' } },
      children: [new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: n, font: FONT_H, size: 40, color: C.blue })] }),
        new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: label, size: 16, color: C.text })] })] })) }));
  }
  return new Table({ width: { size: w * cols, type: WidthType.DXA }, columnWidths: Array(cols).fill(w), rows });
}
function twoCol(left, right) {
  const w = Math.floor(CONTENT_W / 2);
  const cell = (blocks, fill) => new TableCell({ width: { size: w, type: WidthType.DXA }, margins: { top: 120, bottom: 120, left: 160, right: 160 },
    shading: fill ? { type: ShadingType.CLEAR, color: 'auto', fill } : undefined,
    borders: { top: none, bottom: none, left: none, right: none }, children: blocks });
  return new Table({ width: { size: w * 2, type: WidthType.DXA }, columnWidths: [w, w], rows: [new TableRow({ children: [cell(left, C.tint), cell(right, 'F7F9FC')] })] });
}
const kv = (k, v) => new Paragraph({ spacing: { after: 100 }, children: [new TextRun({ text: k, font: FONT_H, color: C.blue, size: 18 }), new TextRun({ text: ' ' + v, size: 18, color: C.text })] });
const label = t => new Paragraph({ spacing: { before: 60, after: 80 }, children: [new TextRun({ text: t.toUpperCase(), font: FONT_H, size: 17, color: C.cyan, characterSpacing: 40 })] });

// ---------- portada ----------
const cover = [
  new Paragraph({ spacing: { before: 600, after: 0 }, children: [new ImageRun({ type: 'png', data: media('brand-smartprop.png'), transformation: { width: 120, height: 133 } })] }),
  new Paragraph({ spacing: { before: 360, after: 0 }, children: [new TextRun({ text: 'BRIEF DE DISEÑO · MVP', font: FONT_H, size: 20, color: C.cyan, characterSpacing: 80 })] }),
  new Paragraph({ spacing: { before: 60, after: 0 }, children: [new TextRun({ text: 'SmartProp', font: FONT_H, size: 96, color: C.navy })] }),
  new Paragraph({ spacing: { before: 0, after: 240 }, children: [new TextRun({ text: 'Sitio propio, CRM y métricas para inmobiliarias', size: 32, color: C.text })] }),
  bar(undefined, 'brand-bar.png', 10),
  new Paragraph({ spacing: { after: 600 }, children: runs('Diseño integral documentado de un producto SaaS multi-inmobiliaria: problema, requisitos, lógica, datos, arquitectura, interfaz, seguridad y el expediente del trabajo realizado en co-work con IA.', { size: 21, color: C.muted }) }),
  twoCol([
    label('Actividad'), new Paragraph({ children: [new TextRun({ text: 'Inteligencia Artificial para Programadores', bold: true, size: 19, color: C.navy })] }),
    new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Unidad 4 · Actividad integradora "Co-Work 2027"', size: 18, color: C.text })] }),
    label('Autor'), new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Mateo Mohr', bold: true, size: 19, color: C.navy }), new TextRun({ text: ' · Smart Business', size: 18, color: C.text })] }),
  ], [
    label('Co-work con'), new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Claude Code · Claude Opus 5.5', size: 18, color: C.text })] }),
    label('Fecha y versión'), new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Noviembre de 2026 · Diseño v1.0 (MVP-A)', size: 18, color: C.text })] }),
  ]),
  new Paragraph({ spacing: { before: 1300, after: 0 }, children: [] }),
  (() => {
    const w = Math.floor(CONTENT_W / 2);
    const cell = (img, iw, ih, text, align) => new TableCell({ width: { size: w, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
      borders: { top: thin, bottom: none, left: none, right: none }, margins: { top: 200 },
      children: [new Paragraph({ alignment: align, children: [new ImageRun({ type: 'png', data: media(img), transformation: { width: iw, height: ih } }), new TextRun({ text: '   ' + text, size: 17, color: C.muted })] })] });
    return new Table({ width: { size: w * 2, type: WidthType.DXA }, columnWidths: [w, w], rows: [new TableRow({ children: [
      cell('brand-utn.png', 40, 40, 'Universidad Tecnológica Nacional', AlignmentType.LEFT),
      cell('brand-smartbusiness.png', 45, 40, 'Smart Business', AlignmentType.RIGHT)] })] });
  })(),
  new Paragraph({ children: [new PageBreak()] }),
  new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Índice', font: FONT_H, size: 40, color: C.navy })] }),
  bar(),
  new TableOfContents('Índice', { hyperlink: true, headingStyleRange: '1-1' }),
];

// ---------- resumen ejecutivo ----------
const executive = [
  new Paragraph({ children: [new PageBreak()] }),
  new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'RESUMEN EJECUTIVO', font: FONT_H, size: 20, color: C.cyan, characterSpacing: 60 })] }),
  new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'SmartProp en una página', font: FONT_H, size: 44, color: C.navy })] }),
  bar(),
  twoCol([
    label('El problema'),
    new Paragraph({ spacing: { after: 120 }, children: runs('Las inmobiliarias chicas y regionales **no controlan cómo muestran sus propiedades** (dependen de portales o de sitios genéricos) y **no tienen información para decidir**: no saben qué interesa, de dónde llegan sus consultas ni qué buscan los visitantes que no encuentran.', { size: 18 }) }),
    label('La propuesta'),
    new Paragraph({ spacing: { after: 120 }, children: runs('Un **sitio propio en su dominio**, configurado por Smart Business, más un **panel** con propiedades, CRM de leads, blog y **métricas propias**: origen del tráfico (incluidos asistentes de IA), embudo por propiedad, búsquedas sin resultados, tiempo de respuesta y días en el mercado.', { size: 18 }) }),
  ], [
    label('Diferenciales'),
    ...['Sitio rápido y optimizado para buscadores, sin que la inmobiliaria configure nada', 'Medición propia, sin cookies de terceros, cruzada con leads', '"Lo que buscan y no tenés": demanda insatisfecha por zona', 'Aislamiento estricto de los datos de cada inmobiliaria']
      .map(t => new Paragraph({ numbering: { reference: 'bul', level: 0, instance: 9000 }, spacing: { after: 60 }, children: runs(t, { size: 18 }) })),
    label('Modelo de negocio'),
    new Paragraph({ spacing: { after: 60 }, children: runs('Suscripción mensual en pesos con ajuste por IPC, **sin comisiones ni límites de uso**. Cuatro planes por funcionalidades; al lanzar se venden Base y Premium.', { size: 18 }) }),
  ]),
  new Paragraph({ spacing: { before: 280, after: 120 }, children: [new TextRun({ text: 'El diseño en números', font: FONT_H, size: 26, color: C.navy })] }),
  statTiles([['20', 'decisiones de diseño registradas'], ['21', 'requisitos funcionales'], ['16', 'casos de uso'], ['24', 'diagramas'],
    ['19', 'pantallas prototipadas'], ['38', 'casos de prueba'], ['16', 'amenazas analizadas'], ['22', 'hallazgos de la revisión adversarial']]),
  new Paragraph({ spacing: { before: 280, after: 120 }, children: [new TextRun({ text: 'Objetivo del MVP', font: FONT_H, size: 26, color: C.navy })] }),
  callout('Onboarding de **3 inmobiliarias** en producción, cada una online en **≤ 7 días**, con consultas notificadas en **< 1 minuto** y propiedades cargadas en **< 5 minutos**.', 'Meta'),
  callout('El diseño se construyó en co-work con IA durante los 10 días de la guía: la IA propuso alternativas, investigó y detectó huecos; el alumno decidió. 3 propuestas de la IA se rechazaron, 6 se modificaron y el alumno corrigió 2 supuestos de la IA (Parte B).', 'Método'),
];

// ---------- composición ----------
const cowork = read('COWORK.md');
const [bBefore, bAfter] = read('docs/entrega/B-C-cowork-auditoria.md').split('@@COWORK@@');
const children = [
  ...cover,
  ...executive,
  ...partPage('Parte A', 'Definición de la aplicación', 'Qué problema se resuelve, para quién, con qué reglas, cómo funciona por dentro, dónde viven los datos y cómo se protege.',
    [['A.1–A.2', 'Problema, usuarios, alcance, requisitos y casos de uso'], ['A.3', 'Arquitectura e integraciones'], ['A.4', 'Lógica: flujos, estados y secuencias'], ['A.5', 'Datos y persistencia'], ['A.6', 'Experiencia e interfaz'], ['A.7', 'Seguridad, riesgos y validación'], ['A.8', 'Revisión adversarial y pendientes']]),
  ...md(read('docs/entrega/A1-A2-definicion.md')),
  h1('A.3 · Arquitectura e integraciones'), ...md(read('docs/arquitectura.md'), { skipTitle: true }),
  h1('A.4 · Lógica: flujos, estados y secuencias'), ...md(read('docs/diagramas.md'), { skipTitle: true }),
  h1('A.5 · Datos y persistencia'), ...md(read('docs/modelo-datos.md'), { skipTitle: true }),
  ...md(read('docs/entrega/A6-interfaz.md')),
  h1('A.7 · Seguridad, riesgos y validación'), ...md(read('docs/seguridad-validacion.md'), { skipTitle: true }),
  h1('A.8 · Revisión adversarial y pendientes'), ...md(read('docs/red-team.md'), { skipTitle: true }),
  ...partPage('Parte B', 'Expediente de co-work', 'Cómo se trabajó con la IA: qué se le pidió, qué propuso, qué se aceptó, modificó o rechazó, y cómo evolucionó el diseño.',
    [['B.1', 'Herramienta, método y casos destacados'], ['B.2', 'Prompts representativos (textuales)'], ['B.3', 'Evolución de los artefactos'], ['B.4', 'Registro de intercambios por día'], ['B.5', 'Reflexión final del alumno'], ['C', 'Auditoría y verificación de la consigna']]),
  ...md(bBefore),
  ...md(cowork, { skipTitle: true }),
  ...md(bAfter),
  ...partPage('Anexos', 'Material de referencia', 'Registro completo de decisiones, diseño de la etapa de gestión inmobiliaria y guía de desarrollo para la implementación.',
    [['Anexo 1', 'Registro de decisiones D1–D20'], ['Anexo 2', 'Gestión inmobiliaria (etapa posterior)'], ['Anexo 3', 'Guía de desarrollo (CLAUDE.md)']]),
  h1('Anexo 1 · Registro de decisiones (D1–D20)'), ...md(read('docs/decisiones.md'), { skipTitle: true }),
  h1('Anexo 2 · Diseño de la gestión inmobiliaria (etapa posterior)'), ...md(read('docs/gestion-inmobiliaria.md'), { skipTitle: true }),
  h1('Anexo 3 · Guía de desarrollo (CLAUDE.md)'), ...md(read('CLAUDE.md'), { skipTitle: true }),
];

// ---------- encabezado, pie y secciones ----------
const header = landscape => ({ default: new Header({ children: [new Paragraph({
  tabStops: [{ type: TabStopType.RIGHT, position: landscape ? LAND_W : CONTENT_W }],
  border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 4 } },
  children: [new ImageRun({ type: 'png', data: media('brand-smartprop.png'), transformation: { width: 14, height: 15 } }),
    new TextRun({ text: '  SmartProp', font: FONT_H, size: 16, color: C.navy }),
    new TextRun({ text: '\tBrief de diseño · MVP-A', size: 15, color: C.muted })] })] }) });
const footer = landscape => ({ default: new Footer({ children: [new Paragraph({
  tabStops: [{ type: TabStopType.RIGHT, position: landscape ? LAND_W : CONTENT_W }],
  children: [new TextRun({ text: 'Smart Business · Co-Work 2027 · IA para Programadores', size: 15, color: C.muted }),
    new TextRun({ text: '\t', size: 15 }), new TextRun({ children: [PageNumber.CURRENT], font: FONT_H, size: 16, color: C.blue })] })] }) });
const emptyHF = { first: new Header({ children: [] }) }, emptyF = { first: new Footer({ children: [] }) };
const margin = { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN, header: 560, footer: 480 };
const sections = []; let cur = [];
const flush = () => {
  if (!cur.length) return;
  const first = sections.length === 0;
  sections.push({ properties: { titlePage: first, page: { size: { width: PAGE_W, height: PAGE_H }, margin } },
    headers: first ? { ...header(false), ...emptyHF } : header(false), footers: first ? { ...footer(false), ...emptyF } : footer(false), children: cur });
  cur = [];
};
for (const c of children) {
  if (c && c.LS) { flush(); sections.push({ properties: { page: { size: { width: PAGE_W, height: PAGE_H, orientation: PageOrientation.LANDSCAPE }, margin } }, headers: header(true), footers: footer(true), children: c.LS }); }
  else cur.push(c);
}
flush();

const hStyle = (font, size, before, after, color) => ({ run: { font, size, color }, paragraph: { spacing: { before, after }, keepNext: true, keepLines: true } });
const doc = new Document({
  creator: 'Mateo Mohr', title: 'SmartProp — Brief de diseño (MVP-A)', description: 'Actividad integradora Co-Work 2027',
  features: { updateFields: true },
  styles: {
    default: {
      document: { run: { font: FONT, size: 19, color: C.text }, paragraph: { spacing: { line: 288 } } },
      heading1: { run: { font: FONT_H, size: 36, color: C.navy }, paragraph: { spacing: { before: 0, after: 240 }, keepNext: true, pageBreakBefore: true,
        border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: C.cyan, space: 6 } } } },
      heading2: hStyle(FONT_H, 27, 320, 120, C.blue),
      heading3: hStyle(FONT_H, 22, 240, 100, C.navy),
      heading4: hStyle(FONT_H, 20, 180, 80, C.muted),
    },
  },
  numbering: { config: [
    { reference: 'bul', levels: [0, 1, 2].map(l => ({ level: l, format: LevelFormat.BULLET, text: ['■', '–', '·'][l], alignment: AlignmentType.LEFT,
      style: { run: { color: C.cyan }, paragraph: { indent: { left: 360 * (l + 1), hanging: 260 } } } })) },
    { reference: 'num', levels: [0, 1, 2].map(l => ({ level: l, format: LevelFormat.DECIMAL, text: `%${l + 1}.`, alignment: AlignmentType.LEFT,
      style: { run: { color: C.blue, bold: true }, paragraph: { indent: { left: 360 * (l + 1), hanging: 300 } } } })) },
  ] },
  sections,
});
Packer.toBuffer(doc).then(b => { fs.writeFileSync(OUT, b); console.log('OK', OUT, (b.length / 1024 / 1024).toFixed(1) + ' MB'); });
