const { Notice, Plugin, TFile, TFolder, normalizePath } = require("obsidian");

// Convertit localement un export HTML CyberLab (page rendue 6 tables .rcTable ou code source brut 1 table .rcTable)
// en note Markdown anonymisée (liste blanche stricte), avec dates + heures exactes et unités, sans bornes.
// Déplace ensuite le fichier source (.html/.htm/.txt) et son dossier compagnon éventuel <nom>_files/ vers la corbeille Obsidian.

const INVISIBLES = /[\u200b\u200c\u200d\ufeff]/g;
const EXTENSIONS_SOURCE = new Set(["html", "htm", "txt"]);
const DELAI_CREATION_MS = 1500;

const DISCIPLINES_EXCLUES = [
  "documents",
  "cr patient",
  "non conformite",
  "renseignements",
];

const SECTIONS_EXCLUES = [
  "cr patient",
  "non conformite",
  "renseignements",
  "dossier patient",
];

const LIBELLES_EXCLUS = [
  /^compte rendu pdf\b/,
  /^date et heure de debut d['’]examen$/,
  /^preleveur\b/,
  /^tubes? surnumeraires?\b/,
  /^rens\.?\s*analyses?\b/,
  /^renseignements?\b/,
  /^nom de machine$/,
  /^operateur$/,
  /^valeur de reference$/,
  /^reference\b/,
  /^commentaire general\b/,
  /^commentaire biotine$/,
  /^commentaire ckd\s*-?\s*epi\b/,
  // Textes types du laboratoire (normes, méthode, images), sans rien sur le patient
  /^interpretation\s+(irc|dfg|25\s*-?\s*ohd|b12|b9|folates|ferritine|pct|t3l|t4l|tsh|troponine)\b/,
  /^val\.?\s*ref\b/,
  /^recommandations?\b/,
  /^commentaire (calcemie corrigee|antibiogramme)\b/,
  /^osmolarite calculee$/,
  /^analyse image\b/,
  /^graphe\b/,
  /^algorithme\b/,
  /^methode\b/,
  /^type echantillon\b/,
  /^hemogramme$/,
  /^formule leucocytaire$/,
  /^globules rouges$/,
  /^hematies$/,
  /^t\.?[gc]\.?m\.?h\.?$/,
  /^c\.?c\.?m\.?h\.?$/,
  /^volume moyen plaquettaire$/,
  /^vmp$/,
  /^indice de distrib\.?\s*des plaq\.?$/,
  /^idp$/,
  /^erythroblastes\b/,
  /^fraction hrf\b/,
  /^fraction irf\b/,
  /^teneur en hb des reticulocytes\b/,
  /^tca temps patient\b/,
  /^tca temps temoin\b/,
  /^identit/,
  /\bipp\b/,
  /^nom$/,
  /^prenom$/,
  /^telephone$/,
  /^date de naissance$/,
];

// Renseignements qui accompagnent un dosage d'anticoagulant (discipline Coagulation seulement)
const RENS_ANTICOAGULANT_RE = /^(traitement\s*:?|type d['’]hbpm|posologie|heure administration traitement)$/;
// Conclusion écrite sous le tableau plutôt que dans une case
const CONCLUSION_RE = /^cofacteurs? du tp\b/;

const STATUTS_AUTORISES = new Map([
  ["partiel", "partiel"],
  ["final", "final"],
  ["en cours", "en cours"],
]);

const IONO_RE = /^(sodium|potassium|chlore|co2 total|bicarbonates?|hco3|reserve alcaline|trou anionique|calcium|phosphore|magnesium|uree|osmolarite)/;
const GDS_RE = /^(ph|paco2|pao2|pco2|po2|sao2|lactates?)\b/;

// Correspondance entre libellés CyberLab (normalisés) et noms utilisés dans les fiches W / Modèle hospit / Normes biologiques
const ALIAS_LIBELLES = new Map([
  // Hématologie / coagulation
  ["globules blancs", "GB"],
  ["leucocytes", "GB"],
  ["globules rouges", "GR"],
  ["hematies", "GR"],
  ["hemoglobine", "Hb"],
  ["hematocrite", "Hématocrite"],
  ["volume globulaire moyen", "VGM"],
  ["t.g.m.h.", "TCMH"],
  ["t.c.m.h.", "TCMH"],
  ["tgmh", "TCMH"],
  ["tcmh", "TCMH"],
  ["c.c.m.h.", "CCMH"],
  ["ccmh", "CCMH"],
  ["indice de distrib. des gr", "IDGR"],
  ["indice de distribution des globules rouges", "IDGR"],
  ["myelemie neutrophile", "Myélémie"],
  ["plaquettes", "Plaquettes"],
  ["taux de prothrombine", "TP"],
  ["inr", "INR"],
  ["tca ratio patient / temoin", "TCA"],
  ["tca ratio", "TCA"],
  ["taux de fibrinogene", "Fibrinogène"],
  ["fibrinogene", "Fibrinogène"],
  ["d-dimeres", "D-dimères"],
  ["d dimeres", "D-dimères"],
  ["facteur ii", "Facteur II"],
  ["facteur v", "Facteur V"],
  ["facteur vii", "Facteur VII"],
  ["facteur x", "Facteur X"],
  // Ionogramme / rénal
  ["sodium", "Na"],
  ["potassium", "K"],
  ["chlore", "Chlore"],
  ["co2 total", "CO2"],
  ["bicarbonates", "Bicarbonates"],
  ["reserve alcaline", "Bicarbonates"],
  ["trou anionique", "TA"],
  ["calcium", "Calcium"],
  ["calcium ionise", "Ca ionisé"],
  ["calcium ionise sg", "Ca ionisé"],
  ["phosphore", "Phosphore"],
  ["phosphatemie", "Phosphore"],
  ["phosphoremie", "Phosphore"],
  ["magnesium", "Mg"],
  ["magnesium plasmatique", "Mg"],
  ["uree", "Urée"],
  ["creatinine", "Créatinine"],
  ["formule ckdepi", "DFG"],
  ["formule ckd-epi", "DFG"],
  ["dfg ckdepi", "DFG"],
  ["dfg ckd-epi", "DFG"],
  ["osmolalite", "Osmolalité"],
  // Biochimie
  ["proteines", "Protéines"],
  ["proteines totales", "Protéines"],
  ["protidemie", "Protéines"],
  ["albumine", "Albumine"],
  ["albuminemie", "Albumine"],
  ["prealbumine", "Préalbumine"],
  ["bilirubine totale", "Bilirubine"],
  ["asat", "ASAT"],
  ["tgo", "ASAT"],
  ["alat", "ALAT"],
  ["tgp", "ALAT"],
  ["gamma gt", "GGT"],
  ["gamma-gt", "GGT"],
  ["ggt", "GGT"],
  ["phosphatases alcalines", "PAL"],
  ["pal", "PAL"],
  ["lipase", "Lipase"],
  ["lipasemie", "Lipase"],
  ["proteine c reactive", "CRP"],
  ["c reactive protein", "CRP"],
  ["crp", "CRP"],
  ["procalcitonine", "PCT"],
  ["pct", "PCT"],
  ["creatine kinase", "CPK"],
  ["cpk", "CPK"],
  ["lactate deshydrogenase", "LDH"],
  ["ldh", "LDH"],
  ["ferritine", "Ferritine"],
  ["ferritinemie", "Ferritine"],
  ["fer serique", "Fer"],
  ["fer", "Fer"],
  ["transferrine", "Transferrine"],
  ["coefficient de saturation de la transferrine", "CST"],
  ["coefficient de saturation", "CST"],
  ["coef. sat. transferrine", "CST"],
  ["cst", "CST"],
  ["rapport alb/ prot", "Alb/Prot"],
  ["rapport alb/prot", "Alb/Prot"],
  ["pth intacte", "PTH"],
  ["haptoglobine", "Haptoglobine"],
  ["acide urique", "Acide urique"],
  ["uricemie", "Acide urique"],
  ["vitamine b12", "B12"],
  ["folates seriques", "B9"],
  ["folates", "B9"],
  ["vitamine b9", "B9"],
  ["25-oh vitamine d", "Vitamine D"],
  ["25 oh vitamine d", "Vitamine D"],
  ["vitamine d", "Vitamine D"],
  ["tsh", "TSH"],
  ["tsh ultra-sensible", "TSH"],
  ["tsh us", "TSH"],
  ["t4 libre", "T4L"],
  ["t4l", "T4L"],
  ["t3 libre", "T3L"],
  ["t3l", "T3L"],
  ["troponine ic", "Troponine Ic"],
  ["troponine i", "Troponine Ic"],
  ["nt-probnp", "NT-proBNP"],
  ["nt pro bnp", "NT-proBNP"],
  ["bnp", "BNP"],
  ["hba1c", "HbA1c"],
  ["hemoglobine glyquee", "HbA1c"],
  ["cholesterol total", "Cholestérol total"],
  ["cholesterol hdl", "HDL"],
  ["cholesterol ldl", "LDL"],
  ["triglycerides", "Triglycérides"],
  // Gaz du sang
  ["ph", "pH"],
  ["pco2", "PaCO2"],
  ["paco2", "PaCO2"],
  ["po2", "PaO2"],
  ["pao2", "PaO2"],
  ["sao2", "SaO2"],
  ["hco3", "HCO3"],
  ["lactate", "Lactates"],
  ["lactates", "Lactates"],
  // Bactériologie
  ["urines - tube borate", "ECBU"],
  ["hemoculture", "Hémocultures"],
  ["hemocultures", "Hémocultures"],
]);

const FORMULE_COURT = new Map([
  ["polynucleaires neutrophiles", "PNN"],
  ["polynucleaires eosinophiles", "Éosinophiles"],
  ["polynucleaires basophiles", "Basophiles"],
  ["lymphocytes", "Lymphocytes"],
  ["monocytes", "Monocytes"],
  ["reticulocytes", "Réticulocytes"],
]);

const FORMULE_LEUCOCYTAIRE_RE = /^(polynucleaires (neutrophiles|eosinophiles|basophiles)|lymphocytes|monocytes|reticulocytes)$/;

function estPourcentageFormule(label, unit) {
  const n = norm(label);
  const u = norm(unit);
  const mPar = n.match(/^(.*?)\s*\(([^)]*)\)$/);
  const base = mPar ? mPar[1].trim() : n;
  const par = mPar ? mPar[2].trim() : "";
  return FORMULE_LEUCOCYTAIRE_RE.test(base) && (u === "%" || par === "%");
}

function harmoniserLibelle(label, unit) {
  const n = norm(label);
  const u = norm(unit);
  if (ALIAS_LIBELLES.has(n)) return ALIAS_LIBELLES.get(n);

  const mPar = n.match(/^(.*?)\s*\(([^)]*)\)$/);
  const base = mPar ? mPar[1].trim() : n;
  const par = mPar ? mPar[2].trim() : "";

  // « Facteur V (accélérine) » : sans la parenthèse
  if (/^facteur [ivx]+$/.test(base)) return "Facteur " + base.slice(8).toUpperCase();

  // « Activité anti-Xa Héparine (HNF / HBPM) », « … Apixaban » : l'unité les distingue (UI/mL ou ng/mL)
  if (/^activite anti-?xa\b/.test(n)) return "Activité anti-Xa";

  if (FORMULE_COURT.has(base)) {
    const court = FORMULE_COURT.get(base);
    if (u === "%" || par === "%") return `${court} (%)`;
    if (u === "giga/l" || u === "g/l" || par === "g/l" || par === "giga/l") return court;
    return label;
  }

  if (base === "glucose" || base === "glycemie") {
    if (u === "mmol/l" || par === "mmol/l") return "Glycémie (mmol/L)";
    return "Glycémie";
  }

  return label;
}

// DFG : « mL/min/1.73m² » devient « mL/min »
const harmoniserUnite = (unit) => unit.replace(/\s*\/\s*1[.,]73\s*m\s*(?:²|2)/i, "");

// Examens rendus dans deux unités : la ligne « soit » double la première, celle des fiches et des normes
// (B12 pmol/L, B9 nmol/L, PTH ng/L, vitamine D µg/L)
const DOUBLES_UNITES = [
  [/^(vitamine b12|b12|vitamine b9|b9|folates( seriques)?)$/, /^[pn]g\/ml$/],
  [/^pth( intacte)?$/, /^pmol\/l$/],
  [/^(25[ -]oh )?vitamine d$/, /^nmol\/l$/],
];
const estDoubleUnite = (nom, unit) => DOUBLES_UNITES.some(([n, u]) => n.test(norm(nom)) && u.test(norm(unit)));

function norm(s) {
  return String(s || "")
    .replace(INVISIBLES, "")
    .replace(/\u00a0/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cleanText(s) {
  return String(s || "")
    .replace(INVISIBLES, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\r]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function cleanInline(s) {
  return cleanText(s).replace(/\n+/g, " ").replace(/\s+/g, " ").trim();
}

function textWithBreaks(el) {
  if (!el) return "";
  const clone = el.cloneNode(true);
  clone.querySelectorAll("script, style, .rcTooltipColumn, .flags").forEach((n) => n.remove());
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return cleanText(clone.textContent || "");
}

function mdCell(s) {
  return cleanText(s)
    .replace(/\|/g, "\\|")
    .replace(/\n/g, "<br>");
}

function isCyberLabHtml(raw) {
  if (!raw || typeof raw !== "string") return false;
  if (!/<table\b[^>]*class=["'][^"']*\brcTable\b/i.test(raw)) return false;
  return (
    /ResultConsultation/i.test(raw) ||
    /sampleCollectionTime/i.test(raw) ||
    (/\brow-observation\b/i.test(raw) && /\bcolumn-test\b/i.test(raw))
  );
}

function estExcluListe(texte, motifs) {
  const n = norm(texte);
  return !!n && motifs.some((m) => n.includes(m));
}

function estLibelleExclu(libelle) {
  const n = norm(libelle);
  if (!n) return true;
  return LIBELLES_EXCLUS.some((re) => re.test(n));
}

const COAG_RE = /^(tp|inr|tca|temps de quick|taux de prothrombine|fibrinogene|taux de fibrinogene|d-?dimeres?|facteur (ii|v|vii|viii|ix|x|xi|xii)|antithrombine|activite anti-?xa)\b/;
const NFS_LABELS = new Set([
  "GB", "Hb", "Hématocrite", "VGM", "IDGR", "Plaquettes",
  "PNN", "Éosinophiles", "Basophiles", "Lymphocytes", "Monocytes",
  "Myélémie", "Réticulocytes",
]);

function emojiPour(discipline, label) {
  const d = norm(discipline);
  const l = norm(label);
  if (GDS_RE.test(l) || d.includes("gaz du sang")) return "🫁";
  if (d.includes("coagul") || COAG_RE.test(l)) return "🔴";
  if (IONO_RE.test(l)) return "🧂";
  if (d.includes("hemato") || d.includes("cytolog")) return "🩸";
  if (d.includes("bacterio") || d.includes("viro") || d.includes("microbio") || d.includes("mycol") || d.includes("parasit")) return "☣️";
  if (d.includes("immuno")) return "🔬";
  return "🧪";
}

function directRows(table, section) {
  if (!table) return [];
  const rows = [];
  for (const child of table.children) {
    const tag = child.tagName.toLowerCase();
    if (section && tag === section) {
      for (const tr of child.children) {
        if (tr.tagName.toLowerCase() === "tr") rows.push(tr);
      }
    } else if (!section && (tag === "thead" || tag === "tbody" || tag === "tfoot")) {
      for (const tr of child.children) {
        if (tr.tagName.toLowerCase() === "tr") rows.push(tr);
      }
    } else if (!section && tag === "tr") {
      rows.push(child);
    }
  }
  return rows;
}

function directCells(tr) {
  return [...tr.children].filter((c) => {
    const t = c.tagName.toLowerCase();
    return t === "td" || t === "th";
  });
}

function hasClass(el, cls) {
  return !!(el && el.classList && el.classList.contains(cls));
}

function parseOrderHeader(th) {
  const timeEl = th.querySelector(".sampleCollectionTime");
  const rawTime = timeEl ? cleanInline(textWithBreaks(timeEl)) : "";
  const mTime = rawTime.match(/(\d{2}\/\d{2}\/\d{4})(?:\s+(\d{2}:\d{2}))?/);
  let date = "";
  let time = "";
  if (mTime) {
    date = mTime[1];
    time = mTime[2] || "";
  }
  const statusEl = th.querySelector(".status");
  const statusNorm = statusEl ? norm(statusEl.textContent || "") : "";
  const status = STATUTS_AUTORISES.get(statusNorm) || "";
  const label = date || "Date inconnue";
  return { date, time, status, label };
}

function arrondirUnDecimal(val) {
  const m = String(val || "").match(/^([<>≤≥]?\s*-?)(\d+)[.,](\d+)(\s*(?:[▲▼*])?)$/);
  if (!m) return val;
  const rounded = Math.round(Number(`${m[2]}.${m[3]}`) * 10) / 10;
  return `${m[1]}${rounded}${m[4]}`;
}

function arrondirSiDeuxChiffres(val) {
  const m = String(val || "").match(/^([<>≤≥]?\s*-?)(\d{2,})[.,](\d+)(\s*(?:[▲▼*])?)$/);
  if (!m) return val;
  const rounded = Math.round(Number(`${m[2]}.${m[3]}`));
  return `${m[1]}${rounded}${m[4]}`;
}

function normaliserValeur(val, labelFinal) {
  if (!val) return "";
  const n = norm(val);
  if (/^\(?\s*non\s*applicable\s*\)?(?:\s*[▲▼*])?$/.test(n)) return "";
  if (/^\(?\s*en\s*cours\b/.test(n)) return "⏳";
  if (/^\(?\s*demandee?s?\s*\)?(?:\s*[▲▼*])?$/.test(n)) return "⏳";
  if (/^(afficher|non renseignee?s?|na)(?:\s*\*)?$/.test(n) || /^valeurs? de reference\b/.test(n)) return "";
  if (/^negati(f|ve)$/.test(n)) return "➖";
  if (/^positi(f|ve)$/.test(n)) return "➕";
  if (labelFinal === "ECBU" && /^urines?\s*-\s*tube\s*borate\b/.test(n)) return "⏳";
  if (labelFinal === "Hémocultures" && /^hemocultures?\s*-\s*ponction\b/.test(n)) return "⏳";
  if (/^traitement\s*:?$/.test(norm(labelFinal)) && /pas de\s+(?:tt|traitement)\s+anticoagulant/.test(n)) return "";
  if (NFS_LABELS.has(labelFinal)) return arrondirUnDecimal(val);
  return arrondirSiDeuxChiffres(val);
}

function estGlycemieMmol(label, unit) {
  const n = norm(label);
  const u = norm(unit);
  const mPar = n.match(/^(.*?)\s*\(([^)]*)\)$/);
  const base = mPar ? mPar[1].trim() : n;
  const par = mPar ? mPar[2].trim() : "";
  return (base === "glucose" || base === "glycemie") && (u === "mmol/l" || par === "mmol/l");
}
function extractResultCell(td) {
  if (!td) return "";
  const valueTd = td.querySelector("td.value");
  const target = valueTd || td;

  // Ignorer les liens qui pointent explicitement vers un PDF (nom de fichier contenant souvent le numéro de dossier)
  const anchors = [...target.querySelectorAll("a")];
  if (anchors.length > 0 && anchors.every((a) => /\.pdf$/i.test((a.getAttribute("title") || "").trim()) || /\.pdf$/i.test((a.textContent || "").trim()))) {
    return "";
  }

  let val = textWithBreaks(target);
  if (!val) return "";

  let flag = "";
  if (valueTd && valueTd.classList.contains("unknownflag")) flag = "*";
  else if (td.querySelector(".fa-asterisk")) flag = "*";

  return flag ? `${val} ${flag}` : val;
}

function extractLabel(td) {
  if (!td) return "";
  const lbl = td.querySelector("label.description-text");
  if (lbl) return cleanInline(textWithBreaks(lbl));
  const desc = td.querySelector(".description");
  if (desc) return cleanInline(textWithBreaks(desc));
  return cleanInline(textWithBreaks(td));
}

function extractUnit(td) {
  if (!td) return "";
  return cleanInline(textWithBreaks(td));
}

function rowKind(tr) {
  if (hasClass(tr, "row-discipline")) return "discipline";
  if (hasClass(tr, "row-section")) return "section";
  if (hasClass(tr, "row-observation")) return "observation";
  return "";
}

function locateTables(doc) {
  const rcTables = [...doc.querySelectorAll("table.rcTable")];
  if (!rcTables.length) throw new Error("Tableau CyberLab (.rcTable) introuvable");

  // Mode B : code source HTML brut (une seule table complète, ex. 1.txt)
  const unified = rcTables.find((t) => {
    const h = directRows(t, "thead")[0];
    if (!h) return false;
    const cells = directCells(h);
    return cells.some((c) => hasClass(c, "column-test")) && cells.some((c) => hasClass(c, "column-result"));
  });
  if (unified) return { mode: "unified", table: unified };

  // Mode A : page rendue par le navigateur (6 sous-tables synchronisées : test, résultats, bornes/unités)
  const testHead = rcTables.find((t) => {
    const h = directRows(t, "thead")[0];
    return h && directCells(h).some((c) => hasClass(c, "column-test"));
  });
  const testBody = rcTables.find((t) => {
    const rows = directRows(t, "tbody");
    return rows.length > 0 && rows.some((r) => directCells(r).some((c) => hasClass(c, "column-test")));
  });
  const resHead = rcTables.find((t) => {
    const h = directRows(t, "thead")[0];
    return h && directCells(h).some((c) => hasClass(c, "column-result"));
  });
  const resBody = rcTables.find((t) => {
    const rows = directRows(t, "tbody");
    return rows.length > 0 && rows.some((r) => directCells(r).some((c) => hasClass(c, "column-result")));
  });
  const metaHead = rcTables.find((t) => {
    const h = directRows(t, "thead")[0];
    return h && directCells(h).some((c) => hasClass(c, "column-unit") || hasClass(c, "column-norm"));
  });
  const metaBody = rcTables.find((t) => {
    const rows = directRows(t, "tbody");
    return rows.length > 0 && rows.some((r) => directCells(r).some((c) => hasClass(c, "column-unit") || hasClass(c, "column-norm")));
  });

  if (!testBody || !resHead || !resBody) {
    throw new Error("Structure .rcTable non reconnue");
  }
  return { mode: "split", testHead, testBody, resHead, resBody, metaHead, metaBody };
}

function parseCyberLabHtml(raw, opts = {}) {
  const Parser = opts.DOMParser || globalThis.DOMParser;
  if (!Parser) throw new Error("DOMParser indisponible");
  const doc = new Parser().parseFromString(raw, "text/html");
  const layout = locateTables(doc);

  let orders = [];
  let rawEntries = [];

  if (layout.mode === "unified") {
    const headRow = directRows(layout.table, "thead")[0];
    const headCells = directCells(headRow);
    const testIdx = headCells.findIndex((c) => hasClass(c, "column-test"));
    const unitIdx = headCells.findIndex((c) => hasClass(c, "column-unit"));
    const resultIdxs = [];
    headCells.forEach((c, i) => {
      if (hasClass(c, "column-result")) {
        resultIdxs.push(i);
        orders.push(parseOrderHeader(c));
      }
    });
    const bodyRows = directRows(layout.table, "tbody");
    for (const tr of bodyRows) {
      const cells = directCells(tr);
      rawEntries.push({
        kind: rowKind(tr),
        testTd: testIdx >= 0 ? cells[testIdx] : null,
        resultTds: resultIdxs.map((i) => cells[i] || null),
        unitTd: unitIdx >= 0 ? cells[unitIdx] : null,
      });
    }
  } else {
    const resHeadRow = directRows(layout.resHead, "thead")[0];
    orders = directCells(resHeadRow)
      .filter((c) => hasClass(c, "column-result"))
      .map(parseOrderHeader);

    let unitColIdx = -1;
    if (layout.metaHead) {
      const metaHeadRow = directRows(layout.metaHead, "thead")[0];
      if (metaHeadRow) {
        unitColIdx = directCells(metaHeadRow).findIndex((c) => hasClass(c, "column-unit"));
      }
    }

    const testRows = directRows(layout.testBody, "tbody");
    const resRows = directRows(layout.resBody, "tbody");
    const metaRows = layout.metaBody ? directRows(layout.metaBody, "tbody") : [];
    const n = Math.min(testRows.length, resRows.length);

    for (let i = 0; i < n; i++) {
      const trTest = testRows[i];
      const trRes = resRows[i];
      const trMeta = metaRows[i] || null;
      const metaCells = trMeta ? directCells(trMeta) : [];
      const unitTd =
        unitColIdx >= 0 && metaCells[unitColIdx]
          ? metaCells[unitColIdx]
          : metaCells.find((c) => hasClass(c, "column-unit")) || null;
      rawEntries.push({
        kind: rowKind(trTest) || rowKind(trRes),
        testTd: directCells(trTest)[0] || null,
        resultTds: directCells(trRes).slice(0, orders.length),
        unitTd,
      });
    }
  }

  let currentDiscipline = "";
  let currentSection = "";
  let lastKeptLabel = "";
  const observations = [];
  const conclusions = [];

  for (const entry of rawEntries) {
    if (entry.kind === "discipline") {
      currentDiscipline = cleanInline(textWithBreaks(entry.testTd));
      currentSection = "";
      lastKeptLabel = "";
      continue;
    }
    if (entry.kind === "section") {
      const s = cleanInline(textWithBreaks(entry.testTd));
      currentSection = s === "-" ? "" : s;
      continue;
    }
    if (entry.kind !== "observation") continue;
    if (estExcluListe(currentDiscipline, DISCIPLINES_EXCLUES)) continue;
    if (estExcluListe(currentSection, SECTIONS_EXCLUES)) continue;

    let label = extractLabel(entry.testTd);
    if (estLibelleExclu(label)) {
      lastKeptLabel = "";
      continue;
    }

    const unit = harmoniserUnite(extractUnit(entry.unitTd));
    if (norm(label) === "soit" && estDoubleUnite(lastKeptLabel, unit)) continue;
    if (norm(currentDiscipline).includes("coagul") && RENS_ANTICOAGULANT_RE.test(norm(label))) {
      lastKeptLabel = "";
      continue;
    }
    if (CONCLUSION_RE.test(norm(label))) {
      lastKeptLabel = "";
      orders.forEach((o, idx) => {
        const texte = cleanInline(extractResultCell(entry.resultTds[idx]));
        if (texte) conclusions.push({ order: o, texte });
      });
      continue;
    }
    if (norm(label) === "soit" && lastKeptLabel) {
      label = unit ? `${lastKeptLabel} (${unit})` : `${lastKeptLabel} (conv.)`;
    }
    const rawBase = label.replace(/\s*\([^)]*\)$/, "").trim() || label;
    if (estPourcentageFormule(label, unit) || estGlycemieMmol(label, unit)) {
      lastKeptLabel = rawBase;
      continue;
    }
    const labelFinal = harmoniserLibelle(label, unit);

    const values = orders.map((_, idx) => normaliserValeur(extractResultCell(entry.resultTds[idx]), labelFinal));
    if (!values.some(Boolean)) {
      lastKeptLabel = rawBase;
      continue;
    }

    lastKeptLabel = rawBase;
    const emoji = emojiPour(currentDiscipline, label);
    const key = `${emoji}|${norm(labelFinal)}|${norm(unit)}`;
    const existing = observations.find(
      (o) =>
        o._key === key &&
        o.values.every((v, idx) => !v || !values[idx] || v === values[idx])
    );
    if (existing) {
      for (let idx = 0; idx < existing.values.length; idx++) {
        if (!existing.values[idx] && values[idx]) existing.values[idx] = values[idx];
      }
      continue;
    }
    observations.push({
      _key: key,
      discipline: currentDiscipline.split(" - ")[0].trim(),
      section: currentSection,
      label: labelFinal,
      unit,
      values,
      emoji,
    });
  }

  // Retirer les colonnes de prélèvements devenues totalement vides après filtrage (ex. colonne PDF uniquement)
  const keptColIdxs = orders
    .map((_, idx) => idx)
    .filter((idx) => observations.some((o) => !!o.values[idx]))
    // Du plus ancien au plus récent (CyberLab fait l'inverse, y compris à heure égale)
    .reverse()
    .sort((a, b) => orderKey(orders[a]).localeCompare(orderKey(orders[b])));

  const keptOrders = keptColIdxs.map((idx) => orders[idx]);
  const keptObs = observations.map((o) => ({
    discipline: o.discipline,
    section: o.section,
    label: o.label,
    unit: o.unit,
    emoji: o.emoji,
    values: keptColIdxs.map((idx) => o.values[idx]),
  }));

  conclusions.reverse().sort((a, b) => orderKey(a.order).localeCompare(orderKey(b.order)));
  return { orders: keptOrders, observations: keptObs, conclusions, mode: layout.mode };
}

function orderKey(o) {
  const m = (o.date || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return "00000000" + (o.time || "00:00").replace(":", "");
  return `${m[3]}${m[2]}${m[1]}${(o.time || "00:00").replace(":", "")}`;
}

function noteNameFor(data) {
  const latest = [...data.orders].sort((a, b) => orderKey(b).localeCompare(orderKey(a)))[0];
  if (latest && latest.date) {
    const m = latest.date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (m) {
      const heure = latest.time ? " " + latest.time.replace(":", "h") : "";
      return `CyberLab ${m[3]}-${m[2]}-${m[1]}${heure}`;
    }
  }
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `CyberLab ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}h${pad(now.getMinutes())}`;
}

function formaterDateEntete(date, anneeCourante = new Date().getFullYear()) {
  const m = String(date || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return date || "Date inconnue";
  return Number(m[3]) === anneeCourante ? `${m[1]}/${m[2]}` : `${m[1]}/${m[2]}/${m[3].slice(-2)}`;
}

function formatMarkdown(data, anneeCourante) {
  if (!data.orders.length || !data.observations.length) return "";
  const headers = [
    "Examen",
    "Unité",
    ...data.orders.map((o) => (o.date ? formaterDateEntete(o.date, anneeCourante) : o.label)),
  ];
  const sep = headers.map(() => "---");
  const lines = [
    "# 🧪 Biologie CyberLab",
    "",
    `| ${headers.map(mdCell).join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
  ];

  for (const obs of data.observations) {
    const row = [
      `${obs.emoji} ${obs.label}`,
      obs.unit,
      ...obs.values,
    ];
    lines.push(`| ${row.map(mdCell).join(" | ")} |`);
  }

  lines.push(...lignesConclusions((data.conclusions || []).map((c) => [formaterDateEntete(c.order.date, anneeCourante), c.texte])));
  return lines.join("\n") + "\n";
}

// Sous le tableau : une puce par date, [date, texte] du plus ancien au plus récent
const lignesConclusions = (items) =>
  items.length ? ["", "**Cofacteurs du TP**", "", ...items.map(([date, texte]) => `- **${date}** : ${texte.replace(/\s*\*$/, "")}`)] : [];

function companionFilesDir(file) {
  if (!file || !/^(html|htm)$/i.test(file.extension)) return "";
  const parent = file.parent && file.parent.path !== "/" ? `${file.parent.path}/` : "";
  return normalizePath(`${parent}${file.basename}_files`);
}

class CyberLabPlugin extends Plugin {
  onload() {
    this.convertingPaths = new Set();
    this.timers = new Map();

    this.addCommand({
      id: "convertir-cyberlab-actif",
      name: "CyberLab : convertir le fichier actif en Markdown",
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!(f instanceof TFile) || !EXTENSIONS_SOURCE.has(f.extension.toLowerCase())) return false;
        if (!checking) this.convertFile(f, { open: true, warnIfNotCyberLab: true });
        return true;
      },
    });

    this.addCommand({
      id: "convertir-cyberlab-tous",
      name: "CyberLab : convertir tous les exports présents dans le coffre",
      callback: () => this.convertAllInVault(),
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && EXTENSIONS_SOURCE.has(file.extension.toLowerCase())) {
          menu.addItem((item) => {
            item
              .setTitle("CyberLab → Markdown (corbeille source)")
              .setIcon("flask-conical")
              .onClick(() => this.convertFile(file, { open: true, warnIfNotCyberLab: true }));
          });
        }
      })
    );

    // Conversion automatique dès qu'un export CyberLab (.html/.htm/.txt) est déposé dans le coffre
    // « modify » aussi : le navigateur peut créer un fichier vide puis le remplir bien plus tard
    this.registerEvent(this.app.vault.on("create", (file) => this.planifier(file)));
    this.registerEvent(this.app.vault.on("modify", (file) => this.planifier(file)));
  }

  // Attend que la taille du fichier ne bouge plus avant de le convertir ; chaque écriture relance l'attente
  planifier(file) {
    if (!(file instanceof TFile) || !EXTENSIONS_SOURCE.has(file.extension.toLowerCase())) return;
    const path = file.path;
    const avertir =
      this.app.workspace.layoutReady && /^html?$/i.test(file.extension) && !/_(files|fichiers)\//i.test(path);
    const taille = async () => {
      const st = await this.app.vault.adapter.stat(path);
      return st ? st.size : 0;
    };
    const attendre = (avant) => {
      window.clearTimeout(this.timers.get(path));
      const timer = window.setTimeout(async () => {
        try {
          const t = await taille();
          if (this.timers.get(path) !== timer) return;
          if (t && t !== avant) return attendre(t);
          this.timers.delete(path);
          // Encore vide : le prochain « modify » relancera
          if (!t || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) return;
          await this.convertFile(file, { open: true, warnIfNotCyberLab: avertir });
        } catch (err) {
          console.error("[Outils hospit / cyberlab] Attente du fichier :", err);
        }
      }, DELAI_CREATION_MS);
      this.timers.set(path, timer);
    };
    attendre(-1);
  }

  onunload() {
    for (const t of this.timers.values()) window.clearTimeout(t);
    this.timers.clear();
  }

  async convertAllInVault() {
    const candidates = this.app.vault
      .getFiles()
      .filter((f) => EXTENSIONS_SOURCE.has(f.extension.toLowerCase()));
    let converted = 0;
    for (const f of candidates) {
      if (await this.convertFile(f, { open: converted === 0, warnIfNotCyberLab: false })) {
        converted++;
      }
    }
    if (!converted) new Notice("Aucun export CyberLab trouvé dans le coffre.", 4000);
  }

  async resolveTargetPath(file, baseName) {
    const parent = file.parent && file.parent.path !== "/" ? `${file.parent.path}/` : "";
    let candidate = normalizePath(`${parent}${baseName}.md`);
    let i = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = normalizePath(`${parent}${baseName} (${i}).md`);
      i++;
    }
    return candidate;
  }

  async trashSourceAndFiles(file) {
    const filesDir = companionFilesDir(file);

    if (this.app.fileManager && typeof this.app.fileManager.trashFile === "function") {
      await this.app.fileManager.trashFile(file);
    } else {
      await this.app.vault.trash(file, false);
    }

    let dirTrashed = false;
    if (filesDir) {
      const folder = this.app.vault.getAbstractFileByPath(filesDir);
      if (folder instanceof TFolder) {
        await this.app.vault.trash(folder, false);
        dirTrashed = true;
      } else if (
        this.app.vault.adapter &&
        typeof this.app.vault.adapter.exists === "function" &&
        typeof this.app.vault.adapter.trashLocal === "function" &&
        (await this.app.vault.adapter.exists(filesDir))
      ) {
        await this.app.vault.adapter.trashLocal(filesDir);
        dirTrashed = true;
      }
    }
    return dirTrashed;
  }

  async convertFile(file, opts = {}) {
    if (!(file instanceof TFile) || this.convertingPaths.has(file.path)) return false;
    this.convertingPaths.add(file.path);
    try {
      const raw = await this.app.vault.read(file);
      if (!isCyberLabHtml(raw)) {
        if (opts.warnIfNotCyberLab) {
          new Notice(`« ${file.name} » n'est pas un export CyberLab reconnu.`, 4000);
        }
        return false;
      }

      const data = parseCyberLabHtml(raw);
      const md = formatMarkdown(data);
      if (!md) {
        new Notice(`Aucun résultat exploitable dans « ${file.name} » : source conservée.`, 5000);
        return false;
      }

      const targetPath = await this.resolveTargetPath(file, noteNameFor(data));
      const createdFile = await this.app.vault.create(targetPath, md);
      const check = await this.app.vault.read(createdFile);
      if (check !== md) {
        throw new Error("Vérification d'écriture échouée : source conservée");
      }

      const dirTrashed = await this.trashSourceAndFiles(file);
      if (opts.open) {
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(createdFile);
      }
      new Notice(
        `CyberLab converti : ${data.observations.length} examens, ${data.orders.length} prélèvements · source${dirTrashed ? " et dossier _files" : ""} en corbeille`,
        5000
      );
      return true;
    } catch (err) {
      console.error("[Outils hospit / cyberlab] Erreur :", err);
      new Notice(`CyberLab : erreur sur « ${file.name} » — ${err.message || err}`, 6000);
      return false;
    } finally {
      this.convertingPaths.delete(file.path);
    }
  }
}

CyberLabPlugin._test = {
  isCyberLabHtml,
  parseCyberLabHtml,
  formatMarkdown,
  noteNameFor,
  companionFilesDir,
  emojiPour,
  harmoniserLibelle,
  harmoniserUnite,
  estLibelleExclu,
  estDoubleUnite,
  RENS_ANTICOAGULANT_RE,
  CONCLUSION_RE,
  lignesConclusions,
  norm,
  arrondirSiDeuxChiffres,
  arrondirUnDecimal,
  formaterDateEntete,
};

module.exports = CyberLabPlugin;
