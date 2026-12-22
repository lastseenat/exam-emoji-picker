const {
  ItemView,
  Notice,
  Plugin,
  TFile,
  loadPdfJs,
  normalizePath,
  setIcon,
} = require("obsidian");

// Convertit localement un PDF texte en note Markdown (bouton dans la visionneuse PDF, clic droit et commande).
// Zéro appel réseau : utilise uniquement PDF.js embarqué dans Obsidian (loadPdfJs).

const CLS = "outils-pdfmd";
const CLS_FHR = "outils-fhr";

const DEFAULTS = {
  outputFolder: "",
  openAfterConvert: true,
  conflictMode: "increment",
  cleanHeadersFooters: true,
  detectHeadings: true,
  detectTables: true,
  preserveLineBreaks: true,
  includePageSeparators: false,
  embedPdfLink: false,
};

function detectFontStyle(fontName, styles) {
  const family = (styles && fontName && styles[fontName] && styles[fontName].fontFamily) || "";
  const combined = `${fontName || ""} ${family}`;
  return {
    bold: /bold|black|heavy|semibold|demibold/i.test(combined),
    italic: /italic|oblique/i.test(combined),
  };
}

function groupItemsIntoLines(items, styles) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const normalized = [];
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const str = item.str.replace(/\u00A0/g, " ");
    if (!str.trim() && !item.hasEOL) continue;

    const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 12, 0, 0];
    const x = Number.isFinite(tr[4]) ? tr[4] : 0;
    const y = Number.isFinite(tr[5]) ? tr[5] : 0;
    const rawSize = Math.hypot(tr[2] || 0, tr[3] || 0);
    const fontSize = rawSize > 0.5 ? rawSize : (Number.isFinite(item.height) && item.height > 0.5 ? item.height : 12);
    const width = Number.isFinite(item.width) && item.width >= 0 ? item.width : str.length * fontSize * 0.5;
    const style = detectFontStyle(item.fontName, styles);

    if (str.trim()) {
      normalized.push({
        str,
        x,
        y,
        width,
        fontSize,
        bold: style.bold,
        italic: style.italic,
      });
    }
  }

  normalized.sort((a, b) => {
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.4)) {
      return yDiff;
    }
    return a.x - b.x;
  });

  const lines = [];
  for (const item of normalized) {
    const lastLine = lines[lines.length - 1];
    const tolerance = lastLine ? Math.max(2, Math.min(lastLine.fontSize, item.fontSize) * 0.45) : 0;

    if (lastLine && Math.abs(item.y - lastLine.y) <= tolerance) {
      lastLine.items.push(item);
      lastLine.fontSize = Math.max(lastLine.fontSize, item.fontSize);
    } else {
      lines.push({
        y: item.y,
        x: item.x,
        fontSize: item.fontSize,
        items: [item],
      });
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.x = line.items[0].x;
    let maxWeight = 0;
    let repSize = line.fontSize;
    const sizeCounts = new Map();
    for (const it of line.items) {
      const len = it.str.trim().length;
      if (!len) continue;
      const rounded = Math.round(it.fontSize * 2) / 2;
      const next = (sizeCounts.get(rounded) || 0) + len;
      sizeCounts.set(rounded, next);
      if (next > maxWeight) {
        maxWeight = next;
        repSize = rounded;
      }
    }
    line.fontSize = repSize;
  }

  return lines;
}

