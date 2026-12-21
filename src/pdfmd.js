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

const DEFAULTS = {
  outputFolder: "",
  openAfterConvert: true,
  conflictMode: "increment",
  cleanHeadersFooters: true,
  detectHeadings: true,
  detectTables: true,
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

function tryParseTable(lines, startIndex) {
  if (startIndex >= lines.length || lines[startIndex].segments.length < 2) {
    return null;
  }

  let endIndex = startIndex;
  while (endIndex < lines.length && lines[endIndex].segments.length >= 2) {
    if (endIndex > startIndex) {
      const yGap = lines[endIndex - 1].y - lines[endIndex].y;
      if (yGap > lines[endIndex].fontSize * 3.2) break;
    }
    endIndex++;
  }

  const rowCount = endIndex - startIndex;
  if (rowCount < 2) return null;

  const block = lines.slice(startIndex, endIndex);
  const colAnchors = [];
  const allXs = [];
  for (const row of block) {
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

  const matrix = [];
  for (const row of block) {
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
      const cleanCell = seg.text.replace(/\|/g, "\\|").trim();
      cells[bestCol] = cells[bestCol] ? `${cells[bestCol]} ${cleanCell}` : cleanCell;
    }
    matrix.push(cells);
  }

  const escapeRow = (cells) => `| ${cells.join(" | ")} |`;
  const sepRow = `| ${colAnchors.map(() => "---").join(" | ")} |`;
  const out = [escapeRow(matrix[0]), sepRow, ...matrix.slice(1).map(escapeRow)].join("\n");

  return { markdown: out, nextIndex: endIndex };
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
        const tableRes = tryParseTable(lines, i);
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

      const lineText = line.styledText || line.text;
      const yGap = prevLine ? prevLine.y - line.y : 0;
      const normalLineStep = Math.max(line.fontSize, bodySize) * 1.7;
      const sameParagraph =
        currentPara !== null &&
        prevLine !== null &&
        yGap > 0 &&
        yGap <= normalLineStep &&
        !/[.!?:]$/.test(currentPara) &&
        Math.abs(line.x - prevLine.x) <= bodySize * 2.2;

      if (sameParagraph) {
        currentPara = joinWrappedLines(currentPara, lineText);
      } else {
        flushPara();
        currentPara = lineText;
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

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && file.extension.toLowerCase() === "pdf") {
          menu.addItem((item) => {
            item
              .setTitle("Convertir en Markdown")
              .setIcon("file-text")
              .onClick(() => this.convertPdfFile(file));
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
    document.querySelectorAll("." + CLS).forEach((el) => el.remove());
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
    if (!actionsEl || actionsEl.querySelector("." + CLS)) return;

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

  async readSettings() {
    const all = (await this.loadData()) || {};
    return Object.assign({}, DEFAULTS, all.pdfToMd || {});
  }

  async convertPdfFile(pdfFile) {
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

      const header = settings.embedPdfLink ? `![[${pdfFile.path}]]\n\n` : "";
      const finalContent = `${header}${markdown}\n`;

      const targetPath = await this.resolveTargetPath(pdfFile, settings);
      const existing = this.app.vault.getAbstractFileByPath(targetPath);

      let createdFile;
      if (existing instanceof TFile) {
        await this.app.vault.modify(existing, finalContent);
        createdFile = existing;
      } else {
        createdFile = await this.app.vault.create(targetPath, finalContent);
      }

      new Notice(`Note créée : ${createdFile.path}`, 4000);

      if (settings.openAfterConvert && createdFile instanceof TFile) {
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(createdFile);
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
