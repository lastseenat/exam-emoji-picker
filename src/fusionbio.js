const { Modal, Notice, Plugin, SuggestModal, TFile } = require("obsidian");

// Fusionne un tableau de biologie source (ex. note CyberLab) dans un tableau de biologie cible :
// - détecte les doublons d'examens (alias usuels + émojis tolérés, variantes d'unité distinctes)
// - détecte les doublons de dates (J0 (22/12), 22/12, 22/12/26, 22/12/2026…)
// - remplace un sablier (⏳ / En cours / Demandé) par la vraie valeur si elle existe
// - ne crée jamais de doublon de valeur identique ni n'écrase une vraie valeur existante sans prévenir

const INVISIBLES = /[\u200b\u200c\u200d\ufeff]/g;
const EMOJI_START = /^\s*(\p{Extended_Pictographic}\uFE0F?)/u;
const EMOJI_ANY = /(\p{Extended_Pictographic}\uFE0F?)/u;
const EXAM_BTN_RE = /<button\b[^>]*class=["'][^"']*exam-emoji-inline-picker[^"']*["'][^>]*>([\s\S]*?)<\/button>/i;
const SEP_RE = /^\s*\|[\s|:-]+\|\s*$/;

const ALIAS_CLE = new Map([
  ["sodium", "na"],
  ["na", "na"],
  ["potassium", "k"],
  ["k", "k"],
  ["cl", "chlore"],
  ["chlore", "chlore"],
  ["ca", "calcium"],
  ["calcium", "calcium"],
  ["calcemie", "calcium"],
  ["calciumcorrige", "calcium"],
  ["mg", "magnesium"],
  ["magnesium", "magnesium"],
  ["magnesiumplasmatique", "magnesium"],
  ["co2", "co2total"],
  ["ta", "trouanionique"],
  ["caionise", "calciumionise"],
  ["pthintacte", "pth"],
  ["25ohvitamined", "vitamined"],
  ["indicededistribdesgr", "idgr"],
  ["myelemieneutrophile", "myelemie"],
  ["hb", "hb"],
  ["hemoglobine", "hb"],
  ["ht", "hematocrite"],
  ["hematocrite", "hematocrite"],
  ["gb", "gb"],
  ["leucocytes", "gb"],
  ["globulesblancs", "gb"],
  ["pnn", "pnn"],
  ["neutrophiles", "pnn"],
  ["polynucleairesneutrophiles", "pnn"],
  ["pne", "eosinophiles"],
  ["eosinophiles", "eosinophiles"],
  ["polynucleaireseosinophiles", "eosinophiles"],
  ["pnb", "basophiles"],
  ["basophiles", "basophiles"],
  ["polynucleairesbasophiles", "basophiles"],
  ["bil", "bilirubine"],
  ["bilirubine", "bilirubine"],
  ["bilirubinetotale", "bilirubine"],
  ["crp", "crp"],
  ["proteinecreactive", "crp"],
  ["pct", "pct"],
  ["procalcitonine", "pct"],
  ["dfg", "dfg"],
  ["ckdepi", "dfg"],
  ["formuleckdepi", "dfg"],
  ["prot", "proteines"],
  ["proteines", "proteines"],
  ["proteines totales", "proteines"],
  ["proteinestotales", "proteines"],
  ["protidemie", "proteines"],
  ["alb", "albumine"],
  ["albumine", "albumine"],
  ["albuminemie", "albumine"],
  ["b9", "b9"],
  ["folates", "b9"],
  ["folatesseriques", "b9"],
  ["vitamineb9", "b9"],
  ["b12", "b12"],
  ["vitamineb12", "b12"],
  ["tca", "tca"],
  ["tcaratio", "tca"],
  ["tcaratiopatienttemoin", "tca"],
  ["tp", "tp"],
  ["tauxdeprothrombine", "tp"],
  ["fibrinogene", "fibrinogene"],
  ["tauxdefibrinogene", "fibrinogene"],
  ["hemoculture", "hemocultures"],
  ["hemocultures", "hemocultures"],
  ["urines", "ecbu"],
  ["urinestubeborate", "ecbu"],
  ["ecbu", "ecbu"],
  ["expectoration", "ecbc"],
  ["tsh", "tsh"],
  ["tshus", "tsh"],
  ["cpk", "cpk"],
  ["ck", "cpk"],
  ["acideurique", "acideurique"],
  ["uricemie", "acideurique"],
  ["glycerie", "glycemie"],
  ["glycemie", "glycemie"],
  ["glucose", "glycemie"],
  ["tgmh", "tcmh"],
  ["tcmh", "tcmh"],
  ["ccmh", "ccmh"],
  ["cst", "cst"],
  ["coefficientdesaturationdelatransferrine", "cst"],
]);

function splitMdRow(line) {
  return String(line || "")
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());
}