function buildLineContent(line) {
  const items = line.items;
  if (!items.length) {
    return { text: "", styledText: "", segments: [], allBold: false };
  }

  const segments = [];
  let curSegX = items[0].x;
  let curSegParts = [];

  const runs = [];
  let nonSpaceChars = 0;
  let boldChars = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const prev = i > 0 ? items[i - 1] : null;
    const trimmedLen = it.str.trim().length;
    nonSpaceChars += trimmedLen;
    if (it.bold) boldChars += trimmedLen;

    let needsSpace = false;
    let isColBreak = false;

    if (prev) {
      const prevEnd = prev.x + prev.width;
      const gap = it.x - prevEnd;
      const colThreshold = Math.max(12, line.fontSize * 1.35);
      const spaceThreshold = Math.max(1.5, line.fontSize * 0.16);

      if (gap > colThreshold) {
        isColBreak = true;
        needsSpace = true;
      } else if (gap > spaceThreshold && !/\s$/.test(prev.str) && !/^\s/.test(it.str)) {
        needsSpace = true;
      }
    }

    if (isColBreak) {
      const segText = curSegParts.join("").replace(/\s+/g, " ").trim();
      if (segText) {
        segments.push({ x: curSegX, text: segText });
      }
      curSegX = it.x;
      curSegParts = [it.str];
    } else {
      if (needsSpace) curSegParts.push(" ");
      curSegParts.push(it.str);
    }

    const pieceText = (needsSpace ? " " : "") + it.str;
    const lastRun = runs[runs.length - 1];
    if (lastRun && lastRun.bold === it.bold && lastRun.italic === it.italic) {
      lastRun.text += pieceText;
    } else {
      runs.push({ text: pieceText, bold: it.bold, italic: it.italic });
    }
  }

  const lastSegText = curSegParts.join("").replace(/\s+/g, " ").trim();
  if (lastSegText) {
    segments.push({ x: curSegX, text: lastSegText });
  }

  const text = segments.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
  const allBold = nonSpaceChars > 0 && boldChars / nonSpaceChars >= 0.85;

  let styledText = "";
  for (const r of runs) {
    const raw = r.text;
    const leadMatch = raw.match(/^\s*/);
    const trailMatch = raw.match(/\s*$/);
    const lead = leadMatch ? leadMatch[0] : "";
    const trail = trailMatch ? trailMatch[0] : "";
    const core = raw.trim();
    if (!core) {
      styledText += raw;
      continue;
    }
    const hasWord = /[\p{L}\p{N}]/u.test(core);
    if (!hasWord || (r.bold && allBold && !r.italic)) {
      styledText += raw;
    } else if (r.bold && r.italic) {
      styledText += `${lead}***${core}***${trail}`;
    } else if (r.bold) {
      styledText += `${lead}**${core}**${trail}`;
    } else if (r.italic) {
      styledText += `${lead}*${core}*${trail}`;
    } else {
      styledText += raw;
    }
  }
  styledText = styledText.replace(/\s+/g, " ").trim();

  return { text, styledText, segments, allBold };
}

function computeBodyFontSize(pagesLines) {
  const counts = new Map();
  for (const lines of pagesLines) {
    for (const line of lines) {
      const len = line.text.length;
      if (len < 3) continue;
      const rounded = Math.round(line.fontSize * 2) / 2;
      counts.set(rounded, (counts.get(rounded) || 0) + len);
    }
  }
  let bestSize = 12;
  let bestCount = -1;
  for (const [size, count] of counts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestSize = size;
    }
  }
  return bestSize;
}

function isPageNumberLine(text) {
  const t = text.trim();
  return (
    /^(?:page\s*)?\d{1,4}(?:\s*(?:\/|sur|of)\s*\d{1,4})?$/i.test(t) ||
    /^[-–—]\s*\d{1,4}\s*[-–—]$/.test(t)
  );
}

function stripHeadersAndFooters(pagesLines) {
  const pageCount = pagesLines.length;
  if (pageCount < 2) return;

  const topFreq = new Map();
  const bottomFreq = new Map();
  const normalizeEdge = (s) => s.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toLowerCase();

  if (pageCount >= 3) {
    for (const lines of pagesLines) {
      const seenTop = new Set();
      for (const l of lines.slice(0, 2)) {
        if (l.text.length > 0 && l.text.length <= 120) {
          const key = normalizeEdge(l.text);
          if (!seenTop.has(key)) {
            seenTop.add(key);
            topFreq.set(key, (topFreq.get(key) || 0) + 1);
          }
        }
      }
      const seenBottom = new Set();
      for (const l of lines.slice(-2)) {
        if (l.text.length > 0 && l.text.length <= 120) {
          const key = normalizeEdge(l.text);
          if (!seenBottom.has(key)) {
            seenBottom.add(key);
            bottomFreq.set(key, (bottomFreq.get(key) || 0) + 1);
          }
        }
      }
    }
  }

  const threshold = Math.max(3, Math.ceil(pageCount * 0.6));

  for (let p = 0; p < pagesLines.length; p++) {
    const lines = pagesLines[p];
    if (lines.length === 0) continue;

    let startIdx = 0;
    while (startIdx < lines.length && startIdx < 2) {
      const t = lines[startIdx].text;
      const key = normalizeEdge(t);
      if (isPageNumberLine(t) || (pageCount >= 3 && (topFreq.get(key) || 0) >= threshold)) {
        startIdx++;
      } else {
        break;
      }
    }

    let endIdx = lines.length;
    let checkedBottom = 0;
    while (endIdx > startIdx && checkedBottom < 2) {
      const t = lines[endIdx - 1].text;
      const key = normalizeEdge(t);
      if (isPageNumberLine(t) || (pageCount >= 3 && (bottomFreq.get(key) || 0) >= threshold)) {
        endIdx--;
        checkedBottom++;
      } else {
        break;
      }
    }

    pagesLines[p] = lines.slice(startIdx, endIdx);
  }
}

