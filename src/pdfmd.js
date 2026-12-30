const {
  ItemView,
  Modal,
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

  const endX = items.reduce((mx, it) => {
    const rawLen = it.str.length;
    const trLen = it.str.trimEnd().length;
    const effEnd = trLen < rawLen && rawLen > 0 ? it.x + it.width * (trLen / rawLen) : it.x + it.width;
    return Math.max(mx, effEnd);
  }, items[0].x);

  const firstWord = text.split(/\s+/)[0] || "";
  let firstWordWidth = firstWord.length * line.fontSize * 0.45;
  if (firstWord) {
    const it0 = items[0];
    const trimmed0 = it0.str.trimStart();
    if (trimmed0.length >= firstWord.length && it0.str.length > 0) {
      firstWordWidth = (it0.width / it0.str.length) * firstWord.length;
    } else {
      let rem = firstWord.length, w = 0;
      for (const it of items) {
        if (rem <= 0) break;
        const s = it.str.trimStart();
        const take = Math.min(rem, s.length);
        w = it.x + (it.str.length > 0 ? it.width * (take / it.str.length) : 0) - it0.x;
        rem -= take;
      }
      if (w > 0) firstWordWidth = w;
    }
  }

  return { text, styledText, segments, allBold, endX, firstWordWidth };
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

function normalizeListLine(plainText, styledText, openContext = false) {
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
  if (numPlain && Number(numPlain[1]) <= 50 && !openContext) {
    const num = numPlain[1];
    const cleaned = styledText.replace(
      new RegExp(`^(\\*\\*\\*|\\*\\*|\\*)?${num}[.)](?:\\1)?\\s+`),
      (m, open) => (open && m.includes(`${num}${open}`) ? "" : open || "")
    );
    return { isList: true, text: `${num}. ${cleaned.trim()}` };
  }
  return { isList: false, text: styledText };
}

function canJoinTokenTight(prevText, nextText) {
  return (
    (/(?:['’]|\/)$/.test(prevText) && /^[\p{L}\p{N}]/u.test(nextText)) ||
    (/\d\.$/.test(prevText) && /^\d/.test(nextText))
  );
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
          endX: content.endX,
          firstWordWidth: content.firstWordWidth,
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
  const longEndXs = pagesLines
    .flat()
    .filter((l) => l.text.length > 35 && l.fontSize <= bodySize * 1.15 && l.x < 150)
    .map((l) => l.endX);
  const rightMargin = longEndXs.length ? Math.max(...longEndXs) : 0;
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

      const normalLineStep = Math.max(line.fontSize, bodySize) * 1.7;
      const yGap = prevLine ? prevLine.y - line.y : 0;
      const inOpenPara =
        currentPara !== null &&
        prevLine !== null &&
        yGap > 0 &&
        yGap <= normalLineStep &&
        (/\([^)]*$/.test(currentPara) || !/[.!?:]$/.test(currentPara));

      const listInfo = normalizeListLine(line.text, line.styledText || line.text, inOpenPara);
      if (listInfo.isList) {
        flushPara();
        blocks.push({
          type: "list",
          text: listInfo.text,
          lastLine: line.styledText || line.text,
          x: line.x,
        });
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

      const lastBlock = blocks[blocks.length - 1];
      if (
        currentPara === null &&
        lastBlock &&
        lastBlock.type === "list" &&
        prevLine !== null &&
        yGap > 0 &&
        yGap <= normalLineStep &&
        !/^(?:->|=>|>|\d+\s*[-/]|MT\s*:)/i.test(lineText) &&
        !/^[^.!?]{1,40}:$/.test(lineText) &&
        (!/[.!?:]$/.test(lastBlock.lastLine) || line.x > lastBlock.x + bodySize * 0.8)
      ) {
        lastBlock.text += canJoinTokenTight(lastBlock.lastLine, lineText) ? lineText : ` ${lineText}`;
        lastBlock.lastLine = lineText;
        prevLine = line;
        i++;
        continue;
      }

      const sameBlock =
        currentPara !== null &&
        prevLine !== null &&
        yGap > 0 &&
        yGap <= normalLineStep;

      if (opts.preserveLineBreaks) {
        if (sameBlock) {
          const spaceWidth = bodySize * 0.35;
          const margeAtteinte =
            rightMargin > 0 &&
            prevLine.endX + spaceWidth + line.firstWordWidth >= rightMargin - bodySize * 0.45 &&
            !/[.!?:]$/.test(prevLine.text) &&
            !/^(?:->|=>|>|\d+\s*[-/]|MT\s*:)/i.test(lineText) &&
            !/^[^.!?]{1,40}:$/.test(lineText) &&
            Math.abs(line.x - prevLine.x) <= bodySize * 2.5;
          if (canJoinTokenTight(currentPara, lineText)) {
            currentPara += lineText;
          } else if (margeAtteinte) {
            currentPara += ` ${lineText}`;
          } else {
            currentPara += `\n${lineText}`;
          }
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

// Only flattened RGB bytes enter the new document. Never copy PDF objects.
async function flattenedPdf(count, render) {
  const chunks = [], offsets = [0], encoder = new TextEncoder();
  let length = 0;
  function put(value) {
    const bytes = typeof value === "string" ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  }
  function object(id, dict, stream) {
    offsets[id] = length;
    put(`${id} 0 obj\n<< ${dict}`);
    if (stream) {
      put(` /Length ${stream.length} >>\nstream\n`);
      put(stream);
      put("\nendstream");
    } else put(" >>");
    put("\nendobj\n");
  }
  put("%PDF-1.7\n%âãÏÓ\n");
  object(1, "/Type /Catalog /Pages 2 0 R");
  object(2, `/Type /Pages /Count ${count} /Kids [${Array.from({length:count}, (_,i)=>3+i*3+" 0 R").join(" ")}]`);
  for (let i=0; i<count; i++) {
    const {canvas, width, height} = await render(i);
    const id = 3+i*3, w = canvas.width, h = canvas.height;
    const rgba = canvas.getContext("2d").getImageData(0,0,w,h).data;
    const rgb = new Uint8Array(w*h*3);
    for (let j=0,k=0; j<rgba.length; j+=4) {
      rgb[k++] = rgba[j]; rgb[k++] = rgba[j+1]; rgb[k++] = rgba[j+2];
    }
    const zipped = new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"));
    const data = new Uint8Array(await new Response(zipped).arrayBuffer());
    object(id, `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im ${id+2} 0 R >> >> /Contents ${id+1} 0 R`);
    object(id+1, "", encoder.encode(`q ${width} 0 0 ${height} 0 0 cm /Im Do Q`));
    object(id+2, `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`,data);
    canvas.width = 0;
  }
  const start = length;
  put(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const n of offsets.slice(1)) put(String(n).padStart(10,"0")+" 00000 n \n");
  put(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(chunks).arrayBuffer();
}

// Local OCR. A job owns its worker and never passes the original PDF to it.
class LocalOcr {
  async start() {
    const [code,model] = ocrAssets();
    const decode = s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
    const stream = new Blob([decode(code)]).stream().pipeThrough(new DecompressionStream("gzip"));
    this.url = URL.createObjectURL(new Blob([await new Response(stream).arrayBuffer()],{type:"text/javascript"}));
    this.worker = new Worker(this.url);
    await this.call("load",{options:{lstmOnly:true}});
    await this.call("loadLanguage",{langs:[{code:"fra",data:decode(model)}],options:{cacheMethod:"none",lstmOnly:true}});
    await this.call("initialize",{langs:"fra",oem:1});
  }
  call(action,payload) {
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>reject(Error("Délai OCR dépassé")),120000);
      this.worker.onerror = e=>{clearTimeout(timer);reject(Error(e.message || "OCR indisponible"));};
      this.worker.onmessage = ({data:m})=>{
        if(m.status==="progress") return;
        clearTimeout(timer);
        if(m.status==="resolve") resolve(m.data);
        else reject(Error("Échec OCR : "+m.data));
      };
      this.worker.postMessage({action,payload,workerId:"local",jobId:action});
    });
  }
  mode(psm) {
    return this.call("setParameters",{params:{tessedit_pageseg_mode:psm}});
  }
  stop() {
    this.worker?.terminate();
    if(this.url) URL.revokeObjectURL(this.url);
  }
  async words(canvas,width,height) {
    if(!this.worker) await this.start();
    const ratio = 2100/Math.max(canvas.width,canvas.height);
    if(ratio<1) {
      const small = document.createElement("canvas");
      small.width = Math.ceil(canvas.width*ratio);
      small.height = Math.ceil(canvas.height*ratio);
      const ctx = small.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(canvas,0,0,small.width,small.height);
      canvas = small;
    }
    const blob = await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    const image = new Uint8Array(await blob.arrayBuffer());
    const {tsv} = await this.call("recognize",{image,options:{},output:{tsv:true}});
    const words = [];
    for(const row of tsv.split("\n")) {
      const col = row.split("\t");
      if(col[0]!=="5" || !col[11]?.trim()) continue;
      const [x,y,w,h] = col.slice(6,10).map(Number);
      if(!(w>0 && h>0)) continue;
      const size = h*height/canvas.height;
      words.push({str:col[11].trim(),ligne:col.slice(2,5).join("-"),width:w*width/canvas.width,height:size,
        transform:[size,0,0,size,x*width/canvas.width,height-(y+h)*height/canvas.height]});
    }
    return words;
  }
}

// CR des urgences réduit à des images (PDF masqué) : les traits des cadres font sauter des lignes à l'OCR.
// Efface tout trait long (cadres, soulignés, carrés noirs) et rend les positions des traits.
function effacerTraits(canvas) {
  const w=canvas.width, h=canvas.height, ctx=canvas.getContext("2d");
  const img=ctx.getImageData(0,0,w,h), d=img.data, noir=new Uint8Array(w*h), trait=new Uint8Array(w*h);
  for(let i=0;i<noir.length;i++) noir[i]=d[i*4]+d[i*4+1]+d[i*4+2]<540 ? 1 : 0;
  const horizontaux=[], verticaux=[];
  const suivre=(n,m,pas,saut,min,liste)=>{
    for(let a=0;a<n;a++) for(let b=0,debut=0;b<=m;b++) {
      if(b<m && noir[a*saut+b*pas]) continue;
      if(b-debut>=min) {
        liste.push({pos:a,de:debut,a:b});
        for(let k=debut;k<b;k++) trait[a*saut+k*pas]=1;
      }
      debut=b+1;
    }
  };
  suivre(h,w,1,w,Math.round(w*0.055),horizontaux);
  suivre(w,h,w,1,Math.round(h*0.0165),verticaux);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    if(!trait[y*w+x]) continue;
    for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++) for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++) {
      const k=(v*w+u)*4;
      d[k]=d[k+1]=d[k+2]=255;
    }
  }
  ctx.putImageData(img,0,0);
  return {horizontaux,verticaux};
}

const ENTETES_URGENCES = [
  [/^date/i,"Date/Heure"],[/^f[c€e]$/i,"FC"],[/^t.?$/i,"T°"],[/^fr$/i,"FR"],[/^satur/i,"Saturation"],
  [/^d[ée]bit/i,"DébitO²"],[/^avec/i,"AvecousansO²"],[/^pam$/i,"PAM"],[/^pa$/i,"PA"],[/^glyc/i,"glycémie"],
  [/^douleur.*evs/i,"douleurEVS"],[/^douleur.*en$/i,"douleurEN"],[/^glasg/i,"Glasgow"],[/^pose/i,"PoseVVP"],
  [/^taille/i,"tailledéclarée"],[/^statut/i,"StatutCOVID"],[/^nih/i,"NIHSS"],[/^c[ée]ton/i,"Cétonémie"],
];

// Tableau des constantes lu case par case, d'après ses traits. Rend un mot par case, ou null si le tableau n'est pas sûr.
async function casesConstantes(canvas,traits,words,ocr,width,height) {
  const px=canvas.width/width, haut=t=>(height-t.transform[5]-t.height)*px;
  const titre=words.find(t=>/^Surveillances/i.test(t.str));
  if(!titre) return null;
  const regrouper=l=>[...new Set(l)].sort((a,b)=>a-b).filter((v,i,t)=>!i || v-t[i-1]>4);
  const bas=haut(titre);
  const larges=traits.horizontaux.filter(t=>t.pos>bas && t.a-t.de>canvas.width*0.6);
  const debut=Math.min(...larges.map(t=>t.pos));
  if(!Number.isFinite(debut) || debut-bas>canvas.height*0.06) return null;
  const bords=traits.verticaux.filter(t=>t.de<=debut+8 && t.a>debut+20);
  if(!bords.length) return null;
  const fin=Math.max(...bords.map(t=>t.a));
  const xs=regrouper(bords.filter(t=>t.a>=fin-8).map(t=>t.pos));
  const ys=regrouper(larges.filter(t=>t.pos<=fin+8).map(t=>t.pos));
  if(xs.length<7 || ys.length<3) return null;
  const lire=async(x,y,r,b)=>{
    const w=r-x, h=b-y, source=canvas.getContext("2d").getImageData(x,y,w,h).data;
    let encre=0;
    for(let i=0;i<source.length;i+=4) if(source[i]+source[i+1]+source[i+2]<380) encre++;
    if(encre<12) return "";
    const c=document.createElement("canvas"), marge=30;
    c.width=w*2+marge*2; c.height=h*2+marge*2;
    const ctx=c.getContext("2d");
    ctx.fillStyle="white"; ctx.fillRect(0,0,c.width,c.height);
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(canvas,x,y,w,h,marge,marge,w*2,h*2);
    return (await ocr.words(c,c.width,c.height)).map(t=>t.str).join("") || "?"; // case remplie mais illisible
  };
  const items=[], colonnes=[];
  await ocr.mode("6");
  try {
    for(let j=0;j<ys.length-1;j++) for(let i=0;i<xs.length-1;i++) {
      let str=await lire(xs[i]+4,ys[j]+4,xs[i+1]-3,ys[j+1]-3);
      if(!str) continue;
      if(!j) str=ENTETES_URGENCES.find(([re])=>re.test(str))?.[1] ?? str;
      else {
        str=str.replace(/^[|:;'‘’]+|[|;'‘’]+$/g,"").replace(/,/g,".");
        // Le point de « 36 / .8 » coupé sur deux lignes se perd
        if(colonnes[i]==="T°") str=str.replace(/^(3\d|4[0-3])(\d)$/,"$1.$2");
      }
      if(!j) colonnes[i]=str;
      items.push({str,ligne:"c"+j,width:(xs[i+1]-xs[i])/px-16,height:11,
        transform:[11,0,0,11,xs[i]/px+2,height-ys[j]/px-13]});
    }
  } finally { await ocr.mode("3"); }
  return {items,haut:height-ys[0]/px,bas:height-ys.at(-1)/px};
}

// Une seule taille et une seule hauteur par ligne, sinon chaque mot plus grand devient un titre
function uniformiserLignes(items) {
  const lignes=new Map();
  for(const t of items) lignes.set(t.ligne,[...(lignes.get(t.ligne)||[]),t]);
  const puces=[...lignes].filter(([,l])=>l.every(t=>/^[-–—•]$/.test(t.str)));
  for(const ligne of lignes.values()) {
    const ys=ligne.map(t=>t.transform[5]).sort((a,b)=>a-b), y=ys[Math.floor(ys.length/2)];
    ligne.forEach((t,i)=>{
      t.transform=[11,0,0,11,t.transform[4],y];
      t.height=11;
      if(t.str==="|") t.str="l";
      if(t.str==="O" && ligne[i-1]?.str.endsWith(":")) t.str="0";
      if(!i) t.str=t.str.replace(/^TIT(?=:?$)/,"TTT");
    });
  }
  // Un tiret isolé, plus haut que sa ligne, rejoint le texte à sa droite
  for(const [cle,l] of puces) for(const t of l) {
    const voisin=items.filter(u=>u.ligne!==cle && !/^[-–—•]$/.test(u.str) && u.transform[4]>t.transform[4] && Math.abs(u.transform[5]-t.transform[5])<8)
      .sort((a,b)=>Math.abs(a.transform[5]-t.transform[5])-Math.abs(b.transform[5]-t.transform[5]))[0];
    if(voisin) t.transform=[11,0,0,11,t.transform[4],voisin.transform[5]];
  }
}

// Cases à cocher d'une page image : effacées avant l'OCR, qui confond cochée et vide, et rendues en ☒ ou ☐
function casesACocher(canvas,width,height) {
  const w=canvas.width, h=canvas.height, ctx=canvas.getContext("2d"), px=w/width;
  const img=ctx.getImageData(0,0,w,h), d=img.data;
  const noir=(x,y)=>x>=0 && y>=0 && x<w && y<h && d[(y*w+x)*4]+d[(y*w+x)*4+1]+d[(y*w+x)*4+2]<480;
  const min=Math.round(px*6.5), max=Math.round(px*12), cases=[];
  const plein=(n,test)=>{ let k=0; for(let i=0;i<n;i++) if(test(i)) k++; return k>=n*0.93; };
  for(let y=0;y<h-min;y++) for(let x=0;x<w-min;x++) {
    if(!noir(x,y) || noir(x-1,y)) continue;
    let c=0;
    while(c<=max && noir(x+c,y)) c++;
    if(c<min || c>max) continue;
    let r=0;
    while(r<=max && noir(x,y+r)) r++;
    if(r<min || r>max || Math.abs(r-c)>px*1.5) continue;
    if(!plein(c,i=>noir(x+i,y+r-1)) || !plein(r,i=>noir(x+c-1,y+i))) continue;
    const m=Math.round(c*0.25);
    let encre=0, total=0;
    for(let v=y+m;v<y+r-m;v++) for(let u=x+m;u<x+c-m;u++) { total++; if(noir(u,v)) encre++; }
    cases.push({str:encre/total>0.12 ? "☒" : "☐",x,y,c,r});
    for(let v=y-1;v<=y+r;v++) for(let u=x-1;u<=x+c;u++) {
      const k=(v*w+u)*4;
      if(k>=0 && k<d.length) d[k]=d[k+1]=d[k+2]=255;
    }
  }
  ctx.putImageData(img,0,0);
  return cases.map(t=>({str:t.str,x:t.x/px,width:t.c/px,y:height-(t.y+t.r)/px}));
}

// Courriers et consultations du CH de Riom : bord droit de la colonne des praticiens (points), ou 0 sans colonne
const COLONNE_RIOM = /^(?:Chirurgie|Urologie|Orthopédique|Viscérale|Gynécologie|Pneumologie|Rhumatologie|Ophtalmologie|Cardiologues?|Cardiologique|Cardiologie|Secrétariat|Cadre|Dr|Pr)\b/i;
function colonneRiom(items,width,height) {
  const milieu=items.filter(t=>t.str?.trim() && t.transform[5]<height*0.8 && t.transform[5]>height*0.2);
  if(milieu.filter(t=>t.transform[4]<width*0.17 && COLONNE_RIOM.test(t.str.trim())).length<4) return 0;
  const traverse=x=>milieu.filter(t=>t.transform[4]<x && t.transform[4]+t.width>x).length;
  let mieux=0, score=Infinity, debut=0;
  for(let x=Math.round(width*0.19);x<width*0.3;x++) {
    const n=traverse(x);
    if(n<score) { score=n; debut=x; mieux=x; }
    else if(n===score && x===mieux+1) mieux=x;
  }
  return (debut+mieux)/2;
}
const estCourrierRiom = lu => /Guy\s+Thomas/i.test(lu) &&
  /LETTRE\s+DE\s+LIAISON|COMPTE[- ]RENDU\s+DE\s+CONSULTATION/i.test(lu);

// Consultations du CHU Gabriel Montpied (cardiologie) : colonne à gauche d'un trait vertical, numéros en pied de page
const estCourrierChu = lu => /Montpied/i.test(lu) && /CARDIOLOGIE/i.test(lu) &&
  /(?:COMPTE[- ]RENDU|CR)\s+DE\s+CONSULTATION|vu\s+en\s+consultation/i.test(lu) && !/COMPTE[- ]RENDU\s+D['’]\s*HOSPITALISATION/i.test(lu);

async function pageCourrierChu(canvas,ocr,width,height) {
  const {verticaux}=effacerTraits(canvas), w=canvas.width, h=canvas.height;
  const trait=verticaux.filter(t=>t.pos>w*0.2 && t.pos<w*0.33 && t.a-t.de>h*0.4).map(t=>t.pos);
  if(trait.length) {
    const ctx=canvas.getContext("2d");
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle="white";
    ctx.fillRect(0,0,Math.max(...trait)+3,h);
  }
  const mots=await ocr.words(canvas,width,height);
  uniformiserLignes(mots);
  for(const t of mots) t.ocr=true;
  return mots;
}

// Exposants et unités que l'OCR déforme toujours de la même façon
function unitesOcr(s) {
  return s.replace(/\b1\s?#\S{0,3}(?=\s)/g,"1re").replace(/\b2\s?[eêé]+m?[°e*]+(?=\s)/g,"2e")
    .replace(/mol\/{1,2}[l|I1](?![\p{L}\d])/gu,"mol/l").replace(/(\d\s?)m\/\/(?=m)/g,"$1ml/").replace(/ml\/\//g,"ml/")
    .replace(/(\d\s?)I(?=\/min)/g,"$1l").replace(/(?<!\p{L})(pg|mg|g)\/(d?)[I1|](?![\p{L}\d])/gu,"$1/$2l").replace(/U\/mil\b/g,"U/ml")
    .replace(/((?<!\p{L})c?m)[°?](?=[\s,.;)]|$)/gu,"$1²").replace(/(^|[.!?] )II (?=\p{Ll})/gu,"$1Il ").replace(/\bMonsieu\.? /g,"Monsieur ").replace(/\bII!/g,"III").replace(/\bETT!\s*/g,"ETT : ");
}

function courrierChu(pages) {
  const lu=pages[0]?.items.map(t=>t.str||"").join(" ")||"";
  if(!pages[0]?.chu && !estCourrierChu(lu)) return null;
  const propres=[];
  let commence=false, date="", salut=false, signe=false;
  for(const [i,page] of pages.entries()) {
    const bord=colonneRiom(page.items,595,842), items=[];
    for(const {y,s:brut,parts} of lignesFormulaire(page,x=>x>=bord)) {
      let s=page.items[0]?.ocr ? unitesOcr(brut) : brut;
      if(i>0 && y>785) continue; // nom et IPP répétés en haut de page
      if(/^[|IL1]?\.?\s?P\.?\s?P\.?\s*:?\s*\d+$/i.test(s) || /^\d{1,2}$/.test(s)) continue;
      if(!commence) {
        const d=s.match(/^Clermont-Ferrand,?\s+le\s+(.+)$/i);
        if(d) date=d[1].trim();
        if(!/^(?:(?:Mon\s+|Ma\s+)?Ch(?:er|ère)s?\b|J['’]ai\s+(?:vu|reçu)\b)/i.test(s)) continue;
        commence=true;
      }
      if(/Site\s+Gabriel\s+Montpied|Hospitalisation\s+Hospitalisation|T[ée]l[ée]cardiologie|cardio-ambu-prog/i.test(s)) break;
      s=s.replace(/^[;:|.,'‘’“”]+\s+/,"").replace(/^J\s*ai\b/,"J’ai");
      if(!/[\p{L}\p{N}]/u.test(s)) continue;
      // Après la signature, l'OCR ne lit plus que le paraphe
      if(signe && !/^Document validé/i.test(s)) continue;
      if(/^(?:Bien\s+)?(?:confraternellement|amicalement|cordialement)|^Bien\s+à\s+(?:toi|vous)/i.test(s)) salut=true;
      else if(salut && /^(?:Dr|Docteur|Pr|Professeur)\b/i.test(s)) signe=true;
      items.push({str:s,width:Math.max(...parts.map(p=>p.end))-parts[0].x,height:11,transform:[11,0,0,11,parts[0].x,y]});
    }
    propres.push({items,styles:{}});
  }
  if(!commence) return null;
  const {markdown}=convertPagesToMarkdown(propres,{detectTables:false,detectHeadings:false,cleanHeadersFooters:false});
  if(markdown.length<80) return null;
  const vu=markdown.match(/en\s+consultation\s+le\s+(\d\d\/\d\d\/\d{4})/i)?.[1] || date;
  const corps=markdown.replace(/,?\s*\bnée?(?:\s+le)?\s*,?\s+(?=pour\b)/gi,", ") // date masquée
    .replace(/^(Sur le plan (?:extra)?cardiaque|Au total)\s*[:,.]\s*$/gim,"\n### $1\n");
  return ("# Consultation de cardiologie du CHU"+(vu ? " du "+vu : "")+"\n\n"+corps).replace(/\n{3,}/g,"\n\n").trim();
}

// Prénom et date de naissance, lus dans l'en-tête ou le pied de page (« NOM Prénom - jj/mm/aaaa à VILLE »)
function retirerIdentite(texte,pages) {
  const brut=pages.map(p=>p.items.map(t=>t.str||"").join(" ")).join(" ").replace(/\s+/g," ");
  const m=brut.match(/(\p{Lu}[\p{Lu}'’-]+) (\p{Lu}\p{Ll}[\p{L}'’-]*(?: \p{Lu}\p{Ll}[\p{L}'’-]*)*) ?(?:[-–]|,? ?née? le) ?(\d\d\/\d\d\/\d{4})/u);
  // « Monsieur Prénom NOM, né le … »
  const c=m ? null : brut.match(/\b(?:Monsieur|Madame|Mme|M\.|Mr) (\p{Lu}[\p{L}'’-]*) (\p{Lu}[\p{Lu}'’-]+) ?,? ?née? le (\d{1,2}\/\d\d\/\d{4}|\d{1,2}(?:er)? \p{Ll}+ \d{4})/u);
  if(!m && !c) return texte;
  const [,nom,prenom,naissance]=(m || ["",c[2],c[1],c[3]]).map(v=>v.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  const lettre="[\\p{L}\\p{N}]";
  return texte
    .replace(new RegExp("(?:(?<!"+lettre+")"+nom+"\\s+)?(?:(?<!"+lettre+")"+prenom+"\\s*)?(?:[-–]\\s*|,?\\s*née?\\s+le\\s+)?"+naissance+"(?:[ \\t]+à(?:[ \\t]+\\p{Lu}[\\p{Lu}'’-]+)+)?","gu"),"")
    .replace(new RegExp("(?<!"+lettre+")("+nom+")\\s+"+prenom+"(?!"+lettre+")","gu"),"$1")
    .replace(new RegExp("(?<!"+lettre+")"+prenom+"\\s+("+nom+")(?!"+lettre+")","gu"),"$1")
    .replace(/\n{3,}/g,"\n\n").trim();
}

async function pageCourrierRiom(canvas,ocr,width,height,items) {
  const bord=colonneRiom(items,width,height);
  if(bord) {
    const ctx=canvas.getContext("2d");
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle="white";
    ctx.fillRect(0,0,Math.round(bord*canvas.width/width),canvas.height);
  }
  const cases=casesACocher(canvas,width,height);
  effacerTraits(canvas);
  const mots=await ocr.words(canvas,width,height);
  uniformiserLignes(mots);
  for(const c of cases) {
    const voisin=mots.filter(t=>Math.abs(t.transform[5]-c.y)<7).sort((a,b)=>Math.abs(a.transform[4]-c.x)-Math.abs(b.transform[4]-c.x))[0];
    mots.push({str:c.str,ligne:"case",width:c.width,height:11,transform:[11,0,0,11,c.x,voisin?.transform[5]??c.y]});
  }
  return mots;
}

function courrierRiom(pages) {
  const lu=pages[0]?.items.map(t=>t.str||"").join(" ")||"";
  if(!estCourrierRiom(lu)) return null;
  const propres=[];
  let titre="", date="", fini=false;
  for(const page of pages) {
    if(fini) break;
    const bord=colonneRiom(page.items,595,842);
    const items=[];
    let decalage=0;
    for(const {y,s:brut,parts} of lignesFormulaire(page,x=>x>=bord)) {
      let s=brut;
      if(!titre) {
        if(/^(?:LETTRE\s+DE\s+LIAISON|COMPTE[- ]RENDU\s+DE\s+CONSULTATION)/i.test(s)) titre=s;
        continue;
      }
      if(!date) {
        const m=s.match(/^(?:Du|Le)\s+(\d\d\/\d\d\/\d{4})$/i);
        if(m) { date=m[1]; continue; }
      }
      if(/^(?:Service\s+Digestif|Décret\s+N)/i.test(s) && !date) continue;
      if(/^En cas d['’]urgence ou de probl[èe]mes/i.test(s)) { fini=true; break; }
      if(/traite les données personnelles recueillies/i.test(s)) break;
      if(/^N°\s*IPP\b|INS-NIR|^\d{1,2}$/i.test(s)) continue;
      // Seule la réponse cochée est gardée
      if(/[☒☐]/.test(s)) {
        if(!s.includes("☒") && /^☐/.test(s)) continue;
        s=s.replace(/☐[^☒☐]*/g,"").replace(/☒\s*/g,"").replace(/,\s*préciser\s*:\s*$/i,"").replace(/\s+/g," ").trim();
        if(!s) continue;
      }
      s=s.replace(/:\s*…\s*(?=Oui|Non)/,": ").replace(/^o\s+(?=\p{Lu})/u,"- ").replace(/^Jai\b/,"J’ai");
      if(/^QSP\b/.test(s)) decalage+=12; // la durée vaut pour toute la liste, pas pour sa dernière ligne
      const x=parts[0].x, fin=Math.max(...parts.map(p=>p.end));
      items.push({str:s,width:fin-x,height:11,transform:[11,0,0,11,x,y-decalage]});
    }
    propres.push({items,styles:{}});
  }
  if(!titre) return null;
  const {markdown}=convertPagesToMarkdown(propres,{detectTables:false,detectHeadings:false,cleanHeadersFooters:false});
  if(markdown.length<80) return null;
  const service=/SERVICE\s+DE\s+CARDIOLOGIE/i.test(lu) ? " de cardiologie" : /Chirurgi/i.test(lu) ? " de chirurgie" : "";
  const type=(/LIAISON/i.test(titre) ? "Lettre de liaison" : "Consultation")+service;
  const corps=markdown
    .replace(/^(Mode d['’]entrée(?:\s*\/\s*de sortie)?|Motif d['’]hospitalisation|Intervention|Synthèse médicale du séjour|Traitement de sortie|Suites à donner|Planification de soins|Volet médico-social|Liste des éléments remis au patient)\s*:[ \t]*/gim,"\n### $1\n\n");
  return ("# "+type+(date ? " du "+date : "")+"\n\n"+corps).replace(/\n{3,}/g,"\n\n").trim();
}

async function pageUrgences(canvas,ocr,width,height) {
  const traits=effacerTraits(canvas);
  let items=await ocr.words(canvas,width,height);
  const constantes=await casesConstantes(canvas,traits,items,ocr,width,height);
  uniformiserLignes(items);
  // Le logo et le titre en deux colonnes gênent la reconnaissance de l'en-tête
  const entree=items.find((t,i)=>/^Date$/i.test(t.str) && /^d['’]entr[ée]e/i.test(items[i+1]?.str||""));
  if(entree) {
    const y=entree.transform[5];
    items=items.filter(t=>t.transform[5]<=y+5);
    items.unshift({str:"Service d’Accueil des Urgences",ligne:"titre",width:150,height:11,transform:[11,0,0,11,entree.transform[4],y+40]});
  }
  if(constantes) items=items.filter(t=>t.transform[5]>constantes.haut-2 || t.transform[5]<constantes.bas-2).concat(constantes.items);
  return items;
}

async function readPdfPages(pdfDoc) {
  const pages = [], ocr = new LocalOcr();
  let notice, urgences = false, courrier = false, chu = false;
  try {
    for(let i=1;i<=pdfDoc.numPages;i++) {
      const page = await pdfDoc.getPage(i);
      const text = await page.getTextContent();
      const chars = text.items.map(t=>t.str||"").join("").match(/[\p{L}\p{N}]/gu);
      if((chars?.length||0)>=10) {
        pages.push(text);
        continue;
      }
      if(!notice) notice = new Notice("Reconnaissance de texte en cours…",0);
      const {width,height} = page.getViewport({scale:1});
      const viewport = page.getViewport({scale:Math.min(3,Math.sqrt(14000000/(width*height)),8000/Math.max(width,height))});
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({canvasContext:canvas.getContext("2d",{alpha:false}),viewport,background:"white"}).promise;
      let items = urgences ? [] : await ocr.words(canvas,width,height);
      // La colonne des praticiens se mélange au compte rendu, on relit la page sans elle
      const lu = items.map(t=>t.str).join(" ");
      if(/constantes\s+relev[ée]es\s+aux\s+urgences/i.test(lu) || (i===1 && /Accueil\s+des\b/i.test(lu) && /\bUrgences\b/i.test(lu) && /Motif/i.test(lu))) urgences = true;
      if(urgences) items = await pageUrgences(canvas,ocr,width,height);
      if(i===1 && estCourrierRiom(lu)) courrier = true;
      if(courrier) items = await pageCourrierRiom(canvas,ocr,width,height,items);
      if(i===1 && !courrier && !urgences && estCourrierChu(lu)) chu = true;
      if(chu) items = await pageCourrierChu(canvas,ocr,width,height);
      const colonne = re=>items.filter(t=>t.transform[4]<width*0.3 && re.test(t.str)).length>=3;
      const modele = urgences || courrier || chu ? null :
        /JEAN\s+PERRIN/i.test(lu) && colonne(/^(?:DEPARTEMENT|IMAGERIE|MEDECINE|NUCLEAIRE|RADIOLOGIE|SENOLOGIE|Responsable|Cadre)$/i) ? ["jeanPerrin",0.32] :
        /Gabriel\s+Montpied/i.test(lu) && /RADIOLOGIE/i.test(lu) && colonne(/^(?:Responsable|Radiologues,?|Chefs?|Médecins|Anesthésistes-Réanimateurs,?|Cadres?)$/i) ? ["montpied",0.24] : null;
      if(modele) {
        const ctx = canvas.getContext("2d");
        ctx.setTransform(1,0,0,1,0,0);
        ctx.fillStyle = "white";
        ctx.fillRect(0,0,canvas.width*modele[1],canvas.height);
        items = await ocr.words(canvas,width,height);
        for(const t of items) t[modele[0]] = true;
      }
      canvas.width = 0;
      pages.push(items.length ? {items,styles:{},chu} : text);
    }
    return pages;
  } finally { ocr.stop(); notice?.hide(); }
}

class MaskEditor extends Modal {
  async onOpen() {
    this.modalEl.classList.add("oh-mask");
    const root = this.contentEl;
    this.bar = root.createDiv();
    this.status = root.createDiv();
    this.frame = root.createDiv({cls:"oh-sheet"});
    try {
      this.path = this.file.path;
      this.original = new Uint8Array(await this.app.vault.readBinary(this.file));
      this.lib = await loadPdfJs();
      if (this.closed) return;
      this.task = this.lib.getDocument({data:this.original.slice(), isEvalSupported:false, stopAtErrors:true});
      this.pdf = await this.task.promise;
      this.states = Array.from({length:this.pdf.numPages},()=>({boxes:[]}));
      await this.preview();
    } catch (e) { this.error(e); }
  }
  onClose() {
    this.closed = true;
    this.observer?.disconnect();
    // Un enregistrement lancé va au bout même si la fenêtre est fermée
    if (!this.saving) this.task?.destroy();
    this.contentEl.empty();
  }
  error(e) {
    if (!this.closed) this.status.textContent = "Erreur PDF — "+e.message;
  }
  async render(i, apercu = false) {
    const page = await this.pdf.getPage(i+1);
    const state = this.states[i], rotation = page.rotate;
    const {width,height} = page.getViewport({scale:1,rotation});
    const scale = Math.min(3, Math.sqrt((apercu ? 4000000 : 14000000)/(width*height)), 8000/Math.max(width,height));
    const viewport = page.getViewport({scale,rotation});
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d",{alpha:false});
    await page.render({canvasContext:ctx,viewport,background:"white"}).promise;
    ctx.fillStyle = "#000";
    // Dans l'aperçu, les rectangles sont posés par-dessus la page pour pouvoir être annulés
    for (const [x,y,r,b] of apercu ? [] : state.boxes) {
      const l = Math.floor(x*canvas.width), t = Math.floor(y*canvas.height);
      ctx.fillRect(l,t,Math.ceil(r*canvas.width)-l,Math.ceil(b*canvas.height)-t);
    }
    return {canvas,width,height};
  }
  // Toutes les pages à la suite, dessinées seulement à l'approche de l'écran
  async preview() {
    this.status.textContent = "Chargement…";
    const total = this.states.length, sheets = [], traces = [];
    const button = (text,fn) => {
      const b = this.bar.createEl("button",{text});
      b.onclick = fn;
      return b;
    };
    const undo = button("Annuler le dernier rectangle",()=>{
      const {i,mask} = traces.pop();
      this.states[i].boxes.pop();
      mask.remove();
      update();
    });
    const save = button("Enregistrer",()=>this.save());
    save.classList.add("mod-cta");
    const update = () => { undo.disabled = save.disabled = !traces.length; };
    update();
    for (let i=0; i<total; i++) {
      const page = await this.pdf.getPage(i+1);
      if (this.closed) return;
      const {width,height} = page.getViewport({scale:1,rotation:page.rotate});
      const sheet = this.frame.createDiv();
      sheet.style.width = "100%";
      const canvas = sheet.createEl("canvas");
      canvas.width = canvas.height = 0;
      canvas.style.aspectRatio = width+" / "+height;
      this.tracer(sheet,canvas,i,mask=>{ traces.push({i,mask}); update(); });
      sheets.push({sheet,canvas,visible:false,encours:false,dessine:false});
    }
    const dessiner = async (p,i) => {
      if (p.encours || p.dessine) return;
      p.encours = true;
      try {
        const {canvas} = await this.render(i,true);
        if (this.closed || !p.visible) return;
        p.canvas.width = canvas.width;
        p.canvas.height = canvas.height;
        p.canvas.getContext("2d").drawImage(canvas,0,0);
        p.dessine = true;
      } catch(e) { this.error(e); }
      finally { p.encours = false; }
    };
    this.observer = new IntersectionObserver(entries=>{
      for (const e of entries) {
        const i = sheets.findIndex(p=>p.sheet===e.target), p = sheets[i];
        p.visible = e.isIntersecting;
        if (p.visible) dessiner(p,i);
        else if (p.dessine) { p.canvas.width = p.canvas.height = 0; p.dessine = false; }
      }
    },{root:this.frame,rootMargin:"100% 0px"});
    const depart = sheets[this.index]?.sheet;
    if (depart) this.frame.scrollTop += depart.getBoundingClientRect().top-this.frame.getBoundingClientRect().top;
    for (const p of sheets) this.observer.observe(p.sheet);
    this.status.textContent = this.file.name+" · "+total+(total>1 ? " pages à faire défiler" : " page")+" — Tracez vos rectangles. Le masquage devient définitif à l’enregistrement.";
  }
  tracer(sheet,canvas,i,ajoute) {
    const outline = sheet.createDiv();
    const poser = (el,[x,y,r,b]) => { el.style.cssText = `left:${100*x}%;top:${100*y}%;width:${100*(r-x)}%;height:${100*(b-y)}%`; };
    let start;
    const point = e => {
      const rect = canvas.getBoundingClientRect();
      return [(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height].map(v=>Math.max(0,Math.min(1,v)));
    };
    const box = e => {
      const [x,y] = point(e), [a,b] = start;
      return [Math.min(a,x),Math.min(b,y),Math.max(a,x),Math.max(b,y)];
    };
    canvas.onpointerdown = e => {
      if (this.saving || !e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      start = point(e);
    };
    canvas.onpointermove = e => { if (start && e.isPrimary) poser(outline,box(e)); };
    canvas.onlostpointercapture = () => { start = null; outline.style.cssText = ""; };
    canvas.onpointerup = e => {
      if (!start || !e.isPrimary || this.saving) return;
      const coords = box(e), [x,y,r,b] = coords;
      if (!(r>x && b>y)) return;
      this.states[i].boxes.push(coords);
      const mask = sheet.createDiv();
      poser(mask,coords);
      ajoute(mask);
    };
  }
  async save() {
    if (!this.states.some(s=>s.boxes.length) || this.saving) return;
    this.saving = true;
    this.occupes?.add(this.path);
    this.barre = this.creerBarre?.();
    const avancement = this.barre; // en bas, les bulles cachent les boutons
    avancement?.setText("Masquage en arrière-plan…");
    this.close(); // la suite se fait en arrière-plan
    try {
      // Pas d'OCR ici : trop long, la FHR relit elle-même les pages sans texte
      const data = await flattenedPdf(this.states.length,i=>{
        avancement?.setText("Masquage en arrière-plan · "+this.file.name+" · page "+(i+1)+" / "+this.states.length);
        return this.render(i);
      });
      const check = this.lib.getDocument({data:new Uint8Array(data.slice(0)),stopAtErrors:true});
      try {
        const doc = await check.promise;
        if (doc.numPages !== this.states.length) throw Error("Pages manquantes");
        for(let i=1;i<=doc.numPages;i++) await (await doc.getPage(i)).getOperatorList();
      } finally { await check.destroy(); }
      const vault = this.app.vault;
      const same = (a,b)=>a.byteLength===b.byteLength && a.every((v,i)=>v===b[i]);
      const current = new Uint8Array(await vault.readBinary(this.file));
      if(this.file.path!==this.path || !same(current,this.original)) throw Error("Fichier modifié entre-temps. Rouvrez-le.");
      await vault.modifyBinary(this.file,data);
      if(!same(new Uint8Array(await vault.readBinary(this.file)),new Uint8Array(data))) throw Error("Écriture à vérifier sur disque");
    } catch(e) {
      new Notice("PDF non masqué, fichier inchangé · "+this.file.name+" : "+e.message,0);
    } finally {
      this.saving = false;
      this.occupes?.delete(this.path);
      avancement?.remove();
      this.barre = null;
      this.task?.destroy();
      this.fini?.();
    }
  }
}

// Nettoyage propre aux FHR, après mise en forme des rubriques.
// Formulaire des urgences : les valeurs sont coupées verticalement dans les cellules.
function constantesUrgences(pages) {
  const canonNoms = {
    "date/heure": "Date et heure",
    "date/h": "Date et heure",
    "fc": "FC",
    "t°": "T°",
    "fr": "FR",
    "saturation": "Sat",
    "débito²": "Débit O²",
    "debito²": "Débit O²",
    "avecousanso²": "O₂",
    "pa": "PA",
    "pam": "PAM",
    "glycémie": "Glycémie",
    "glycemie": "Glycémie",
    "douleurevs": "EVS",
    "douleuren": "EN",
    "glasgow": "Glasgow",
    "posevvp": "VVP",
    "tailledéclarée": "Taille",
    "tailledeclaree": "Taille",
    "cétonémie": "Cétonémie",
    "cetonemie": "Cétonémie",
    "statutcovid": "Statut COVID",
    "nihss": "NIHSS",
  };
  for (const page of pages) {
    const cells = page.items.filter(t=>t.str?.trim()).map(t=>({x:t.transform[4],y:t.transform[5],s:t.str.trim()}));
    const header = cells.find(t=>/^Date\b/i.test(t.s) && cells.some(u=>Math.abs(u.y-t.y)<3 && /Satur/i.test(u.s)));
    if (!header) continue;
    const compact = s=>s.normalize("NFC").replace(/\s/g,"").toLowerCase();
    const top = cells.filter(t=>Math.abs(t.y-header.y)<3).sort((a,b)=>a.x-b.x);
    const cols = [];
    for (const t of top) {
      if (!cols.length || t.x - cols.at(-1) >= 10) cols.push(t.x);
    }
    if (cols.length < 6) continue;
    const end = cells.filter(t=>t.y<header.y && /^(?:Poids\b|Observations\s*:|\[Par\s)/i.test(t.s)).sort((a,b)=>b.y-a.y)[0];
    if (!end) continue;
    const rows = cells.filter(t=>t.y<header.y && t.y>end.y && Math.abs(t.x-header.x)<5 && /^\d\d\//.test(compact(t.s))).sort((a,b)=>b.y-a.y);
    if (!rows.length) continue;
    const rawHeaders = cols.map(()=>"");
    for (const c of cells.filter(t=>t.y<=header.y+3 && t.y>rows[0].y+3).sort((a,b)=>Math.abs(a.y-b.y)<3?a.x-b.x:b.y-a.y)) {
      const k = cols.findLastIndex(x=>c.x>=x-5);
      if (k>=0 && c.x<=cols.at(-1)+40) rawHeaders[k]+=c.s.replace(/\s+/g,"");
    }
    const noms = rawHeaders.map((h,i)=>{
      const cle = compact(h);
      if (Object.hasOwn(canonNoms, cle)) return canonNoms[cle];
      return h ? h[0].toUpperCase()+h.slice(1) : (i===0 ? "Date et heure" : "");
    });
    const idxSat = noms.indexOf("Sat");
    const idxO2 = noms.indexOf("O₂");
    const idxPa = noms.indexOf("PA");
    const output = [];
    for (const [i,row] of rows.entries()) {
      const values = cols.map(()=>"");
      const bottom = rows[i+1]?.y ?? end.y;
      for(const c of cells.filter(t=>t.y<=row.y+3 && t.y>bottom+3).sort((a,b)=>Math.abs(a.y-b.y)<3?a.x-b.x:b.y-a.y)){
        const k = cols.findLastIndex(x=>c.x>=x-5);
        if(k<0 || c.x>cols.at(-1)+40) return null;
        values[k]+=c.s.replace(/\s+/g,"");
      }
      const date=values[0].match(/^(\d\d\/\d\d\/(?:\d{4}|\d{2}))(\d\dh\d\d)$/);
      if(!date) return null;
      if(idxO2>=0) values[idxO2]=values[idxO2].replace(/^enairambiant$/i,"en air ambiant");
      if(idxPa>=0) values[idxPa]=values[idxPa].replace(/([GD])(?=\d)/g," $1 ").trim().replace(/\s+/g," ");
      if(idxSat>=0 && idxO2>=0 && values[idxSat] && values[idxO2]==="en air ambiant") {
        values[idxSat]+=" "+values[idxO2];
        values[idxO2]="";
      }
      values[0]=date[1]+" "+date[2];
      output.push(values);
    }
    const used=noms.map((_,k)=>k).filter(k=>output.some(r=>r[k]));
    const line=r=>"| "+used.map(k=>r[k].replaceAll("|","\\|")).join(" | ")+" |";
    return [line(noms),line(noms.map(()=>"---")),...output.map(line)].join("\n");
  }
  return null;
}

function nettoyerUrgences(text,pages) {
  const motif = text.search(/^(?:#+\s*)?(?:\*{1,3})?Motif\s*:/im);
  const header = text.slice(0,motif);
  // L'identité du patient, à gauche, peut s'intercaler entre les lignes du titre « Service / d'Accueil des / Urgences »
  if(motif<0 || !(/compte[- ]rendu urgences/i.test(header) || (/d['’]Accueil\b/i.test(header) && /\bUrgences\b/i.test(header)))
      || !/Date d['’]entrée\s*:/i.test(header)) return text;
  const entree = header.match(/Date d['’]entrée\s*:?\*{0,3}\s*(\d{1,2}\/\d{1,2}\/\d{2,4}(?: à \d{1,2}h\d{2})?)/i);
  const adresse = header.match(/^(?:\*{1,3})?Adressé par\s*:?\*{0,3}\s*([^\n]*?)(?:\s*(?:\*{1,3})?courrier médical\s*:.*)?$/im);
  const mt = header.match(/^(?:\*{1,3})?Médecin traitant\s*:?\*{0,3}\s*([^\n]+)$/im);
  if(/^(?:#+\s*)?(?:\*{1,3})?(?:Observation|Antécédents|Traitement|Allergies|Histoire|Examen clinique|Surveillances)\b/im.test(header)) return text;
  const debut = [
    entree?.[1] && "Date d’entrée : "+entree[1],
    adresse?.[1]?.trim() && "Adressé par : "+adresse[1].trim(),
    mt?.[1]?.trim() && "Médecin traitant : "+mt[1].trim(),
  ].filter(Boolean);
  let body = text.slice(motif)
    .replace(/\s+(?=(?:\*{1,3})?Antécédents\/Allergies déclarés à l['’]accueil)/i,"\n\n")
    .replace(/^### Antécédents\n+\/Allergies déclarés à l['’]accueil par le patient\s*:\s*Aucun\/ Aucune[ \t]*$/gim,"")
    .replace(/^### Antécédents\n+validés par le médecin\s*:\s*(?=Surveillances et constantes)/gim,"")
    .replace(/^(?:#+\s*)?(?:Observations?(?: médicales| paramédicales| de sortie)?|Administrations\/Réalisation d['’]actes ou d['’]imageries)\s*:[ \t]*$/gim,"")
    .replace(/^### Antécédents\n+\/Allergies déclarés à l['’]accueil par le patient\s*:[ \t]*/gim,"### Antécédents et allergies déclarés à l’accueil\n\n")
    .replace(/^### Antécédents\n+validés par le médecin\s*:\s*(?:### Antécédents\n+PERSONNELS\s*:[ \t]*)?/gim,"### Antécédents validés par le médecin\n\n")
    .replace(/^(?:\*{1,3})?Observation d['’]entrée\s*:(?:\*{1,3})?[ \t]*(?=\S)/gim,"### Observation d’entrée\n\n")
    .replace(/ *\(faire bon papier\)/gi,"")
    .replace(/^(?:#+\s*)?[A-Z]\d\d(?:\.[\dA-Z.+-]+)? +[-–] +[^\n]+$/gm,"")
    .replace(/^Ordonnance de sortie\s*:\s*(?=Orientation\s*:|$)/gim,"")
    .replace(/^Orientation\s*: *Hospitalisation sur site \(hospitalisé[e]? en [^\n]*sous responsabilité [^\n]*\)[ \t]*$/gim,"")
    .replace(/^\d\d\/\d\d\/\d{4} à \d\dh\d\d par (?:Interne|Docteur) [^\n]+$/gm,"")
    .replace(/^Médecin sénior\s*: *Docteur [^\n]+$/gim,"");
  const mesures = constantesUrgences(pages);
  if(mesures) body=body.replace(/^(?:#+\s*)?(?:\*{1,3})?Surveillances et constantes relevées aux urgences\s*:?\*{0,3}\s*\n*(?:(?:#+\s*)?(?:\|[ \t]*)?Date\s*\/\s*H?)[^\n]*\n[\s\S]*?(?=^(?:\*\*)?Poids(?:\*\*)?\s*:|^(?:#+\s*)?Observations\s*:|\[Par\s)/im,
    "Surveillances et constantes :\n\n"+mesures+"\n\n");
  return (debut.join("\n")+"\n\n"+body).replace(/\n{3,}/g,"\n\n").trim();
}

// Les observations datées de cette fiche sont du texte libre.
// Conserver les lignes géométriques avant toute détection générique de titres et tableaux.
function lignesFormulaire(page, accepte=()=>true) {
  const rows=[];
  for(const item of page.items) {
    if(!item.str?.trim()) continue;
    const [, , , , x,y]=item.transform;
    if(!accepte(x,y,item.str)) continue;
    let row=rows.find(r=>Math.abs(r.y-y)<2.5);
    if(!row) rows.push(row={y,parts:[]});
    const size = Math.hypot(item.transform[2] || 0, item.transform[3] || 0) || item.height || 11;
    row.parts.push({x,end:x+item.width,s:item.str,size,fontName:item.fontName||""});
  }
  return rows.sort((a,b)=>b.y-a.y).map(r=>{
    r.parts.sort((a,b)=>a.x-b.x);
    let s="",end=0;
    for(const p of r.parts) {
      if(s && !/\s$/.test(s) && p.x-end>1 && !/^[,.)]/.test(p.s)) s+=" ";
      s+=p.s;
      end=p.end;
    }
    return {...r,s:s.trim().replace(/\s+/g," ")};
  });
}

function joindreParties(parts) {
  const sorted=[...parts].sort((a,b)=>a.x-b.x);
  let s="",end=0;
  for(const p of sorted) {
    if(s && !/\s$/.test(s) && p.x-end>1 && !/^[,.)]/.test(p.s)) s+=" ";
    s+=p.s;
    end=p.end;
  }
  return s.trim().replace(/\s+/g," ");
}

function baisserCasseSiMajuscules(texte) {
  const maj=(texte.match(/\p{Lu}/gu)||[]).length;
  const min=(texte.match(/\p{Ll}/gu)||[]).length;
  if(maj<10 || maj/(maj+min)<0.75) return texte;
  let out=texte.toLowerCase();
  out=out
    .replace(/(\d\s*)(?:mmol|µmol|μmol|mg|g)\/l\b/gi,(m,p)=>p+m.slice(p.length).replace(/\/l$/i,"/L"))
    .replace(/(\d\s*)g\/dl\b/gi,"$1g/dL")
    .replace(/(\d\s*)(?:ml|dl)\b/gi,(m,p)=>p+(m.slice(p.length).toLowerCase()==="ml"?"mL":"dL"))
    .replace(/(\d\s*)mmhg\b/gi,"$1mmHg")
    .replace(/(\d\s*)ui\b/gi,"$1UI");
  out=out.replace(
    /\b(ecg|ett|tdm|irm|hta|bav|avc|ait|crp|inr|tca|tp|nfs|hb|gb|pnn|plq|omi|tj|rhj|sad|vmi|eer|lata|hdj|bmr|rac|tvp|bpco|saos|mir|csg|uhcd|sau|smur|gcs|eva|evs|iv|po|sc|aa)\b/g,
    m=>m.toUpperCase()
  );
  out=out.replace(
    /\b(cuisse|jambe|bras|main|pied|genou|hanche|épaule|epaule|coude|poignet|cheville|poumon|base|lobe|flanc|côté|cote|oeil|œil|oreille|hémiface|hemiface)\s+([gd])\b/g,
    (_,organe,cote)=>`${organe} ${cote.toUpperCase()}`
  );
  out=out.replace(/(^|[.!?]\s+|\n(?:\s*[-•*]\s+|(?=\p{Ll}[^\n]*:)))(\p{Ll})/gu,(_,sep,ch)=>sep+ch.toUpperCase());
  return out;
}

function consultationLocale(pages) {
  const lignes=pages.flatMap(p=>lignesFormulaire(p).map(r=>r.s));
  if(!/^Fiche de consultation$/i.test(lignes[0]) ||
      !lignes.some(s=>/^Date\s+\d+\/\d+\/\d+/.test(s)) ||
      !lignes.some(s=>/^Contexte pathologique$/i.test(s))) return null;
  const sections=[{titre:"Consultation",contenu:[]}];
  for(let s of lignes) {
    if(/^(?:Fiche de consultation(?:\s*[-–].*)?|Service\s*:.*|Patient\s*:.*|Aucun diagnostic renseigné\.?|\d+\s*\/\s*\d+|Observations\s*:?)$/i.test(s)) continue;
    const m=s.match(/^(Motif|Antécédents|Diagnostics|Contexte pathologique|Examens cliniques et complémentaires|Conclusions?|À revoir dans)(?:\s*:?\s+(.*)|\s*:?)$/i);
    if(m) {
      sections.push({titre:m[1],contenu:[]});
      s=m[2]||"";
    }
    if(/^Poids\b/.test(s)) s=s.replace(/^Poids\s*kg\b/i,"").replace(/\bTaille\s*cm\b/i,"").replace(/IMC\s*(?:0(?:[.,]0+)?)?\s*kg\/m[²2]/i,"").trim();
    s=s.replace(/^Date (\d+\/\d+\/\d+)\s*Consultation$/,"Date : $1").replace(/^Médecin (?!:)/,"Médecin : ");
    if(s) sections.at(-1).contenu.push(s);
  }
  return sections.filter(s=>s.contenu.length).map(s=>"### "+s.titre+"\n\n"+s.contenu.join("\n")).join("\n\n");
}

function formaterLigneTraitementChu(ligne) {
  let out = ligne
    .replace(/\(\s*Aux\s+repas(?:\s*\((\d{1,2}h(?:\s*-\s*\d{1,2}h)*)\))?\s*\)/gi, (_, h) => {
      const n = h ? h.split("-").length : 0;
      return n > 0 ? `(${n}/j)` : "";
    })
    .replace(/\s*\(\s*\d{1,2}h(?:\s*-\s*\d{1,2}h)*\s*\)/gi, "");
  out = out.replace(/,\s*Voie\s+d['’]adm\.?\s*:\s*([^,(]+?)(?=\s*(?:\(|,|$))/gi, (_, voie) => {
    const v = voie.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const map = {
      "per os": "PO",
      "sous-cutane": "SC",
      "sous cutane": "SC",
      "intraveineux": "IV",
      "intramusculaire": "IM",
      "cutane": "cutané",
      "vaginal": "vaginal",
      "inhale": "inhalé",
      "ophtalmique": "ophtalmique",
      "rectal": "rectal",
      "sublingual": "sublingual",
    };
    return ", " + (map[v] || voie.trim().toLowerCase());
  });
  return out
    .replace(/\s+\bpo,\s*PO\b/gi, ", PO")
    .replace(/\s+\)/g, ")")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+,/g, ",")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function courrierMontpied(pages,md) {
  const cle=s=>s.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g,"");
  const debut=cle(pages[0].items.map(t=>t.str||"").join("")+"\n"+md);
  if(!debut.includes("compterendudhospitalisation") ||
     !(debut.includes("gabrielmontpied") || (debut.includes("clermontferrand") && debut.includes("finess"))) ||
     !debut.includes("motifdhospitalisation")) return null;
  const out=["# Compte rendu d’hospitalisation",""];
  const titres={motifdhospitalisation:"Motif d’hospitalisation",antecedents:"Antécédents",
    histoiredelamaladie:"Histoire de la maladie",aladmissiondansleservice:"À l’admission dans le service",
    evolutiondansleservice:"Évolution dans le service",conclusion:"Conclusion",traitementdesortie:"Traitement de sortie"};
  let commence=false, constantes=false, attenteMt=false, inTraitement=false;
  let conclusionLignes=null, prevConcY=null, prevTraitementX=null;
  const traitLines=[];
  const flushConclusion=()=>{
    if(!conclusionLignes) return;
    const texte=baisserCasseSiMajuscules(conclusionLignes.join("\n"));
    if(texte) out.push(texte);
    conclusionLignes=null;
    prevConcY=null;
  };
  const flushTraitement=()=>{
    if(!traitLines.length) return;
    for(const l of traitLines) out.push(formaterLigneTraitementChu(l));
    traitLines.length=0;
    inTraitement=false;
    prevTraitementX=null;
  };
  const pushConclusion=(s,y)=>{
    const estNouveauBloc=/^(?:[-•*]\s|DIAGNOSTIC\s+PRINCIPAL\b|VMI\b)/i.test(s);
    const saut=(prevConcY!==null && prevConcY-y>16);
    if(!conclusionLignes.length || estNouveauBloc || saut || /:\s*$/.test(conclusionLignes.at(-1))) {
      conclusionLignes.push(s);
    } else {
      const prev=conclusionLignes.at(-1);
      const sep=canJoinTokenTight(prev,s) ? "" : " ";
      conclusionLignes[conclusionLignes.length-1]=prev+sep+s;
    }
    prevConcY=y;
  };
  for(const [i,page] of pages.entries()) {
    let tableau=false, tableCols=null;
    const tableLeft=[], tableRight=[];
    const pied=page.items.find(t=>/^(?:Référence patient CH|Secrétariat$)/i.test(t.str.trim()) && t.transform[5]<80);
    const lignes=lignesFormulaire(page,(x,y)=>y<750 && (i>0 ? y>Math.max(33,pied?.transform[5]||0) : y>81 && x>165));
    const flushTableau=()=>{
      const rows=[...tableLeft,...tableRight].filter(r=>!r.skip);
      if(rows.length) {
        out.push("","| Critère | Valeur |","| --- | --- |");
        for(const r of rows) out.push("| "+r.label.replace(/\|/g,"\\|")+" | "+r.val.replace(/\|/g,"\\|")+" |");
      }
      tableau=false;
      tableLeft.length=0;
      tableRight.length=0;
    };
    for(const {y,s,parts} of lignes) {
      const key=cle(s.split(":")[0].replace(/^\s*\d+\s*[°º.)-]\s*/,""));
      if(/^(?:finess|nfiness|referencepatientchu|secretariat|sallesdesoins|cadredesante|chuclermontferrand|63003clermontferrand|58ruemontalembert|t[eé]l\d{6})/.test(cle(s))) continue;
      if(!commence) {
        if(key==="motifdhospitalisation") { attenteMt=false; commence=true; }
        else {
          if(/^M[ÉE]DECIN\s+TRAITANT\s*:/i.test(s)) {
            const apres=s.slice(s.indexOf(":")+1).trim();
            if(apres) { out.push("Médecin traitant : "+apres); attenteMt=false; }
            else attenteMt=true;
          } else if(attenteMt) {
            if(/^(?:M[ÉE]DECINS?\s+correspondants|Destinataires|Date\s+d['’]|En\s+provenance|[ÀA]\s+destination|Service\s*:|Cher\s+Confr[èe]re)/i.test(s)) {
              attenteMt=false;
            } else {
              out.push("Médecin traitant : "+s);
              attenteMt=false;
            }
          } else if(/^(?:Date d['’](?:entrée|sortie)\s*:\s*\d|En provenance de\s+\S|[ÀA] destination de\s+\S)/i.test(s)) {
            out.push(s);
          }
          continue;
        }
      }
      if(/^(courrierrelupar|compterendudhospitalisationsigne)/.test(cle(s))) { flushConclusion(); flushTraitement(); flushTableau(); break; }
      if(/^poidsdesortie/.test(cle(s)) && cle(s).includes("bmr")) {
        flushConclusion();
        flushTraitement();
        tableau=true;
        const leftX=parts.find(p=>p.x<260)?.x??60;
        const rightX=parts.find(p=>p.x>=300 && /bmr/i.test(p.s))?.x??323;
        tableCols=[[0,262,318,tableLeft,leftX],[318,485,600,tableRight,rightX]];
      }
      if(tableau) {
        for(const [a,b,c,liste,baseX] of tableCols) {
          const lp=parts.filter(p=>p.x>=a && p.x<b);
          const vp=parts.filter(p=>p.x>=b && p.x<c);
          const label=joindreParties(lp);
          let val=joindreParties(vp);
          const estNon=/^non$/i.test(val);
          const vide=!val || /^(?:kg|µmol\/l|μmol\/l)$/i.test(val);
          if(!vide && label) {
            val=val.replace(/^oui$/i,"Oui");
            liste.push({label,val,y,skip:estNon});
          } else if(vide && label && liste.length) {
            const prev=liste[liste.length-1];
            const indent=lp[0]?.x??baseX;
            if(prev.y-y>0 && prev.y-y<=14 && indent<=baseX+15 && !/^(?:Délirium|Présence|Transfusions)/i.test(prev.label)) {
              prev.label+=" "+label;
              prev.y=y;
            }
          }
        }
        continue;
      }
      if(key==="examencliniquealentreedansleservice" && !s.split(":")[1]?.trim()) { constantes=true; continue; }
      if(constantes && /^(?:taillem|poidskg|imc)/.test(cle(s))) {
        if(!/\d/.test(s.replace(/#\s*DIV\s*\/\s*0\s*!|SpO\s*[2₂]/gi,""))) continue;
      } else constantes=false;
      if(/^(?:INFECTION NOSOCOMIALE|EVENEMENT INDESIRABLE).*OUI\/NON$/i.test(s)) continue;
      if(/^(DIAGNOSTIC PRINCIPAL|VMI\b)/i.test(s)){
        const positif=s.split(";").map(t=>t.trim()).filter(t=>t && !/:\s*NON$/i.test(t));
        if(positif.length) {
          if(conclusionLignes) pushConclusion(positif.join(", "),y);
          else out.push(positif.join(", "));
        }
        continue;
      }
      if(Object.hasOwn(titres,key)) {
        flushConclusion();
        flushTraitement();
        out.push("","### "+titres[key],"");
        const suite=s.includes(":") ? s.split(":").slice(1).join(":").trim() : "";
        if(key==="conclusion") {
          conclusionLignes=[];
          if(suite) pushConclusion(suite,y);
        } else if(key==="traitementdesortie") {
          inTraitement=true;
          if(suite) traitLines.push(suite);
        } else if(suite) out.push(suite);
      } else if(conclusionLignes) {
        pushConclusion(s,y);
      } else if(inTraitement) {
        const x0=parts[0]?.x??0;
        if(traitLines.length && prevTraitementX!==null && x0>prevTraitementX+4) {
          traitLines[traitLines.length-1]+=" "+s;
        } else {
          traitLines.push(s);
          prevTraitementX=x0;
        }
      } else if(/^(?:(?:Sur le|Au) plan .+|Traitement habituel|Mode de Vie|Examen clinique)\s*:\s*$/i.test(s)) {
        out.push("","**"+s+"**");
      } else out.push(s);
    }
    if(tableau) flushTableau();
  }
  flushConclusion();
  flushTraitement();
  if(!commence || !out.some(s=>s && !s.startsWith("#") && s.length>30))
    throw Error("Lecture du compte rendu CHU incomplète. PDF conservé.");
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}

function imagerieRiom(pages) {
  if(!pages.length) return null;
  const p0=lignesFormulaire(pages[0]);
  const estImagerie=p0.some(r=>/SERVICE\s+D['’]IMAGERIE\s+M[ÉE]DICALE/i.test(r.s)) &&
    p0.some(r=>/CENTRE\s+HOSPITALIER|Guy\s+Thomas|Radiodiagnostic/i.test(r.s));
  if(!estImagerie) return null;
  const ancre=p0.filter(r=>r.parts[0].x>=100 && /^(?:Indication|Technique|R[ée]sultats|Conclusion|Prescrit\s+par)\b/i.test(r.s))
    .map(r=>r.parts[0].x);
  const sidebarX=ancre.length ? Math.max(120,Math.min(...ancre)-18) : 135;

  let titreExamen="", meta=[], radiologue="", dernierMedecin="", attentePrescripteur=false, attenteValidateur=false;
  const sections=[];
  let active=null;
  // Radiographies sans rubriques : le texte qui suit le titre, utilisé seulement si aucune rubrique n'est trouvée
  const libre={titre:"Résultats",lignes:[]};
  const ajouterSection=(titre)=>{ active={titre,lignes:[],estConclusion:/^Conclusion$/i.test(titre),estTechnique:/^Technique$/i.test(titre)}; sections.push(active); };

  for(const [i,page] of pages.entries()) {
    const toutes=lignesFormulaire(page);
    const pageNum=toutes.find(r=>/^Page\s+\d+\s+sur\s+\d+$/i.test(r.s));
    const maxY=pageNum ? pageNum.y-3 : (i===0 ? 740 : 770);
    const pied=i===0 ? toutes.find(r=>r.y<80 && /Toute\s+correspondance/i.test(r.s)) : null;
    const minY=pied ? pied.y+8 : (i===0 ? 55 : 25);
    const lignes=lignesFormulaire(page,(x,y)=>y<maxY && y>minY && x>=(i===0 ? sidebarX : 115));

    let stop=false;
    for(const {s,parts} of lignes) {
      if(attenteValidateur) {
        if(!radiologue && s && !/^Destinataires?\s*:/i.test(s)) radiologue="Dr "+s;
        attenteValidateur=false;
      }
      const mVal=s.match(/^Compte-rendu\s+valid[ée]\s+électroniquement(?:\s+le\s+\S+)?\s+par(?:\s+(.+))?$/i);
      if(mVal) {
        if(!radiologue) {
          if(mVal[1]?.trim()) radiologue="Dr "+mVal[1].trim();
          else attenteValidateur=true;
        }
        if(!attenteValidateur) { stop=true; break; }
        continue;
      }
      if(/^Destinataires?\s*:/i.test(s)) { stop=true; break; }
      const maxSize=Math.max(...parts.map(p=>p.size||11));
      const x0=parts[0].x;
      if(!titreExamen) {
        const estTitre=maxSize>=13 || /^(?:SCANNER|RADIOGRAPHIE|ECHOGRAPHIE|ÉCHOGRAPHIE|IRM|DOPPLER|MAMMOGRAPHIE|SÉNOLOGIE|SENOLOGIE|ARTHRO|COROSCANNER|ANGIOSCANNER)\b/.test(s);
        if(estTitre) { titreExamen=s; continue; }
        if(/^Examen\s+du\s+\d/i.test(s)) { meta.push(s); attentePrescripteur=false; continue; }
        if(/^Prescrit\s+par\s*:/i.test(s)) {
          const suite=s.slice(s.indexOf(":")+1).trim();
          if(suite) { meta.push("Prescrit par : "+suite); attentePrescripteur=false; }
          else attentePrescripteur=true;
          continue;
        }
        if(attentePrescripteur) { meta.push("Prescrit par : "+s); attentePrescripteur=false; continue; }
        continue;
      }
      if(!active && (maxSize<=8.5 || /^\d{4}-\d{4,}(?:,\d{4}-\d{4,})*$/.test(s) || /^(?:Scanner\s+Ascend|GE\s+REVOLUTION)\b/i.test(s))) continue;
      if(active?.estConclusion) {
        if(x0>=300 && /^(?:Dr|Docteur|Pr)\.?\s+/i.test(s)) { dernierMedecin=s; continue; }
        if(/^Radiologue\b/i.test(s)) { if(dernierMedecin && !radiologue) radiologue=dernierMedecin; continue; }
        if(x0>=350) continue;
      }

      const sec=s.match(/^(Indication|Technique|R[ée]sultats|Conclusion)\s*:?$/i);
      if(sec) {
        const canon={indication:"Indication",technique:"Technique",resultats:"Résultats",résultats:"Résultats",conclusion:"Conclusion"}[sec[1].toLowerCase()] || sec[1];
        ajouterSection(canon);
        continue;
      }
      if(!active && x0>=300) {
        if(/^(?:Dr|Docteur|Pr)\.?\s+/i.test(s)) dernierMedecin=s;
        else if(/^Radiologue\b/i.test(s) && dernierMedecin && !radiologue) radiologue=dernierMedecin;
        continue;
      }
      const cible=active || libre;
      if(cible.estTechnique && ((x0>=175 && cible.lignes.length) || /^(?:DLP|PDL|PDS|CTDI\w*|IDSV|Dosim[ée]trie)\s*:|^(?:OMNIPAQUE|XENETIX|IOMERON|IOPAMIRON|ULTRAVIST|VISIPAQUE|DOTAREM|GADOVIST|MULTIHANCE|PROHANCE|PRIMOVIST|MAGNEVIST|ACCUPAQ|TELEBRIX|HEXABRIX)\b/i.test(s))) {
        continue;
      }
      if(s.length<=45 && /:\s*$/.test(s)) {
        cible.lignes.push({text:"\n**"+s+"**\n",raw:s,x:x0,fixe:true});
        continue;
      }
      const prev=cible.lignes.at(-1);
      const estPuce=/^(?:[-•*]|->|=>|>|\d+[.)])\s/.test(s);
      const joindre=prev && !prev.fixe && !estPuce && (!/[.!?:]$/.test(prev.raw) || (x0<154.5 && prev.x>=154.5));
      if(joindre) {
        let sep=" ";
        if(canJoinTokenTight(prev.raw,s) || (/[\p{L}]-$/u.test(prev.raw) && /^[\p{Ll}]/u.test(s))) sep="";
        prev.text+=sep+s;
        prev.raw+=sep+s;
        prev.x=x0;
      } else {
        cible.lignes.push({text:s,raw:s,x:x0,fixe:false});
      }
    }
    if(stop) break;
  }

  if(!sections.length && libre.lignes.length) sections.push(libre);
  if(!titreExamen || !sections.some(sec=>sec.lignes.length)) return null;
  const out=["# "+titreExamen];
  if(meta.length) out.push("",meta.join("\n"));
  for(const sec of sections) {
    if(!sec.lignes.length) continue;
    let corps=sec.lignes.map(l=>l.text).join("\n").replace(/\n{3,}/g,"\n\n").trim();
    if(sec.estConclusion) corps=baisserCasseSiMajuscules(corps);
    out.push("","### "+sec.titre,"",corps);
  }
  if(radiologue) out.push("","Radiologue : "+radiologue);
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}

// Lignes d'une page lue par OCR : celles de Tesseract, car la hauteur des mots varie trop pour les regrouper
function lignesOcr(page) {
  const rows=new Map();
  for(const t of page.items) {
    if(!t.str?.trim()) continue;
    const k=t.ligne ?? "y"+Math.round(t.transform[5]/4);
    if(!rows.has(k)) rows.set(k,[]);
    rows.get(k).push({x:t.transform[4],end:t.transform[4]+t.width,s:t.str,y:t.transform[5]});
  }
  return [...rows.values()].map(parts=>{
    const ys=parts.map(p=>p.y).sort((a,b)=>a-b);
    return {y:ys[Math.floor(ys.length/2)],x:Math.min(...parts.map(p=>p.x)),s:joindreParties(parts)};
  }).sort((a,b)=>b.y-a.y);
}

// Comptes rendus d'imagerie du Centre Jean Perrin (TEP), scannés.
// Seuls le titre, la date, les rubriques et le signataire sont repris : ni identité, ni code du portail.
function imagerieJeanPerrin(pages) {
  if(!pages.some(p=>p.items.some(t=>t.jeanPerrin))) return null;
  const noms={indication:"Indication",resultats:"Résultats",conclusion:"Conclusion"};
  const sections=[];
  let titre="",date="",signataire="",fini=false;
  for(const page of pages) {
    if(fini) break;
    for(const {y,s} of lignesOcr(page)) {
      if(y>770 || y<60) continue;
      const valide=s.match(/^Compte[- ]rendu\s+valid\S*\s+\S+\s+par\s+(.+?)(?:\s*\(|\s+le\s+\d|$)/i);
      if(valide || /^(?:Le suivi du patient|Accès au compte)/i.test(s)) {
        if(valide) signataire=valide[1];
        fini=true;
        break;
      }
      const d=s.match(/^Date de l.?examen\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i);
      if(d) { date=d[1]; continue; }
      const cle=s.normalize("NFD").replace(/[^A-Za-z]/g,"").toLowerCase();
      if(Object.hasOwn(noms,cle)) { sections.push({titre:noms[cle],lignes:[]}); continue; }
      if(!sections.length) {
        if(/^(?:TEP|TDM|SCANNER|SCINTIGRAPHIE|IRM|ECHOGRAPHIE|ÉCHOGRAPHIE|MAMMOGRAPHIE|RADIOGRAPHIE)\b/.test(s)) titre=s;
        continue;
      }
      const lignes=sections.at(-1).lignes;
      if(sections.at(-1).titre==="Conclusion" && /^(?:Dr|Docteur|Pr)\.?\s+\p{Lu}/u.test(s)) { signataire=s; continue; }
      // Sous-titres soulignés : l'OCR en mélange les mots, on les reconnaît à leurs lettres
      const [tete,...reste]=s.split(":");
      const lettres=tete.normalize("NFD").replace(/[^A-Za-z]/g,"").toLowerCase();
      const sous=!reste.length || lettres.length>32 ? "" :
        /etage/.test(lettres) && /susdiaphragmatique/.test(lettres) ? "À l'étage sus-diaphragmatique" :
        /etage/.test(lettres) && /sousdiaphragmatique/.test(lettres) ? "À l'étage sous-diaphragmatique" :
        /squelette/.test(lettres) && /muscles/.test(lettres) ? "Sur le squelette et les muscles" : "";
      if(sous) {
        lignes.push({s:"\n**"+sous+" :** "+reste.join(":").trim(),fixe:true});
        continue;
      }
      const prev=lignes.at(-1);
      if(prev && !prev.fixe && !/[.!?:]$/.test(prev.s)) prev.s+=" "+s;
      else lignes.push({s});
    }
  }
  // Rubrique non lue : ne surtout pas mettre le PDF à la corbeille
  for(const nom of ["Résultats","Conclusion"]) {
    if(!sections.some(x=>x.titre===nom && x.lignes.length)) throw Error("rubrique « "+nom+" » illisible (Jean Perrin). PDF conservé.");
  }
  const out=["# "+(titre || "Imagerie Jean Perrin")];
  if(date) out.push("","Examen du "+date);
  for(const x of sections) if(x.lignes.length) out.push("","### "+x.titre,"",x.lignes.map(l=>l.s.trimEnd()).join("\n").trim());
  if(signataire) out.push("","Signataire : "+signataire);
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}

// Comptes rendus d'imagerie de Gabriel-Montpied, scannés
function imagerieMontpied(pages) {
  if(!pages[0]?.items.some(t=>t.montpied)) return null;
  const noms={indication:"Indication",technique:"Technique",resultat:"Résultats",resultats:"Résultats",conclusion:"Conclusion"};
  const sections=[], meta=[];
  let titre="",signataire="",prescripteur=false,fini=false;
  for(const page of pages) {
    if(fini) break;
    for(const {x,y,s:lu} of lignesOcr(page)) {
      if(y>770 || y<60) continue;
      // Confusions de l'OCR : III, ä pour â (absent du français), ml, thrombophlébite
      const s=lu.replace(/(^|\s)(?:Ill|lll|IIl|IlI)(?=[\s,.]|$)/g,"$1III").replace(/ä/g,"â").replace(/(\d) mi(?=\s)/g,"$1 ml")
        .replace(/(thromboph)il([ée]bite)/gi,"$1l$2");
      // Le code-barres peut masquer « Compte-rendu validé électroniquement »
      const valide=s.match(/\ble\s+\d{2}\/\d{2}\/\d{4}\s+par\s+(.+)$/i);
      if(sections.length && (valide || /^(?:Compte[- ]rendu\s+valid|Destinataires?\s*:)/i.test(s))) {
        if(valide) signataire=valide[1];
        fini=true;
        break;
      }
      const cle=s.normalize("NFD").replace(/[^A-Za-z]/g,"").toLowerCase();
      if(titre && Object.hasOwn(noms,cle)) { sections.push({titre:noms[cle],lignes:[]}); continue; }
      if(!sections.length) {
        if(/^(?:IRM|ANGIO-?IRM|SCANNER|ANGIO-?SCANNER|TDM|RADIOGRAPHIE|ECHOGRAPHIE|ÉCHOGRAPHIE|ECHO-?DOPPLER|DOPPLER|ARTERIOGRAPHIE|ARTÉRIOGRAPHIE)\b/.test(s)) { if(!titre) titre=s; }
        else if(/^Examen\s+du\s+\d/i.test(s)) meta.push(s);
        else if(/^Prescrit\s+par/i.test(s)) prescripteur=true;
        else if(prescripteur) { meta.push("Prescrit par : "+s); prescripteur=false; }
        continue;
      }
      const lignes=sections.at(-1).lignes;
      // Signatures, à droite sous la conclusion
      if(sections.at(-1).titre==="Conclusion" && x>=250) continue;
      if(s.length<=45 && /:\s*$/.test(s)) { lignes.push({s:"\n**"+s+"**\n",fixe:true}); continue; }
      const prev=lignes.at(-1);
      if(prev && !prev.fixe && !/[.!?:]$/.test(prev.s)) prev.s+=" "+s;
      else lignes.push({s});
    }
  }
  for(const nom of ["Résultats","Conclusion"]) {
    if(!sections.some(x=>x.titre===nom && x.lignes.length)) throw Error("rubrique « "+nom+" » illisible (Montpied). PDF conservé.");
  }
  const out=["# "+(titre || "Imagerie Montpied")];
  if(meta.length) out.push("",meta.join("\n"));
  for(const x of sections) if(x.lignes.length) out.push("","### "+x.titre,"",x.lignes.map(l=>l.s).join("\n").trim());
  if(signataire) out.push("","Radiologue : Dr "+signataire);
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}

// Résultats Eurofins Biomnis scannés, une recherche par page (nature du prélèvement puis résultat)
function resultatBiomnis(pages) {
  const lues=pages.filter(p=>p.items.length && p.items[0].ligne).map(p=>lignesOcr(p)
    .map(l=>l.s.replace(/^(?:[^\p{L}\p{N}\s]{1,3}|[A-Za-zÆ])\s+(?=\p{L})/u,"").trim()).filter(Boolean));
  if(!lues.length || lues.length!==pages.length || !lues[0].some(s=>/biomnis/i.test(s)) ||
     !lues.some(l=>l.some(s=>/^Nature d[eu] prélèvement/i.test(s)))) return null;
  const echec=()=>Error("résultat Biomnis illisible ou de présentation inconnue. PDF conservé.");
  const out=["# Biologie Biomnis"];
  let datePrec="";
  for(const l of lues) {
    const nature=l.findIndex(s=>/^Nature d[eu] prélèvement/i.test(s));
    const res=l.findIndex((s,i)=>i>nature && /^Résultat\s+\S/i.test(s));
    const fin=l.findIndex((s,i)=>i>res && /^Interlocuteur\b/i.test(s));
    if(nature<0 || res<nature+3 || fin<0 || l.filter(s=>/^Résultat\s+\S/i.test(s) && !/d.analyse/i.test(s)).length!==1) throw echec();
    const date=l.map(s=>s.match(/^Prélèvement du\s+(.+)$/i)?.[1]).find(Boolean) || "";
    if(date && date!==datePrec) out.push("","Prélèvement du "+date);
    datePrec=date;
    out.push("","### "+l.slice(nature+2,res).join(" ").replace(/\s*#\s*$/,""),"",
      "Nature : "+l[nature+1],"**Résultat : "+l[res].replace(/^Résultat\s*:?\s*/i,"")+"**");
    for(const s of l.slice(res+1,fin)) {
      // Encadré type du laboratoire et réactifs : rien sur le patient
      if(/renseignements cliniques et chronologiques sont indispensables|^\**\s*Réactifs/i.test(s)) break;
      out.push(s);
    }
  }
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}

function formatSpecial(pages,md) {
  const jeanPerrin=imagerieJeanPerrin(pages);
  if(jeanPerrin) return jeanPerrin;
  const scan=imagerieMontpied(pages) || resultatBiomnis(pages);
  if(scan) return scan;
  const premier=pages[0]?.items.find(t=>t.str?.trim() && t.transform[5]>740)?.str.trim();
  if(estFichePathologie(md) || (/^Pathologie$/i.test(premier) && /\bIntervenant\b/i.test(md))) {
    const contenu=md.replace(/^(?:(?:#{1,6}[ \t]+)?(?:\*\*)?(?:Pathologie[ \t]*:?|Service[ \t]*:[^\n]*|Patient[ \t]*:[^\n]*)(?:\*\*)?\s*\n)+/i,"");
    return formaterPathologie("Pathologie\n"+contenu);
  }
  return courrierRiom(pages) || courrierChu(pages) || consultationLocale(pages) || courrierMontpied(pages,md) || imagerieRiom(pages);
}

function estFichePathologie(md) {
  const debut = md.trimStart().split(/\r?\n/).slice(0,20);
  const titre = /^(?:#{1,6}\s+)?Pathologie\s*:?\s*$/i;
  return titre.test(debut[0]) && debut.slice(1).some(l=>titre.test(l.trim())) &&
    /^Intervenant\b[^\n]*\bDate\s*:?\s*\d{1,2}\/\d{1,2}\/\d{4}/im.test(md);
}

function formaterPathologie(md) {
  const lignes = md.trim().split(/\r?\n/);
  const sections = [];
  for (const ligne of lignes) {
    const nom = ligne.trim().replace(/^#{1,6}\s+/, "").replace(/\*\*/g,"").replace(/\s*:$/,"");
    if (!sections.length && /^Pathologie$/i.test(nom)) {
      sections.push({titre:"Pathologie", contenu:[]});
      continue;
    }
    const active = sections.at(-1);
    if (!active) return md;
    if (sections.length===1 && !active.contenu.some(l=>l.trim())) {
      if (/^(?:Service\s*:.*|Pathologie)$/i.test(nom)) continue;
    }
    const rubrique = ["Synthèse","EGS","Famille"].find(t=>t.toLowerCase()===nom.toLowerCase());
    if (rubrique) sections.push({titre:rubrique, contenu:[]});
    else active.contenu.push(ligne);
  }
  return sections.filter(s=>s.contenu.some(l=>l.trim()))
    .map(s=>"### "+s.titre+"\n\n"+s.contenu.join("\n").trim()).join("\n\n");
}

function nettoyerFhr(texte) {
  const lignes = texte.replace(/\r\n/g, "\n").split("\n");
  const simple = l => l.trim().replace(/^#{1,6}\s+/, "").replace(/\*\*/g, "").trim();
  const titre = l => /^#{1,6}\s/.test(l.trim());
  const out = [];
  for (let i=0; i<lignes.length; i++) {
    const l = lignes[i], v = simple(l);
    if (/^(?:Fiche d['’]hospitalisation réglementaire|Version initiale\s*[-–—:]\s*(?:Compte[- ]rendu (?:d['’])?hospitalisation|Contrat d['’]hospitalisation) du \d{1,2}\/\d{1,2}\/\d{2,4}|Unité\s*:?)$/i.test(v)) continue;
    if (/^Sortie\s*:?$/i.test(v)) {
      let j=i+1;
      while (j<lignes.length && !lignes[j].trim()) j++;
      if (j<lignes.length && /^\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+\d{1,2}[:h]\d{2})?$/.test(simple(lignes[j]))) {
        out.push("Sortie "+simple(lignes[j]));
        i=j;
        continue;
      }
    }
    if (/^(Entrée|Sortie)\s*:?\s+\d{1,2}\/\d{1,2}\/\d{2,4}$/i.test(v)) {
      out.push(v);
      continue;
    }
    const destination = /^Destination du patient à la sortie\s*:?$/i.test(v);
    if (!destination && !/^Prescription de sortie\s*:?$/i.test(v)) {
      out.push(l);
      continue;
    }
    const reste = [];
    while (i+1<lignes.length && !titre(lignes[i+1])) {
      const row = lignes[++i], val = simple(row);
      if (destination) {
        if (/^(?:Transfert\s*\/\s*mutation|Intra[- ]hospitalier|Site extérieur\s*:?\s*(?:non|☐|\[ \])?)$/i.test(val)) continue;
      } else if (/^(?:(?:Traitement habituel|TTT|Ordonnance)\s*:?\s*(?:aucun[e]?|néant|TTT|les)?\s*\.?|(?:aucun[e]?|néant|les)\s*\.?)$/i.test(val) && val) continue;
      reste.push(row);
    }
    if (reste.some(x=>x.trim())) out.push(l,...reste);
  }
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}

class PdfMdPlugin extends Plugin {
  pageIndex(leaf) {
    const root = leaf?.view?.containerEl;
    if (!root) return 0;
    const frame = root.getBoundingClientRect();
    let best = 0, index = 0;
    for (const page of root.querySelectorAll(".page[data-page-number]")) {
      const r = page.getBoundingClientRect();
      const visible = Math.min(r.bottom,frame.bottom)-Math.max(r.top,frame.top);
      if (visible > best) { best = visible; index = Number(page.dataset.pageNumber)-1; }
    }
    return index;
  }
  mask(file,leaf) {
    if (!(file instanceof TFile) || file.extension.toLowerCase() !== "pdf") return;
    if (this.convertingPaths.has(file.path)) {
      new Notice("Traitement déjà en cours pour "+file.name);
      return;
    }
    const editor = new MaskEditor(this.app);
    editor.occupes = this.convertingPaths;
    editor.fini = () => this.rotationsEnAttente(file);
    editor.creerBarre = () => { try { return this.addStatusBarItem(); } catch { return null; } };
    editor.file = file;
    editor.index = this.pageIndex(leaf);
    editor.open();
  }
  async rotate(leaf,delta) {
    const file = leaf.view.file;
    if (!file) return;
    const index = this.pageIndex(leaf);
    // Fichier en cours de traitement : la rotation attend son tour
    if (this.convertingPaths.has(file.path)) {
      const attente = this.rotations.get(file) || new Map();
      attente.set(index,(attente.get(index)||0)+delta);
      this.rotations.set(file,attente);
      new Notice("Rotation notée · Page "+(index+1)+", appliquée dès la fin du traitement");
      return;
    }
    await this.tourner(file,index,delta);
  }
  async rotationsEnAttente(file) {
    const attente = this.rotations.get(file);
    this.rotations.delete(file);
    for (const [index,delta] of attente || [])
      if (delta%360 && this.app.vault.getAbstractFileByPath(file.path)===file) await this.tourner(file,index,delta);
  }
  async tourner(file,index,delta) {
    const path = file.path, vault = this.app.vault;
    this.convertingPaths.add(path);
    try {
      const {PDFDocument,degrees} = getRotationLibrary();
      const original = new Uint8Array(await vault.readBinary(file));
      const pdf = await PDFDocument.load(original,{updateMetadata:false});
      const page = pdf.getPage(index);
      const angle = (((page.getRotation().angle+delta)%360)+360)%360;
      page.setRotation(degrees(angle));
      const bytes = await pdf.save({updateFieldAppearances:false});
      const check = await PDFDocument.load(bytes,{updateMetadata:false});
      if (check.getPage(index).getRotation().angle!==angle) throw Error("Rotation invalide");
      const same = (a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
      const current = new Uint8Array(await vault.readBinary(file));
      if(file.path!==path || !same(original,current)) throw Error("PDF modifié entre-temps");
      await vault.modifyBinary(file,bytes.slice().buffer);
      if(!same(bytes,new Uint8Array(await vault.readBinary(file)))) throw Error("Écriture à vérifier");
    } catch(e) { new Notice("Rotation — "+e.message); }
    finally { this.convertingPaths.delete(path); }
    await this.rotationsEnAttente(file);
  }
  onload() {
    this.convertingPaths = new Set();
    this.rotations = new Map(); // fichier → rotations en attente par page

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
    for (const retirer of this.retirerRetours || []) retirer();
    document.querySelectorAll(".oh-mask-btn,.oh-rotate-btn").forEach(el=>el.remove());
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
    if (!actionsEl.querySelector(".oh-mask-btn")) {
      const btn = document.createElement("a");
      btn.className = "clickable-icon view-action oh-mask-btn";
      btn.textContent = "Masquer";
      btn.title = "Masquer une zone";
      btn.onclick = e=>{ e.stopPropagation(); this.mask(leaf.view.file,leaf); };
      const rotation = (delta,icon,label) => {
        const a = document.createElement("a");
        a.className = "clickable-icon view-action oh-rotate-btn";
        setIcon(a,icon);
        a.title = label;
        a.setAttribute("aria-label",label);
        a.onclick = e=>{ e.stopPropagation(); this.rotate(leaf,delta); };
        return a;
      };
      actionsEl.prepend(btn,rotation(-90,"rotate-ccw","Tourner la page à gauche"),rotation(90,"rotate-cw","Tourner la page à droite"));
    }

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
      const cheminPdf = pdfFile.path;
      const copiePdf = fhr ? arrayBuffer.slice(0) : null; // PDF.js vide l'original
      const pdfjsLib = await loadPdfJs();
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
      pdfDoc = await loadingTask.promise;

      const pagesData = await readPdfPages(pdfDoc);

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
        const special = formatSpecial(pagesData,markdown);
        if (special) {
          bodyMarkdown = eff.effacer(special, termes, {sansTitres:true}).texte;
        } else {
          bodyMarkdown = nettoyerUrgences(nettoyerFhr(eff.effacer(markdown, termes).texte),pagesData);
        }
        bodyMarkdown = retirerIdentite(bodyMarkdown,pagesData);
        if (!bodyMarkdown.trim()) {
          new Notice("Aucun contenu après nettoyage. PDF conservé.");
          return;
        }
      }

      const header = !fhr && settings.embedPdfLink ? `![[${pdfFile.path}]]\n\n` : "";
      const finalContent = `${header}${bodyMarkdown}\n`;

      const effectiveSettings = fhr ? Object.assign({}, settings, { conflictMode: "overwrite" }) : settings;
      const targetPath = await this.resolveTargetPath(pdfFile, effectiveSettings);
      const existing = this.app.vault.getAbstractFileByPath(targetPath);

      let createdFile;
      const ancienne = fhr && existing instanceof TFile ? await this.app.vault.read(existing) : null;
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
        this.proposerRetour({ note: createdFile, texte: finalContent, ancienne, chemin: cheminPdf, data: copiePdf });
        const type = bodyMarkdown.match(/^#{1,3} (Pathologie|Consultation|Compte rendu d’hospitalisation|(?:TEP|Imagerie Jean Perrin|Imagerie Montpied|Biologie Biomnis|SCANNER|RADIOGRAPHIE|ECHOGRAPHIE|ÉCHOGRAPHIE|IRM|DOPPLER|MAMMOGRAPHIE|SÉNOLOGIE|SENOLOGIE)[^\n]*)\s*$/im)?.[1];
        new Notice(type ? "FHR · "+type+" · "+createdFile.path : "FHR créée : "+createdFile.path, 4000);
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
      this.rotationsEnAttente(pdfFile);
    }
  }

  // Bouton « Retour PDF » en haut de la note, dix minutes au plus, copie gardée en mémoire seulement
  proposerRetour(retour) {
    const boutons = [];
    let minuteur, ecoute;
    const retirer = () => {
      clearTimeout(minuteur);
      if (ecoute) this.app.workspace.offref(ecoute);
      for (const b of boutons) b.remove();
      boutons.length = 0;
      retour.data = null;
    };
    const poser = () => {
      for (const b of boutons) b.remove();
      boutons.length = 0;
      this.app.workspace.iterateAllLeaves((leaf) => {
        const view = leaf.view;
        if (view?.getViewType() !== "markdown" || view.file?.path !== retour.note.path) return;
        const b = view.addAction("undo-2", "Revenir au PDF d'origine", async () => {
          if (retour.encours || !retour.data) return;
          retour.encours = true;
          try {
            await this.revenirAuPdf(retour, leaf);
            retirer();
          } catch (e) {
            new Notice("Retour au PDF impossible : " + e.message, 8000);
          } finally { retour.encours = false; }
        });
        b.classList.add("oh-retour-pdf");
        b.textContent = "Retour PDF";
        boutons.push(b);
      });
    };
    this.retirerRetours = (this.retirerRetours || []).concat(retirer);
    minuteur = setTimeout(retirer, 600000);
    ecoute = this.app.workspace.on("file-open", poser);
    poser();
  }

  async revenirAuPdf({ note, texte, ancienne, chemin, data }, leaf) {
    const vault = this.app.vault;
    if (vault.getAbstractFileByPath(chemin)) throw Error("un fichier existe déjà à " + chemin);
    const pdf = await vault.createBinary(chemin, data.slice(0));
    const ecrit = new Uint8Array(await vault.readBinary(pdf)), voulu = new Uint8Array(data);
    if (ecrit.length !== voulu.length || !ecrit.every((v, i) => v === voulu[i])) throw Error("PDF mal réécrit, note conservée");
    const intacte = (await vault.read(note)) === texte;
    await leaf.openFile(pdf);
    if (!intacte) {
      new Notice("PDF restauré. La note a été modifiée depuis, elle est gardée.", 6000);
    } else if (ancienne !== null) {
      await vault.modify(note, ancienne);
      new Notice("PDF restauré, note précédente remise en place.", 4000);
    } else {
      await this.app.fileManager.trashFile(note);
      new Notice("PDF restauré, note FHR mise à la corbeille.", 4000);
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
  retirerIdentite,
  nettoyerFhr,
  nettoyerUrgences,
  formatSpecial,
  courrierMontpied,
  imagerieRiom,
  imagerieJeanPerrin,
  imagerieMontpied,
  resultatBiomnis,
  baisserCasseSiMajuscules,
  convertPagesToMarkdown,
  groupItemsIntoLines,
  buildLineContent,
  tryParseTable,
  stripHeadersAndFooters,
};

module.exports = PdfMdPlugin;