function cleanText(s) {
  return String(s || "")
    .replace(INVISIBLES, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normBasic(s) {
  return cleanText(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function cleAlpha(s) {
  return normBasic(s).replace(/[^a-z0-9]/g, "");
}

function stripEmojiVar(s) {
  return String(s || "").replace(/\uFE0F/g, "").trim();
}

function isColUnite(s) {
  return cleAlpha(s) === "unite";
}

// Anti-Xa : héparine (UI/mL) et anticoagulants directs (ng/mL) ne partagent jamais une ligne. L'unité vient de la colonne
// Unité, sinon du nom (« Activité anti-Xa apixaban »)
function cleAntiXa(nom, unit) {
  const n = normBasic(nom);
  if (!/^(activite )?anti-?xa\b/.test(n)) return "";
  const u = normBasic(unit).replace(/\s/g, "");
  if (u === "ng/ml" || /apixaban|rivaroxaban|ng\/ml/.test(n)) return "antixa::ng/ml";
  if (u === "ui/ml" || /heparine|hbpm|hnf|ui\/ml/.test(n)) return "antixa::ui/ml";
  return "antixa";
}

const UNITES_USUELLES = { b12: "pmol/l", b9: "nmol/l" };

function cleExamen(rawName, unit = "") {
  const withoutEmoji = cleanText(rawName).replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").trim();
  const xa = cleAntiXa(withoutEmoji, unit);
  if (xa) return xa;
  const mPar = withoutEmoji.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  const baseRaw = mPar ? mPar[1].trim() : withoutEmoji;
  const parRaw = mPar ? mPar[2].trim() : "";
  const baseKey = cleAlpha(baseRaw);
  const canon = ALIAS_CLE.get(baseKey) || baseKey;
  if (!parRaw) return canon;
  const parNorm = normBasic(parRaw).replace(/\s/g, "").replace(/µ/g, "u");
  // Garder les variantes d'unité distinctes (ex. Glycémie (mmol/L) ≠ Glycémie)
  // « B12 (pmol/L) » et « B12 » : la même ligne, c'est l'unité usuelle
  if (UNITES_USUELLES[canon] === parNorm) return canon;
  if (/^(%|pg\/ml|nmol\/l|mmol\/l|g\/l|mg\/l|ug\/l|pmol\/l|ng\/ml|ng\/l|ui\/l|u\/l|g\/dl|giga\/l|tera\/l)$/.test(parNorm)) {
    return `${canon}::${parNorm}`;
  }
  return canon;
}

function parseDateCol(header, fallbackYear) {
  const txt = cleanText(header);
  const m = txt.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  let y = fallbackYear;
  if (m[3]) y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const pad = (n) => String(n).padStart(2, "0");
  return { key: `${y}-${pad(mo)}-${pad(d)}`, sortNum: y * 10000 + mo * 100 + d, y, mo, d };
}

// Dates des en-têtes, de droite à gauche. Sans année écrite : la plus proche de la voisine de droite, sans dépasser la
// semaine qui vient (colonne préparée d'avance). Le 1er janvier, « 30/12 » reste ainsi au mois dernier.
function daterColonnes(headers, aujourdhui = new Date()) {
  const max = new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate() + 7);
  const out = headers.map(() => null);
  let voisine = null;
  for (let i = headers.length - 1; i >= 0; i--) {
    const an0 = (voisine || aujourdhui).getFullYear();
    const p = parseDateCol(headers[i], an0);
    if (!p) continue;
    if (/\d{1,2}\/\d{1,2}\/\d{2,4}/.test(cleanText(headers[i]))) {
      out[i] = p;
      voisine = new Date(p.y, p.mo - 1, p.d);
      continue;
    }
    const ref = voisine || aujourdhui;
    const an = [an0 - 1, an0, an0 + 1]
      .filter((y) => new Date(y, p.mo - 1, p.d) <= max)
      .sort((x, y) => Math.abs(new Date(x, p.mo - 1, p.d) - ref) - Math.abs(new Date(y, p.mo - 1, p.d) - ref))[0];
    out[i] = parseDateCol(headers[i], an);
    voisine = new Date(an, p.mo - 1, p.d);
  }
  return out;
}

function estSablier(val) {
  const t = cleanText(val);
  if (!t) return false;
  if (/^[⏳⌛]/.test(t)) return true;
  const n = normBasic(t);
  return /^\(?\s*(en\s*cours|demandee?s?)\b/.test(n);
}

function estVide(val) {
  const t = cleanText(val);
  return !t || t === "^" || t === "<" || t === "-";
}

function normVal(val) {
  return normBasic(val).replace(/,/g, ".").replace(/\s+/g, " ").trim();
}

function parseExamTables(mdText, aujourdhui = new Date()) {
  const nl = mdText.includes("\r\n") ? "\r\n" : "\n";
  const lines = mdText.split(/\r?\n/);
  const tables = [];
  let i = 0;

  while (i < lines.length) {
    if (!/^\s*\|/.test(lines[i])) {
      i++;
      continue;
    }
    const startLine = i;
    while (i < lines.length && /^\s*\|/.test(lines[i])) i++;
    const endLine = i; // exclusif
    if (endLine - startLine < 2) continue;
    const headers = splitMdRow(lines[startLine]);
    const examIdx = headers.findIndex((c) => cleanText(c) === "Examen");
    if (examIdx < 0) continue;

    const unitIdx = headers.findIndex((c, idx) => idx > examIdx && isColUnite(c));
    const sepLine = SEP_RE.test(lines[startLine + 1]) ? lines[startLine + 1] : null;
    const sepCells = sepLine ? splitMdRow(sepLine) : headers.map(() => "---");
    const bodyStart = sepLine ? startLine + 2 : startLine + 1;

    const dates = daterColonnes(headers, aujourdhui);
    const dateCols = [];
    for (let col = examIdx + 1; col < headers.length; col++) {
      if (col === unitIdx) continue;
      dateCols.push({
        idx: col,
        header: headers[col],
        date: dates[col],
      });
    }

    const rows = [];
    let currentCat = "";
    for (let r = bodyStart; r < endLine; r++) {
      const cells = splitMdRow(lines[r]);
      while (cells.length < headers.length) cells.push("");
      let cat = currentCat;
      let ownBtn = false;
      if (examIdx > 0) {
        const before = cells.slice(0, examIdx).join(" ");
        const btnMatch = before.match(EXAM_BTN_RE);
        if (btnMatch) {
          ownBtn = true;
          const emo = (btnMatch[1].match(EMOJI_ANY) || [, ""])[1];
          cat = stripEmojiVar(emo);
        } else if (!before.trim().startsWith("^")) {
          const emo = (cleanText(before).match(EMOJI_ANY) || [, ""])[1];
          if (emo) cat = stripEmojiVar(emo);
        }
      }
      const rawExam = cells[examIdx] || "";
      const cleanExam = cleanText(rawExam);
      const emoInline = (cleanExam.match(EMOJI_START) || [, ""])[1];
      if (emoInline) cat = stripEmojiVar(emoInline);
      if (cat) currentCat = cat;

      const nameOnly = cleanExam.replace(EMOJI_START, "").trim();
      const unit = unitIdx >= 0 ? cleanText(cells[unitIdx]) : "";
      const key = nameOnly ? cleExamen(nameOnly, unit) : "";

      rows.push({
        line: lines[r],
        cells,
        cat: nameOnly ? cat : "",
        ownBtn,
        name: nameOnly,
        key,
        unit,
      });
    }

    tables.push({
      nl,
      lines,
      startLine,
      endLine,
      headers,
      sepCells,
      examIdx,
      unitIdx,
      dateCols,
      rows,
    });
  }

  return tables;
}

function detectAscending(dateCols) {
  const nums = dateCols.map((c) => c.date?.sortNum).filter((n) => typeof n === "number");
  if (nums.length < 2) return true;
  let asc = 0;
  let desc = 0;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] > nums[i - 1]) asc++;
    else if (nums[i] < nums[i - 1]) desc++;
  }
  return asc >= desc;
}

function formatDateHeaderForTarget(srcCol, targetAscending, fallbackYear) {
  if (!srcCol.date) return srcCol.header;
  const { d, mo, y } = srcCol.date;
  const pad = (n) => String(n).padStart(2, "0");
  return y === fallbackYear ? `${pad(d)}/${pad(mo)}` : `${pad(d)}/${pad(mo)}/${String(y).slice(-2)}`;
}

function parseNombreStrict(val) {
  const m = cleanText(val).match(/^([<>≤≥]?)\s*(-?\d+(?:[.,]\d+)?)$/);
  if (!m) return null;
  const numStr = m[2].replace(",", ".");
  const dec = (numStr.split(".")[1] || "").length;
  return { cmp: m[1], val: Number(numStr), dec };
}

function estEgalArrondi(tStr, sStr) {
  const t = parseNombreStrict(tStr);
  const s = parseNombreStrict(sStr);
  if (!t || !s || t.cmp !== s.cmp) return "";
  if (t.val === s.val) return "same";
  // Source moins précise mais égale à la cible arrondie -> appliquer l'arrondi source
  if (s.dec < t.dec) {
    const f = Math.pow(10, s.dec);
    if (Math.round(t.val * f) / f === s.val) return "source_rounded";
  }
  // Cible déjà arrondie et source plus précise -> garder la cible arrondie sans conflit
  if (t.dec < s.dec) {
    const f = Math.pow(10, t.dec);
    if (Math.round(s.val * f) / f === t.val) return "target_rounded";
  }
  return "";
}

function mergeCellsValue(tgtVal, srcVal) {
  const tEmpty = estVide(tgtVal);
  const sEmpty = estVide(srcVal);
  if (sEmpty) return { value: tgtVal, action: "none" };
  if (tEmpty) return { value: srcVal, action: "added" };
  const tWait = estSablier(tgtVal);
  const sWait = estSablier(srcVal);
  // Sablier nu, puis résultat partiel (« ⏳ Aspect : … ») : prendre le partiel
  if (tWait && sWait && /^[⏳⌛]\uFE0F?$/.test(cleanText(tgtVal)) && cleanText(srcVal).length > 2 && /^[⏳⌛]/.test(cleanText(srcVal)))
    return { value: srcVal, action: "replaced_hourglass" };
  if (tWait && sWait) return { value: tgtVal, action: "duplicate" };
  if (tWait && !sWait) return { value: srcVal, action: "replaced_hourglass" };
  if (sWait && !tWait) return { value: tgtVal, action: "kept_real" };
  if (normVal(tgtVal) === normVal(srcVal)) return { value: tgtVal, action: "duplicate" };
  const arr = estEgalArrondi(tgtVal, srcVal);
  if (arr === "same" || arr === "target_rounded") return { value: tgtVal, action: "duplicate" };
  if (arr === "source_rounded") return { value: srcVal, action: "rounded_update" };
  return { value: tgtVal, action: "conflict" };
}

function computeMerge(targetMd, targetTableIdx, sourceMd, sourceTableIdx = 0, aujourdhui = new Date()) {
  const fallbackYear = aujourdhui.getFullYear();
  const targetTables = parseExamTables(targetMd, aujourdhui);
  const sourceTables = parseExamTables(sourceMd, aujourdhui);
  const tgt = targetTables[targetTableIdx];
  const src = sourceTables[sourceTableIdx];
  if (!tgt) throw new Error("Tableau de biologie cible introuvable");
  if (!src) throw new Error("Tableau de biologie source introuvable");

  // Cloner l'état du tableau cible
  const headers = [...tgt.headers];
  const sepCells = [...tgt.sepCells];
  const colMeta = tgt.dateCols.map((c) => ({ ...c }));
  const rows = tgt.rows.map((r) => ({
    ...r,
    cells: [...r.cells],
  }));

  const rowIdxByKey = new Map();
  rows.forEach((r, idx) => {
    if (r.key && !rowIdxByKey.has(r.key)) rowIdxByKey.set(r.key, idx);
  });

  const stats = {
    addedCols: [],
    addedRows: [],
    addedValues: 0,
    replacedHourglasses: 0,
    roundedUpdates: 0,
    duplicatesSkipped: 0,
    conflicts: [],
  };

  // Correspondance des colonnes de dates (gère les colonnes multiples du même jour)
  const usedTargetColIdxs = new Set();
  const colMap = new Map(); // srcCol.idx -> targetColIdx
  const ascending = detectAscending(tgt.dateCols);

  const canShareCol = (srcCol, tgtColIdx) => {
    for (const sRow of src.rows) {
      if (!sRow.key || !rowIdxByKey.has(sRow.key)) continue;
      const tRow = rows[rowIdxByKey.get(sRow.key)];
      const res = mergeCellsValue(tRow.cells[tgtColIdx] || "", sRow.cells[srcCol.idx] || "");
      if (res.action === "conflict") return false;
    }
    return true;
  };

  for (const sCol of src.dateCols) {
    let matchedColIdx = -1;
    if (sCol.date) {
      // 1. D'abord une colonne libre de la même date
      const exactFree = colMeta.find((c) => c.date && c.date.key === sCol.date.key && !usedTargetColIdxs.has(c.idx));
      if (exactFree) {
        matchedColIdx = exactFree.idx;
        usedTargetColIdxs.add(matchedColIdx);
      } else {
        // 2. Sinon une colonne déjà utilisée de la même date si aucune vraie valeur ne rentre en conflit
        const sameDay = colMeta.find((c) => c.date && c.date.key === sCol.date.key && canShareCol(sCol, c.idx));
        if (sameDay) matchedColIdx = sameDay.idx;
      }
    } else {
      const sameHeader = colMeta.find((c) => normBasic(c.header) === normBasic(sCol.header));
      if (sameHeader) matchedColIdx = sameHeader.idx;
    }

    if (matchedColIdx >= 0) {
      colMap.set(sCol.idx, matchedColIdx);
      continue;
    }

    // Ajouter une nouvelle colonne dans l'ordre chronologique du tableau cible
    const newHeader = formatDateHeaderForTarget(sCol, ascending, fallbackYear);
    let insertAt = headers.length;
    if (sCol.date) {
      for (const c of colMeta) {
        if (!c.date) continue;
        const goesBefore = ascending ? sCol.date.sortNum < c.date.sortNum : sCol.date.sortNum > c.date.sortNum;
        if (goesBefore) {
          insertAt = c.idx;
          break;
        }
      }
    }
    headers.splice(insertAt, 0, newHeader);
    sepCells.splice(insertAt, 0, "---");
    for (const r of rows) r.cells.splice(insertAt, 0, "");
    for (const c of colMeta) if (c.idx >= insertAt) c.idx++;
    for (const [k, v] of colMap.entries()) if (v >= insertAt) colMap.set(k, v + 1);
    const updatedUsed = new Set();
    for (const idx of usedTargetColIdxs) updatedUsed.add(idx >= insertAt ? idx + 1 : idx);
    usedTargetColIdxs.clear();
    for (const idx of updatedUsed) usedTargetColIdxs.add(idx);
    colMeta.push({ idx: insertAt, header: newHeader, date: sCol.date });
    colMeta.sort((a, b) => a.idx - b.idx);
    usedTargetColIdxs.add(insertAt);
    colMap.set(sCol.idx, insertAt);
    stats.addedCols.push(newHeader);
  }

  // Fusionner les lignes source dans les lignes cible
  for (const sRow of src.rows) {
    if (!sRow.key) continue;
    const hasUsefulSrc = src.dateCols.some((c) => !estVide(sRow.cells[c.idx]));
    if (!hasUsefulSrc) continue;

    if (rowIdxByKey.has(sRow.key)) {
      const tRow = rows[rowIdxByKey.get(sRow.key)];
      if (tgt.unitIdx >= 0 && estVide(tRow.cells[tgt.unitIdx]) && sRow.unit) {
        tRow.cells[tgt.unitIdx] = sRow.unit;
      }
      for (const sCol of src.dateCols) {
        const tIdx = colMap.get(sCol.idx);
        const sVal = sRow.cells[sCol.idx] || "";
        const tVal = tRow.cells[tIdx] || "";
        const res = mergeCellsValue(tVal, sVal);
        if (res.action === "added") {
          tRow.cells[tIdx] = res.value;
          stats.addedValues++;
        } else if (res.action === "replaced_hourglass") {
          tRow.cells[tIdx] = res.value;
          stats.replacedHourglasses++;
        } else if (res.action === "rounded_update") {
          tRow.cells[tIdx] = res.value;
          stats.roundedUpdates++;
        } else if (res.action === "duplicate") {
          stats.duplicatesSkipped++;
        } else if (res.action === "conflict") {
          stats.conflicts.push({
            exam: tRow.name || sRow.name,
            col: headers[tIdx],
            targetVal: tVal,
            sourceVal: sVal,
          });
        }
      }
      continue;
    }

    // Nouvelle ligne d'examen : insérer à la fin de sa catégorie (même émoji)
    const cells = new Array(headers.length).fill("");
    const emoji = (sRow.cat || "").replace(/^☣$/, "☣️");
    // Sans colonne Unité dans la fiche, l'anti-Xa garde son unité dans son nom
    const nom = tgt.unitIdx < 0 && sRow.unit && /^antixa::/.test(sRow.key) && !sRow.name.includes("(") ? `${sRow.name} (${sRow.unit})` : sRow.name;
    let lastSameCat = -1;
    for (let idx = 0; idx < rows.length; idx++) {
      if (emoji && stripEmojiVar(rows[idx].cat) === stripEmojiVar(emoji)) lastSameCat = idx;
    }
    if (tgt.examIdx > 0) {
      cells[0] =
        lastSameCat >= 0
          ? "^"
          : `<button class="exam-emoji-inline-picker" data-exam-emoji-picker>${emoji}</button>`;
      cells[tgt.examIdx] = nom;
    } else {
      cells[tgt.examIdx] = emoji ? `${emoji} ${nom}` : nom;
    }
    if (tgt.unitIdx >= 0) cells[tgt.unitIdx] = sRow.unit || "";

    for (const sCol of src.dateCols) {
      const tIdx = colMap.get(sCol.idx);
      const sVal = sRow.cells[sCol.idx] || "";
      if (!estVide(sVal)) {
        cells[tIdx] = sVal;
        stats.addedValues++;
      }
    }

    const newRow = {
      cells,
      cat: emoji,
      ownBtn: tgt.examIdx > 0 && lastSameCat < 0,
      name: nom,
      key: sRow.key,
      unit: sRow.unit || "",
    };
    const insertRowAt = lastSameCat >= 0 ? lastSameCat + 1 : rows.length;
    rows.splice(insertRowAt, 0, newRow);
    // Décaler les indices mémorisés
    for (const [k, idx] of rowIdxByKey.entries()) {
      if (idx >= insertRowAt) rowIdxByKey.set(k, idx + 1);
    }
    rowIdxByKey.set(newRow.key, insertRowAt);
    stats.addedRows.push(emoji ? `${emoji} ${nom}` : nom);
  }

  // Reconstruire uniquement le bloc du tableau cible
  const formatRow = (arr) => `| ${arr.join(" | ")} |`;
  const rebuilt = [
    formatRow(headers),
    formatRow(sepCells),
    ...rows.map((r) => formatRow(r.cells)),
  ];
  const outLines = [
    ...tgt.lines.slice(0, tgt.startLine),
    ...rebuilt,
    ...tgt.lines.slice(tgt.endLine),
  ];
  return {
    mergedText: outLines.join(tgt.nl),
    stats,
  };
}

// Biologies d'avant l'hospitalisation : seules les colonnes des notes CyberLab antérieures à « J0 » (sinon à la première
// date de la fiche) entrent dans la fiche. sources : textes des notes. Renvoie { texte, dates } (dates = colonnes ajoutées)
const SANS_INTERET_RE = /^(temps de quick|basophiles)$/;
function importerAnciennes(cibleMd, sources, aujourdhui = new Date()) {
  const cible = parseExamTables(cibleMd, aujourdhui)[0];
  if (!cible) return { texte: cibleMd, dates: 0 };
  const entree = cible.dateCols.find((c) => c.date && /^J0\b/i.test(cleanText(c.header)));
  const nums = cible.dateCols.filter((c) => c.date).map((c) => c.date.sortNum);
  const limite = entree ? entree.date.sortNum : nums.length ? Math.min(...nums) : 0;
  let texte = cibleMd;
  let dates = 0;
  for (const source of sources) {
    parseExamTables(source, aujourdhui).forEach((t) => {
      const cles = new Set(parseExamTables(texte, aujourdhui)[0].rows.map((r) => r.key));
      const rows = t.rows.filter((r) => r.key && (cles.has(r.key) || !SANS_INTERET_RE.test(normBasic(r.name))));
      const cols = t.dateCols.filter((c) => c.date && c.date.sortNum < limite && rows.some((r) => !estVide(r.cells[c.idx])));
      if (!cols.length) return;
      const pad = (n) => String(n).padStart(2, "0");
      const ligne = (cells) => "| " + cells.join(" | ") + " |";
      const md = [
        ligne(["Examen", "Unité", ...cols.map(({ date: d }) => pad(d.d) + "/" + pad(d.mo) + "/" + d.y)]),
        ligne(["---", "---", ...cols.map(() => "---")]),
        ...rows.filter((r) => cols.some((c) => !estVide(r.cells[c.idx]))).map((r) => ligne([(r.cat ? r.cat + " " : "") + r.name, r.unit, ...cols.map((c) => r.cells[c.idx] || "")])),
      ].join("\n");
      const m = computeMerge(texte, 0, md, 0, aujourdhui);
      if (!m.stats.addedCols.length && !m.stats.addedValues && !m.stats.replacedHourglasses) return;
      texte = m.mergedText;
      dates += m.stats.addedCols.length || 1;
    });
  }
  return { texte, dates };
}

// Notes CyberLab rangées dans « À classer/<nom de la fiche>/ »
function notesCyberLab(app, path) {
  const nom = path.replace(/^.*\//, "").replace(/\.md$/, "");
  if (path.startsWith("À classer/")) return [];
  return app.vault
    .getMarkdownFiles()
    .filter((f) => /^cyberlab\b/i.test(f.basename) && f.path.normalize("NFC").startsWith(("À classer/" + nom + "/").normalize("NFC")))
    .sort((a, b) => a.basename.localeCompare(b.basename));
}

// Nombre de dates anciennes encore absentes de la fiche
async function compterAnciennes(app, path) {
  const notes = notesCyberLab(app, path);
  const file = app.vault.getAbstractFileByPath(path);
  if (!notes.length || !(file instanceof TFile)) return 0;
  const sources = await Promise.all(notes.map((f) => app.vault.cachedRead(f)));
  return importerAnciennes(await app.vault.cachedRead(file), sources).dates;
}

async function ecrireAnciennes(app, path) {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return 0;
  const sources = await Promise.all(notesCyberLab(app, path).map((f) => app.vault.read(f)));
  let dates = 0;
  await app.vault.process(file, (cur) => {
    const r = importerAnciennes(cur, sources);
    dates = r.dates;
    return r.texte;
  });
  return dates;
}

class SourceBioSuggestModal extends SuggestModal {
  constructor(app, candidates, onChoose) {
    super(app);
    this.candidates = candidates;
    this.onChoose = onChoose;
    this.setPlaceholder("Choisir le tableau de biologie à fusionner dans la note…");
  }

  getSuggestions(query) {
    const q = normBasic(query);
    if (!q) return this.candidates;
    return this.candidates.filter((c) => normBasic(c.label).includes(q) || normBasic(c.file.path).includes(q));
  }

  renderSuggestion(item, el) {
    el.createDiv({ text: item.file.basename, cls: "oh-fusion-title" });
    el.createDiv({ text: item.meta, cls: "oh-fusion-meta" });
  }

  onChooseSuggestion(item) {
    this.onChoose(item);
  }
}

class MergePreviewModal extends Modal {
  constructor(app, targetFile, targetTableIdx, sourceItem, plan, onConfirm) {
    super(app);
    this.targetFile = targetFile;
    this.targetTableIdx = targetTableIdx;
    this.sourceItem = sourceItem;
    this.plan = plan;
    this.onConfirm = onConfirm;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("oh-fusion-modal");
    this.setTitle("Fusionner les tableaux de biologie");

    const { stats } = this.plan;
    contentEl.createEl("p", {
      text: `Source : ${this.sourceItem.file.basename} → Cible : ${this.targetFile.basename}`,
    });

    const summary = contentEl.createEl("ul", { cls: "oh-fusion-summary" });
    summary.createEl("li", { text: `Nouvelles dates ajoutées : ${stats.addedCols.length}${stats.addedCols.length ? " (" + stats.addedCols.join(", ") + ")" : ""}` });
    summary.createEl("li", { text: `Nouvelles lignes d'examen : ${stats.addedRows.length}` });
    summary.createEl("li", { text: `Valeurs ajoutées : ${stats.addedValues}` });
    summary.createEl("li", { text: `Sabliers remplacés par une valeur : ${stats.replacedHourglasses}` });
    summary.createEl("li", { text: `Arrondis mis à jour : ${stats.roundedUpdates}` });
    summary.createEl("li", { text: `Doublons ignorés : ${stats.duplicatesSkipped}` });
    if (stats.conflicts.length) {
      summary.createEl("li", {
        text: `Conflits conservés sur la cible : ${stats.conflicts.length}`,
        cls: "oh-fusion-warn",
      });
      const list = contentEl.createEl("ul", { cls: "oh-fusion-conflicts" });
      for (const c of stats.conflicts.slice(0, 10)) {
        list.createEl("li", {
          text: `${c.exam} (${c.col}) : gardé « ${c.targetVal} » (source : « ${c.sourceVal} »)`,
        });
      }
      if (stats.conflicts.length > 10) {
        list.createEl("li", { text: `… et ${stats.conflicts.length - 10} autre(s)` });
      }
    }

    const noChanges = !stats.addedCols.length && !stats.addedRows.length && !stats.addedValues && !stats.replacedHourglasses && !stats.roundedUpdates;
    if (noChanges) {
      contentEl.createEl("p", { text: "Aucune nouvelle donnée à ajouter (tout est déjà présent)." });
    }

    let trashSource = false;
    if (this.sourceItem.file.path !== this.targetFile.path) {
      const lbl = contentEl.createEl("label", { cls: "oh-fusion-trash" });
      const cb = lbl.createEl("input", { type: "checkbox" });
      cb.onchange = () => { trashSource = cb.checked; };
      lbl.createSpan({ text: ` Mettre « ${this.sourceItem.file.basename} » à la corbeille après la fusion` });
    }

    const actions = contentEl.createDiv({ cls: "oh-fusion-actions" });
    const cancel = actions.createEl("button", { text: "Annuler" });
    cancel.onclick = () => this.close();
    const ok = actions.createEl("button", { text: "Fusionner", cls: "mod-cta" });
    ok.disabled = noChanges;
    ok.onclick = async () => {
      ok.disabled = true;
      try {
        await this.onConfirm(trashSource);
        this.close();
      } catch (err) {
        ok.disabled = false;
        new Notice(`Fusion impossible : ${err?.message || err}`, 6000);
      }
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}

class FusionBioPlugin extends Plugin {
  onload() {
    this.registerDomEvent(window, "outils-hospit-fusionner-bio", (e) => {
      const { path, tableIndex } = e.detail || {};
      if (!path) return;
      const target = this.app.vault.getAbstractFileByPath(path);
      if (target instanceof TFile) this.openMergeFlow(target, Number(tableIndex) || 0);
    });

    this.addCommand({
      id: "fusionner-tableau-bio",
      name: "Biologie : fusionner un autre tableau dans la note active",
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!(f instanceof TFile) || f.extension !== "md") return false;
        if (!checking) this.openMergeFlow(f, 0);
        return true;
      },
    });
  }

  async openMergeFlow(targetFile, targetTableIdx) {
    try {
      const targetOriginal = await this.app.vault.read(targetFile);
      const targetTables = parseExamTables(targetOriginal);
      if (!targetTables[targetTableIdx]) {
        new Notice("Aucun tableau de biologie trouvé dans cette note.", 4000);
        return;
      }

      const mdFiles = this.app.vault
        .getMarkdownFiles()
        .filter((f) => f.path !== targetFile.path)
        .sort((a, b) => {
          const aCyber = /^cyberlab\b/i.test(a.basename) ? 0 : 1;
          const bCyber = /^cyberlab\b/i.test(b.basename) ? 0 : 1;
          if (aCyber !== bCyber) return aCyber - bCyber;
          return (b.stat?.mtime || 0) - (a.stat?.mtime || 0);
        });

      const candidates = [];
      for (const file of mdFiles) {
        const content = await this.app.vault.cachedRead(file);
        if (!content.includes("Examen")) continue;
        const tables = parseExamTables(content);
        tables.forEach((t, idx) => {
          const nObs = t.rows.filter((r) => r.key).length;
          if (!nObs) return;
          const dossier = file.parent && file.parent.path !== "/" ? `${file.parent.path} · ` : "";
          candidates.push({
            file,
            tableIndex: idx,
            label: `${file.basename} ${file.path}`,
            meta: `${dossier}${t.dateCols.length} date(s), ${nObs} examens${tables.length > 1 ? ` · tableau ${idx + 1}` : ""}`,
          });
        });
      }

      if (!candidates.length) {
        new Notice("Aucun autre tableau de biologie trouvé dans le coffre.", 4000);
        return;
      }

      new SourceBioSuggestModal(this.app, candidates, async (sourceItem) => {
        try {
          const sourceOriginal = await this.app.vault.read(sourceItem.file);
          const freshTarget = await this.app.vault.read(targetFile);
          const plan = computeMerge(freshTarget, targetTableIdx, sourceOriginal, sourceItem.tableIndex);

          new MergePreviewModal(
            this.app,
            targetFile,
            targetTableIdx,
            sourceItem,
            plan,
            async (trashSource) => {
              const nowTarget = await this.app.vault.read(targetFile);
              if (nowTarget !== freshTarget) {
                throw new Error("La note cible a changé entre-temps. Relance la fusion.");
              }
              const nowSource = await this.app.vault.read(sourceItem.file);
              if (nowSource !== sourceOriginal) {
                throw new Error("La note source a changé entre-temps. Relance la fusion.");
              }
              await this.app.vault.process(targetFile, (cur) => {
                if (cur !== freshTarget) throw new Error("La note cible a changé entre-temps.");
                return plan.mergedText;
              });
              const check = await this.app.vault.read(targetFile);
              if (check !== plan.mergedText) {
                throw new Error("Vérification d'écriture échouée");
              }
              if (trashSource) {
                if (this.app.fileManager?.trashFile) await this.app.fileManager.trashFile(sourceItem.file);
                else await this.app.vault.trash(sourceItem.file, false);
              }
              const { stats } = plan;
              new Notice(
                `Fusion OK : +${stats.addedRows.length} ligne(s), +${stats.addedValues} valeur(s), ${stats.replacedHourglasses} ⏳ remplacé(s), ${stats.roundedUpdates} arrondi(s), ${stats.duplicatesSkipped} doublon(s) ignoré(s)`,
                5000
              );
            }
          ).open();
        } catch (err) {
          new Notice(`Erreur de fusion : ${err?.message || err}`, 6000);
        }
      }).open();
    } catch (err) {
      new Notice(`Erreur : ${err?.message || err}`, 5000);
    }
  }
}

FusionBioPlugin._test = {
  daterColonnes,
  importerAnciennes,
  compterAnciennes,
  ecrireAnciennes,
  cleExamen,
  parseDateCol,
  estSablier,
  parseExamTables,
  mergeCellsValue,
  computeMerge,
};

module.exports = FusionBioPlugin;