const TYPE_ATCD = /^(?:MED|CHIR|FAM|ALL|GYN|OBST|TOX|BIO|PSY|AUTRE)$/;
const TITRES_SECTIONS_PDF = /^(?:Antécédents|Traitement\s+habituel|Entretien\s+médical|Histoire\s+de\s+la\s+maladie|Examens?\s+cliniques?|Conclusion\s+de\s+l['’]examen|Évolution|Evolution|Synthèse|Sortie|Diagnostics?\s+cliniques?|Destination|Planification|Prescription\s+de\s+sortie)/i;

function estLigneAtcd(line) {
  return line && line.segments.length >= 2 && line.segments.slice(0, 2).some((s) => TYPE_ATCD.test(s.text.trim()));
}

function tryParseTable(lines, startIndex, bodySize, detectHeadings) {
  if (startIndex >= lines.length || lines[startIndex].segments.length < 2) {
    return null;
  }

  const atcdDepart = estLigneAtcd(lines[startIndex]);
  const blockStartFontSize = lines[startIndex].fontSize;
  let minRowLeftX = lines[startIndex].segments[0].x;
  let endIndex = startIndex + 1;

  while (endIndex < lines.length) {
    const line = lines[endIndex];
    const yGap = lines[endIndex - 1].y - line.y;
    if (line.segments.length >= 2) {
      if (yGap > line.fontSize * 3.2) break;
      if (line.segments[0].x < minRowLeftX) minRowLeftX = line.segments[0].x;
      endIndex++;
      continue;
    }
    // Ligne à 1 seul segment : suite d'une cellule multi-lignes si alignée à droite de la 1re colonne
    if (
      yGap > 0 &&
      yGap <= line.fontSize * 5.0 &&
      !TITRES_SECTIONS_PDF.test(line.text) &&
      line.fontSize <= blockStartFontSize * 1.15 &&
      line.x > minRowLeftX + line.fontSize * 1.2
    ) {
      endIndex++;
      continue;
    }
    break;
  }

  // Retirer d'éventuelles lignes à 1 segment en fin de bloc qui ne suivent pas une ligne multi-colonnes valide
  const block = lines.slice(startIndex, endIndex);
  const multiRows = block.filter((r) => r.segments.length >= 2);
  if (multiRows.length < (atcdDepart ? 1 : 2)) return null;

  const colAnchors = [];
  const allXs = [];
  for (const row of multiRows) {
    for (const seg of row.segments) {
      allXs.push(seg.x);
    }
  }
  allXs.sort((a, b) => a - b);

  const clusterTol = Math.max(16, block[0].fontSize * 1.5);
  for (const x of allXs) {
    const last = colAnchors[colAnchors.length - 1];
    if (last === undefined || Math.abs(x - last) > clusterTol) {
      colAnchors.push(x);
    }
  }

  if (colAnchors.length < 2 || colAnchors.length > 10) return null;

  const estValeurFormulaire = (t) =>
    /\b\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4})\b/.test(t) ||
    /\b\d{1,2}:\d{2}\b/.test(t) ||
    /\b\d+(?:[.,]\d+)?\s*(?:kg|cm|mm|mg|g|ml|l|µmol|mmol|ui|%)\b/i.test(t) ||
    /^\d+$/.test(t.trim());

  let maxDist = 0;
  const matrix = [];
  for (let rIdx = 0; rIdx < block.length; rIdx++) {
    const row = block[rIdx];
    if (row.segments.length === 1 && matrix.length > 0) {
      const seg = row.segments[0];
      let bestCol = colAnchors.length - 1;
      let bestDist = Infinity;
      for (let c = 1; c < colAnchors.length; c++) {
        const dist = Math.abs(seg.x - colAnchors[c]);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      const cleanCell = seg.text.replace(/\|/g, "\\|").trim();
      const prevRow = matrix[matrix.length - 1];
      const cur = prevRow[bestCol];
      const yGap = rIdx > 0 ? block[rIdx - 1].y - row.y : 0;
      const sautParagraphe = yGap > row.fontSize * 1.7;
      if (!cur) {
        prevRow[bestCol] = cleanCell;
      } else if (/^[-•●]\s/.test(cleanCell) || sautParagraphe) {
        prevRow[bestCol] = `${cur}<br>${cleanCell}`;
      } else if (/\($/.test(cur)) {
        prevRow[bestCol] = `${cur}${cleanCell}`;
      } else {
        prevRow[bestCol] = `${cur} ${cleanCell}`;
      }
      continue;
    }

    const cells = new Array(colAnchors.length).fill("");
    for (const seg of row.segments) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < colAnchors.length; c++) {
        const dist = Math.abs(seg.x - colAnchors[c]);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      if (bestDist > maxDist) maxDist = bestDist;
      const cleanCell = seg.text.replace(/\|/g, "\\|").trim();
      cells[bestCol] = cells[bestCol] ? `${cells[bestCol]} ${cleanCell}` : cleanCell;
    }
    matrix.push(cells);
  }

  // Tableau d'antécédents (Date | Type | Antécédent) : garder toujours les 3 colonnes et un en-tête propre
  const nbAtcd = matrix.filter((r) => TYPE_ATCD.test(r[0]) || (r.length >= 2 && TYPE_ATCD.test(r[1]))).length;
  const estTableauAtcd = nbAtcd > 0 && nbAtcd >= Math.ceil(matrix.length * 0.5);

  // Éviter de transformer une grille de formulaire (ex. Entrée / Sortie / Médecin référent + Unité / Responsable)
  // avec cases vides en faux tableau à colonnes décalées
  if (matrix.length === 2 && !estTableauAtcd) {
    const segs0 = multiRows[0].segments;
    const row0HasValue = segs0.some((s, idx) => idx > 0 && estValeurFormulaire(s.text));
    const melangeValeursEtLibelles =
      row0HasValue &&
      segs0.some((s, idx) => idx > 0 && !estValeurFormulaire(s.text));
    const entetesIncomplets = row0HasValue && segs0.length < colAnchors.length;
    const paireCleValeur = colAnchors.length === 2 && segs0.length === 2 && estValeurFormulaire(segs0[1].text);
    const colonnesDecalees = colAnchors.length >= 3 && maxDist > block[0].fontSize * 1.1;
    if (melangeValeursEtLibelles || entetesIncomplets || paireCleValeur || colonnesDecalees) {
      return null;
    }
  }

  let finalMatrix = matrix;
  let colCount = colAnchors.length;
  if (estTableauAtcd) {
    const typeEnCol0 =
      matrix.some((r) => TYPE_ATCD.test(r[0])) &&
      matrix.every((r) => !r[0] || TYPE_ATCD.test(r[0]));
    if (typeEnCol0 && colCount <= 3) {
      finalMatrix = matrix.map((r) => ["", ...r]);
      colCount++;
    }
    const dejaEntete = /^date$/i.test(finalMatrix[0][0]) && /^type$/i.test(finalMatrix[0][1] || "");
    if (!dejaEntete && colCount === 3) {
      finalMatrix = [["Date", "Type", "Antécédent"], ...finalMatrix];
    } else if (!dejaEntete && colCount === 4) {
      finalMatrix = [["Date", "Type", "Antécédent", "Commentaire"], ...finalMatrix];
    }
  }

  const escapeRow = (cells) => `| ${cells.join(" | ")} |`;
  const sepRow = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const out = [escapeRow(finalMatrix[0]), sepRow, ...finalMatrix.slice(1).map(escapeRow)].join("\n");

  return { markdown: out, nextIndex: endIndex, isAtcdTable: estTableauAtcd, colCount, rows: finalMatrix };
}

function getHeadingLevel(line, bodySize, detectHeadings) {
  if (!detectHeadings) return 0;
  const text = line.text;
  if (!text || text.length > 140) return 0;
  const isList = /^([•●◦▪▫‣⁃\-–—*]|\d{1,3}[.)])\s+/.test(text);

  const ratio = line.fontSize / (bodySize || 12);
  if (ratio >= 1.45) return 1;
  if (ratio >= 1.25) return 2;
  if (ratio >= 1.1 && !isList) return 3;

  if (
    line.allBold &&
    !isList &&
    text.length <= 85 &&
    !/[.,;!?]$/.test(text) &&
    !/^\d+(\s|$)/.test(text)
  ) {
    return 3;
  }
  return 0;
}

function normalizeListLine(plainText, styledText) {
  const bulletPlain = plainText.match(/^([•●◦▪▫‣⁃–—\-*])\s+(.+)$/);
  if (bulletPlain) {
    const marker = bulletPlain[1];
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cleaned = styledText.replace(
      new RegExp(`^(\\*\\*\\*|\\*\\*|\\*)?${escaped}(?:\\1)?\\s+`),
      (m, open) => (open && m.startsWith(`${open}${marker}${open}`) ? "" : open || "")
    );
    return { isList: true, text: `- ${cleaned.trim()}` };
  }
  const numPlain = plainText.match(/^(\d{1,3})[.)]\s+(.+)$/);
  if (numPlain) {
    const num = numPlain[1];
    const cleaned = styledText.replace(
      new RegExp(`^(\\*\\*\\*|\\*\\*|\\*)?${num}[.)](?:\\1)?\\s+`),
      (m, open) => (open && m.includes(`${num}${open}`) ? "" : open || "")
    );
    return { isList: true, text: `${num}. ${cleaned.trim()}` };
  }
  return { isList: false, text: styledText };
}

function cleanEmptyFormFields(text) {
  let out = text.replace(/\b(?:Poids\s*:?\s*kg|Taille\s*:?\s*cm|IMC\s*:?\s*kg\/m[2²])\b/gi, " ");
  if (/^Entrée\b/.test(out)) {
    out = out.replace(/\s+\bSortie\b(?=\s*(?:\bMédecin\s+référent\b|$))/g, "");
    out = out.replace(/\s+\bMédecin\s+référent\s*:?\s*$/g, "");
  }
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

function joinWrappedLines(prevText, nextText) {
  if (/[\p{Ll}]-$/u.test(prevText) && /^[\p{Ll}]/u.test(nextText)) {
    return prevText.slice(0, -1) + nextText;
  }
  return `${prevText} ${nextText}`;
}

function convertPagesToMarkdown(pagesData, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const pagesLines = pagesData.map((page) => {
    const rawLines = groupItemsIntoLines(page.items || [], page.styles || {});
    return rawLines
      .map((line) => {
        const content = buildLineContent(line);
        return {
          y: line.y,
          x: line.x,
          fontSize: line.fontSize,
          text: content.text,
          styledText: content.styledText,
          segments: content.segments,
          allBold: content.allBold,
        };
      })
      .filter((l) => l.text.length > 0);
  });

  const rawCharCount = pagesLines.reduce(
    (sum, lines) => sum + lines.reduce((s, l) => s + l.text.replace(/\s+/g, "").length, 0),
    0
  );

  if (rawCharCount === 0) {
    return { markdown: "", charCount: 0 };
  }

  if (opts.cleanHeadersFooters) {
    stripHeadersAndFooters(pagesLines);
  }

  const bodySize = computeBodyFontSize(pagesLines);
  const pageBlocks = [];

  for (const lines of pagesLines) {
    if (lines.length === 0) continue;

    const blocks = [];
    let currentPara = null;
    let prevLine = null;

    const flushPara = () => {
      if (currentPara) {
        blocks.push({ type: "para", text: currentPara });
        currentPara = null;
      }
    };

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      if (opts.detectTables) {
        const tableRes = tryParseTable(lines, i, bodySize, opts.detectHeadings);
        if (tableRes) {
          flushPara();
          blocks.push({ type: "table", text: tableRes.markdown });
          prevLine = lines[tableRes.nextIndex - 1];
          i = tableRes.nextIndex;
          continue;
        }
      }

      const headingLevel = getHeadingLevel(line, bodySize, opts.detectHeadings);
      if (headingLevel > 0) {
        flushPara();
        const prefix = "#".repeat(headingLevel);
        blocks.push({ type: "heading", text: `${prefix} ${line.text}` });
        prevLine = line;
        i++;
        continue;
      }

      const listInfo = normalizeListLine(line.text, line.styledText || line.text);
      if (listInfo.isList) {
        flushPara();
        blocks.push({ type: "list", text: listInfo.text });
        prevLine = line;
        i++;
        continue;
      }

      const lineText = cleanEmptyFormFields(line.styledText || line.text);
      if (!lineText) {
        prevLine = line;
        i++;
        continue;
      }
      const yGap = prevLine ? prevLine.y - line.y : 0;
      const normalLineStep = Math.max(line.fontSize, bodySize) * 1.7;
      const sameBlock =
        currentPara !== null &&
        prevLine !== null &&
        yGap > 0 &&
        yGap <= normalLineStep;

      if (opts.preserveLineBreaks) {
        if (sameBlock) {
          currentPara += `\n${lineText}`;
        } else {
          flushPara();
          currentPara = lineText;
        }
      } else {
        const sameParagraph =
          sameBlock &&
          !/[.!?:]$/.test(currentPara) &&
          Math.abs(line.x - prevLine.x) <= bodySize * 2.2;

        if (sameParagraph) {
          currentPara = joinWrappedLines(currentPara, lineText);
        } else {
          flushPara();
          currentPara = lineText;
        }
      }

      prevLine = line;
      i++;
    }

    flushPara();
    if (blocks.length > 0) {
      let pageMd = "";
      for (let b = 0; b < blocks.length; b++) {
        if (b > 0) {
          const sameList = blocks[b - 1].type === "list" && blocks[b].type === "list";
          pageMd += sameList ? "\n" : "\n\n";
        }
        pageMd += blocks[b].text;
      }
      pageBlocks.push(pageMd);
    }
  }

  const separator = opts.includePageSeparators ? "\n\n---\n\n" : "\n\n";
  const markdown = pageBlocks.join(separator).replace(/\n{3,}/g, "\n\n").trim();
  return { markdown, charCount: rawCharCount };
}

class PdfMdPlugin extends Plugin {
  onload() {
    this.convertingPaths = new Set();

    this.addCommand({
      id: "convertir-pdf-en-md",
      name: "Convertir le PDF actif en Markdown",
      checkCallback: (checking) => {
        const pdfFile = this.getActivePdfFile();
        if (!pdfFile) return false;
        if (!checking) this.convertPdfFile(pdfFile);
        return true;
      },
    });

    this.addCommand({
      id: "convertir-pdf-fhr",
      name: "FHR : remplacer le PDF actif par la note nettoyée",
      checkCallback: (checking) => {
        const pdfFile = this.getActivePdfFile();
        if (!pdfFile) return false;
        if (!checking) this.convertPdfFile(pdfFile, { fhr: true, leaf: this.getActivePdfLeaf() });
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && file.extension.toLowerCase() === "pdf") {
          menu.addItem((item) => {
            item
              .setTitle("Convertir en Markdown")
              .setIcon("file-text")
              .onClick(() => this.convertPdfFile(file));
          });
          menu.addItem((item) => {
            item
              .setTitle("FHR (remplacer par la note nettoyée)")
              .setIcon("file-check")
              .onClick(() => this.convertPdfFile(file, { fhr: true }));
          });
        }
      })
    );

    const refresh = () => this.refreshAllPdfLeaves();
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => leaf && this.ensurePdfHeaderButton(leaf)));
    this.registerEvent(this.app.workspace.on("layout-change", refresh));
    this.app.workspace.onLayoutReady(refresh);
    refresh();
  }

  onunload() {
    document.querySelectorAll("." + CLS + ", ." + CLS_FHR).forEach((el) => el.remove());
  }

  getActivePdfLeaf() {
    const activeView = this.app.workspace.getActiveViewOfType(ItemView);
    if (activeView && activeView.getViewType() === "pdf" && activeView.file instanceof TFile) {
      return activeView.leaf || this.app.workspace.activeLeaf || null;
    }
    return null;
  }

  getActivePdfFile() {
    const activeView = this.app.workspace.getActiveViewOfType(ItemView);
    if (activeView && activeView.getViewType() === "pdf" && activeView.file instanceof TFile) {
      return activeView.file;
    }
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile instanceof TFile && activeFile.extension.toLowerCase() === "pdf") {
      return activeFile;
    }
    return null;
  }

  refreshAllPdfLeaves() {
    this.app.workspace.iterateAllLeaves((leaf) => {
      this.ensurePdfHeaderButton(leaf);
    });
  }

  ensurePdfHeaderButton(leaf) {
    if (!leaf || !leaf.view || leaf.view.getViewType() !== "pdf") return;

    const container =
      leaf.view.containerEl?.closest(".workspace-leaf-content") ||
      leaf.containerEl ||
      leaf.view.containerEl?.closest(".workspace-leaf");
    if (!container) return;

    const actionsEl = container.querySelector(".view-header .view-actions");
    if (!actionsEl) return;

    if (!actionsEl.querySelector("." + CLS_FHR)) {
      const fhrBtn = document.createElement("a");
      fhrBtn.className = `clickable-icon view-action ${CLS_FHR}`;
      fhrBtn.setAttribute("aria-label", "FHR : remplacer le PDF par la note nettoyée");
      fhrBtn.setAttribute("title", "FHR : remplacer le PDF par la note nettoyée");
      fhrBtn.textContent = "FHR";

      fhrBtn.addEventListener("click", async (evt) => {
        evt.preventDefault();
        evt.stopPropagation();

        const file = leaf.view.file;
        if (!(file instanceof TFile)) {
          new Notice("Impossible de retrouver le fichier PDF actif.");
          return;
        }

        fhrBtn.classList.add("is-converting");
        try {
          await this.convertPdfFile(file, { fhr: true, leaf });
        } finally {
          fhrBtn.classList.remove("is-converting");
        }
      });

      actionsEl.prepend(fhrBtn);
    }

    if (!actionsEl.querySelector("." + CLS)) {
      const btn = document.createElement("a");
      btn.className = `clickable-icon view-action ${CLS}`;
      btn.setAttribute("aria-label", "Convertir en Markdown");
      btn.setAttribute("title", "Convertir ce PDF en Markdown");
      setIcon(btn, "file-text");

      btn.addEventListener("click", async (evt) => {
        evt.preventDefault();
        evt.stopPropagation();

        const file = leaf.view.file;
        if (!(file instanceof TFile)) {
          new Notice("Impossible de retrouver le fichier PDF actif.");
          return;
        }

        btn.classList.add("is-converting");
        try {
          await this.convertPdfFile(file);
        } finally {
          btn.classList.remove("is-converting");
        }
      });

      actionsEl.prepend(btn);
    }
  }

  async readSettings() {
    const all = (await this.loadData()) || {};
    return Object.assign({}, DEFAULTS, all.pdfToMd || {});
  }

  async convertPdfFile(pdfFile, opts = {}) {
    const fhr = !!opts.fhr;
    if (this.convertingPaths.has(pdfFile.path)) {
      new Notice(`Conversion déjà en cours pour ${pdfFile.name}.`);
      return;
    }
    this.convertingPaths.add(pdfFile.path);

    let pdfDoc = null;
    try {
      const settings = await this.readSettings();
      const arrayBuffer = await this.app.vault.readBinary(pdfFile);
      const pdfjsLib = await loadPdfJs();
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
      pdfDoc = await loadingTask.promise;

      const pagesData = [];
      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);
        const textContent = await page.getTextContent();
        pagesData.push({
          items: textContent.items || [],
          styles: textContent.styles || {},
        });
      }

      const { markdown, charCount } = convertPagesToMarkdown(pagesData, settings);
      if (charCount < 10 || !markdown) {
        new Notice(
          `Aucun texte extractible dans « ${pdfFile.name} » (probablement un PDF scanné). Aucune note créée.`,
          6000
        );
        return;
      }

      let bodyMarkdown = markdown;
      if (fhr) {
        const eff = typeof MODULES !== "undefined" && MODULES.effaceur && MODULES.effaceur._test;
        const termes = eff && eff.lireTermes ? await eff.lireTermes(this.app) : null;
        if (!termes) {
          new Notice("Note SCRIPT introuvable dans le coffre : PDF conservé.", 5000);
          return;
        }
        bodyMarkdown = eff.effacer(markdown, termes).texte;
      }

      const header = !fhr && settings.embedPdfLink ? `![[${pdfFile.path}]]\n\n` : "";
      const finalContent = `${header}${bodyMarkdown}\n`;

      const effectiveSettings = fhr ? Object.assign({}, settings, { conflictMode: "overwrite" }) : settings;
      const targetPath = await this.resolveTargetPath(pdfFile, effectiveSettings);
      const existing = this.app.vault.getAbstractFileByPath(targetPath);

      let createdFile;
      if (existing instanceof TFile) {
        await this.app.vault.modify(existing, finalContent);
        createdFile = existing;
      } else {
        createdFile = await this.app.vault.create(targetPath, finalContent);
      }

      if (fhr) {
        const pdfLeaves = [];
        this.app.workspace.iterateAllLeaves((l) => {
          if (l.view && l.view.getViewType() === "pdf" && l.view.file && l.view.file.path === pdfFile.path) {
            pdfLeaves.push(l);
          }
        });
        if (opts.leaf && !pdfLeaves.includes(opts.leaf)) pdfLeaves.unshift(opts.leaf);
        if (pdfLeaves.length > 0) {
          for (const l of pdfLeaves) {
            await l.openFile(createdFile);
          }
        } else {
          const leaf = this.app.workspace.getLeaf("tab");
          await leaf.openFile(createdFile);
        }
        if (this.app.fileManager && typeof this.app.fileManager.trashFile === "function") {
          await this.app.fileManager.trashFile(pdfFile);
        } else {
          await this.app.vault.trash(pdfFile, false);
        }
        new Notice(`FHR créée : ${createdFile.path}`, 4000);
      } else {
        new Notice(`Note créée : ${createdFile.path}`, 4000);
        if (settings.openAfterConvert && createdFile instanceof TFile) {
          const leaf = this.app.workspace.getLeaf("tab");
          await leaf.openFile(createdFile);
        }
      }
    } catch (err) {
      console.error("[Outils hospit / pdfmd] Erreur de conversion :", err);
      new Notice(`Erreur lors de la conversion de ${pdfFile.name} : ${err.message || err}`, 6000);
    } finally {
      if (pdfDoc && typeof pdfDoc.destroy === "function") {
        try {
          await pdfDoc.destroy();
        } catch (_) {
          // Ignore cleanup errors
        }
      }
      this.convertingPaths.delete(pdfFile.path);
    }
  }

  async resolveTargetPath(pdfFile, settings) {
    let folder = (settings.outputFolder || "").trim();
    if (!folder) {
      folder = pdfFile.parent && pdfFile.parent.path !== "/" ? pdfFile.parent.path : "";
    } else {
      folder = normalizePath(folder);
      await this.ensureFolderExists(folder);
    }

    const baseName = pdfFile.basename;
    const prefix = folder ? `${folder}/` : "";

    if (settings.conflictMode === "overwrite") {
      return normalizePath(`${prefix}${baseName}.md`);
    }

    let candidate = normalizePath(`${prefix}${baseName}.md`);
    let index = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = normalizePath(`${prefix}${baseName} (${index}).md`);
      index++;
    }
    return candidate;
  }

  async ensureFolderExists(folderPath) {
    const parts = normalizePath(folderPath).split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }
}

PdfMdPlugin._test = {
  convertPagesToMarkdown,
  groupItemsIntoLines,
  buildLineContent,
  tryParseTable,
  stripHeadersAndFooters,
};

module.exports = PdfMdPlugin;
