const { MarkdownRenderChild, MarkdownView, Menu, Notice, Plugin, TFile, setIcon } = require("obsidian");

// Tableau des examens : boutons de catégorie au-dessus (🧂, 🧪, 🩸…), un clic n'affiche que cette catégorie (la première par défaut).
// Les dates (ligne d'en-tête) et la colonne Examen restent visibles pendant le défilement (voir filtres.css).
// Rien n'est écrit dans la note : le filtre ne vit que dans l'affichage, mémorisé par note le temps de la session.

const EMOJI = /^\s*(\p{Extended_Pictographic}️?)/u;
const DONE = "examFiltreFait";
const MESURE = "examFiltreMesure"; // hauteur et décalage mesurés sur le tableau affiché

// Caractères invisibles laissés dans les cases : Sheets Extended 1.x met « ​ » dans chaque case vide
const INVISIBLES = /[​⁠﻿]/g;
// Texte d'un élément, émojis compris : Obsidian 1.15 avec Sheets Extended 2.x affiche en mode modification les émojis
// comme des images (alt = l'émoji), absentes de textContent
const texteDe = (el) => {
  if (!el) return "";
  if (el.nodeType === 3) return el.data;
  if (el.nodeType !== 1) return "";
  if (el.tagName === "IMG") return el.getAttribute("alt") || "";
  let t = "";
  for (const n of el.childNodes) t += texteDe(n);
  return t;
};
const textOf = (cell) => texteDe(cell).replace(INVISIBLES, "").trim();
const isColUnite = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim() === "unite";
// Ligne d'en-tête : celle du thead, sinon la première ligne qui a des cases (Sheets Extended 1.x met des lignes vides en tête)
const enteteDe = (table) => table.querySelector("thead tr") || [...table.rows].find((r) => r.cells.length) || null;
// Lignes du corps : toutes les lignes hors en-tête, qu'elles soient dans un tbody ou non (Sheets Extended 2.x)
const corpsDe = (table) => {
  const head = enteteDe(table);
  return [...table.rows].filter((r) => r !== head && !(r.parentElement && r.parentElement.tagName === "THEAD"));
};

function isExamTable(table) {
  const head = enteteDe(table);
  return !!head && [...head.children].some((c) => textOf(c) === "Examen");
}

// Coagulation : ces examens ont leur bouton 🔴, même écrits avec 🩸 ou 🧪 dans la note
const COAG_RE = /^(tp|inr|tca|quick|temps de quick|taux de prothrombine|(taux de )?fibrinogene|d-? ?dimeres?|f(ii|v|vii|viii|ix|x|xi|xii)|facteurs? (ii|v|vii|viii|ix|x|xi|xii)|antithrombine|(activite )?anti-?xa|anticoagulant circulant)(?![a-z0-9])/;
const estCoag = (nom) =>
  COAG_RE.test((nom || "").replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim());

// Commentaires des biologies importées (bloc « commentaires-bio » sous le tableau) : ceux de la catégorie affichée,
// et ceux dont la catégorie n'a pas de bouton. etat : { chosen, cats } du tableau, absent tant qu'il n'est pas prêt
function commentairesVisibles(source, etat) {
  return source.split("\n").map((l) => {
    const m = l.trim().match(/^(\p{Extended_Pictographic}\uFE0F?)\s*(.*?) (\([^()]*\)) : (.*)$/u);
    if (!m) return null;
    let cat = m[1].replace(/\uFE0F/g, "");
    if ((cat === "🩸" || cat === "🧪") && estCoag(m[2])) cat = "🔴";
    return { cat, label: m[2], dates: m[3], texte: m[4] };
  }).filter((c) => c && (!etat || !etat.chosen || c.cat === etat.chosen || !etat.cats.includes(c.cat)));
}

// Catégorie de chaque ligne : premier émoji trouvé dans ses cases, sinon celle de la ligne précédente (cases fusionnées).
function categorize(table) {
  const rows = corpsDe(table);
  let current = "";
  const ex = [...enteteDe(table).children].findIndex((c) => textOf(c) === "Examen");
  // Ancien format (colonne d'émojis fusionnée) : une ligne sortie de son bloc décalerait les autres
  const simple = ex === 0 && ![...table.rows].some((tr) => [...tr.cells].some((c) => c.rowSpan > 1));
  return rows.map((tr) => {
    // Ligne avec son propre bouton émoji : elle prend la catégorie du bouton. Bouton vide sur une ligne entièrement vide :
    // nouveau bloc sans catégorie (ces lignes étaient rangées à tort dans la dernière catégorie, ☣️ par exemple) ;
    // bouton vide sur une ligne remplie (« Hémocultures ») : elle garde la catégorie du dessus
    const own = tr.querySelector("button.exam-emoji-inline-picker");
    if (own) {
      const emo = (texteDe(own).match(EMOJI) || [, ""])[1].replace(/️/g, "");
      const vide = [...tr.children].every((c) => c.contains(own) || !textOf(c));
      if (emo || vide) current = emo;
    }
    for (const cell of tr.children) {
      const m = textOf(cell).match(EMOJI);
      if (m) {
        current = m[1].replace(/️/g, "");
        break;
      }
    }
    const coag = simple && (current === "🩸" || current === "🧪") && tr.children[0] && estCoag(textOf(tr.children[0]));
    return { tr, cat: coag ? "🔴" : current };
  });
}

// Fiche avec une colonne « J0 » : rangs des colonnes d'avant l'hospitalisation (cols.hospit = true). Sinon :
// Rangs des colonnes antérieures de plus d'un mois au dernier prélèvement du tableau (fiches et imports CyberLab).
// En-tête sans année : la plus proche de sa voisine de droite, sans dépasser aujourd'hui (passage de décembre à janvier) ;
// dans un import CyberLab, l'année du nom de la note. En-tête sans date (« Sortie réa ») : jamais masqué.
function colonnesAnciennes(table, path, aujourdhui = new Date()) {
  const cols = new Set();
  const head = enteteDe(table);
  if (!head) return cols;
  const n = (path || "").match(/(?:^|\/)CyberLab (\d{4})-\d{2}-\d{2}[^/]*$/);
  const dates = [];
  let voisine = null;
  const cells = [...head.children];
  for (let i = cells.length - 1; i >= 0; i--) {
    const m = textOf(cells[i]).match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[1]) < 1 || Number(m[1]) > 31) continue;
    const le = (an) => new Date(an, Number(m[2]) - 1, Number(m[1]));
    let d;
    if (m[3]) d = le(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]));
    else if (n) d = le(Number(n[1]));
    else {
      const an = (voisine || aujourdhui).getFullYear();
      d = [an - 1, an, an + 1].map(le).filter((x) => x <= new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate() + 7))
        .sort((x, y) => (voisine ? Math.abs(x - voisine) - Math.abs(y - voisine) : y - x))[0];
      voisine = d;
    }
    dates.push([i, d]);
  }
  if (!dates.length) return cols;
  const der = new Date(Math.max(...dates.map(([, d]) => d)));
  const j0 = dates.find(([i]) => /^J0\b/i.test(textOf(cells[i])));
  if (j0) {
    cols.hospit = true;
    for (const [i, d] of dates) if (d < j0[1]) cols.add(i);
    return cols;
  }
  const jourMax = new Date(der.getFullYear(), der.getMonth(), 0).getDate(); // 31/03 → 28/02
  const limite = new Date(der.getFullYear(), der.getMonth() - 1, Math.min(der.getDate(), jourMax));
  for (const [i, d] of dates) if (d < limite) cols.add(i);
  return cols;
}

// Masque les colonnes de dates vides pour la catégorie affichée (ex. une colonne qui n'a qu'une coproculture
// disparaît quand on affiche le ionogramme). En mode modification, une colonne vide dans toutes les catégories
// (colonne du jour tout juste ajoutée par +) reste visible pour permettre la saisie.
// anciennes : colonnes à masquer aussi, avec les lignes qui n'ont de valeur que là, sauf si la catégorie n'a rien d'autre
// ou si montrer est vrai. Renvoie le nombre de colonnes concernées dans la catégorie.
function masquerColonnesVides(table, rows, vide, anciennes = new Set(), montrer = false) {
  const head = enteteDe(table);
  if (!head) return 0;
  const headCells = [...head.children];
  const examIdx = headCells.findIndex((c) => textOf(c) === "Examen");
  if (examIdx < 0) return 0;
  const unitIdx = headCells.findIndex((c, i) => i > examIdx && isColUnite(textOf(c)));
  const full = headCells.length;
  const isSource = !!table.closest(".markdown-source-view");
  const cellAt = (tr, col) => {
    const cells = [...tr.children];
    const missing = full - cells.reduce((n, c) => n + (Number(c.getAttribute("colspan")) || 1), 0);
    let cIdx = Math.max(0, missing);
    for (const c of cells) {
      const span = Number(c.getAttribute("colspan")) || 1;
      if (col >= cIdx && col < cIdx + span) return c;
      cIdx += span;
    }
    return null;
  };
  const hasVisible = new Array(full).fill(false);
  const hasAny = new Array(full).fill(false);
  for (const r of rows) {
    if (r === vide) continue;
    const vis = r.tr.style.display !== "none";
    for (let col = examIdx + 1; col < full; col++) {
      if (col === unitIdx) continue;
      const c = cellAt(r.tr, col);
      const txt = c ? textOf(c) : "";
      if (txt && txt !== "^" && txt !== "<") {
        hasAny[col] = true;
        if (vis) hasVisible[col] = true;
      }
    }
  }
  const hide = new Array(full).fill(false);
  for (let col = examIdx + 1; col < full; col++) {
    if (col === unitIdx) continue;
    hide[col] = !hasVisible[col] && (!isSource || hasAny[col]);
  }
  const dateHide = hide.filter((_, col) => col > examIdx && col !== unitIdx);
  if (dateHide.length && dateHide.every(Boolean)) hide.fill(false);
  const visibles = hide.map((h, col) => (!h && col > examIdx && col !== unitIdx ? col : -1)).filter((col) => col >= 0);
  const vieilles = visibles.filter((col) => anciennes.has(col));
  const nbAnciennes = vieilles.length < visibles.length ? vieilles.length : 0;
  if (nbAnciennes && !montrer) {
    for (const col of vieilles) hide[col] = true;
    // Case d'émoji fusionnée sur plusieurs lignes : en masquer une décalerait les autres, elles restent donc affichées
    const fusion = [...table.rows].some((tr) => [...tr.cells].some((c) => c.rowSpan > 1));
    for (const r of fusion ? [] : rows) {
      if (r === vide || r.tr.style.display === "none") continue;
      const texte = (col) => { const c = cellAt(r.tr, col); return c ? textOf(c) : ""; };
      if (vieilles.some(texte) && !visibles.some((col) => !hide[col] && texte(col))) r.tr.style.display = "none";
    }
  }
  headCells.forEach((c, col) => {
    if (col > examIdx) c.style.display = col === unitIdx || !hide[col] ? "" : "none";
  });
  for (const r of rows) {
    for (let col = examIdx + 1; col < full; col++) {
      const c = cellAt(r.tr, col);
      if (c) c.style.display = col === unitIdx || !hide[col] ? "" : "none";
    }
  }
  // Garder le bouton + sur la dernière colonne date visible
  const plusBtn = head.querySelector(".exam-ajout-colonne");
  if (plusBtn) {
    let lastVis = headCells[full - 1];
    for (let col = full - 1; col > examIdx; col--) {
      if (col !== unitIdx && !hide[col]) { lastVis = headCells[col]; break; }
    }
    if (lastVis && plusBtn.parentElement !== lastVis) lastVis.append(plusBtn);
  }
  return nbAnciennes;
}

// Marque la case Examen de chaque ligne (et la case émoji fusionnée) pour qu'elles restent collées à gauche.
function markLabelCells(table) {
  const head = enteteDe(table);
  const headCells = [...head.children];
  const examIdx = headCells.findIndex((c) => textOf(c) === "Examen");
  headCells.forEach((c, i) => c.classList.toggle("exam-filtre-fixe", i <= examIdx));
  headCells.forEach((c, i) => c.classList.toggle("exam-filtre-label", i === examIdx));
  const full = headCells.length;
  for (const tr of corpsDe(table)) {
    const cells = [...tr.children];
    const missing = full - cells.reduce((n, c) => n + (Number(c.getAttribute("colspan")) || 1), 0);
    const idx = examIdx - Math.max(0, missing);
    cells.forEach((c, i) => {
      c.classList.toggle("exam-filtre-fixe", i <= idx);
      c.classList.toggle("exam-filtre-label", i === idx);
    });
  }
  // Décalage de la colonne Examen = largeur de la colonne émoji
  const first = headCells[0];
  const left = examIdx > 0 && first ? first.getBoundingClientRect().width : 0;
  table.style.setProperty("--exam-filtre-gauche", left + "px");
  elargirLabels(table);
}

// Mode modification : la colonne Examen ne comptait pas l'émoji affiché en image (PC du travail) et le nom débordait
// sur les dates. On mesure le texte et les images de chaque nom affiché, et on élargit la colonne d'autant (jamais réduite)
function elargirLabels(table) {
  if (!table.closest(".markdown-source-view")) return;
  const cells = [...table.querySelectorAll(".exam-filtre-label")].filter((c) => c.offsetParent);
  const tete = cells.find((c) => c.tagName === "TH") || cells[0];
  if (!tete) return;
  let besoin = 0;
  for (const c of cells) {
    const interieur = c.querySelector(".table-cell-wrapper") || c;
    const st = getComputedStyle(interieur);
    const marges = (parseFloat(st.paddingLeft) || 0) + (parseFloat(st.paddingRight) || 0);
    let gauche = Infinity, droite = 0;
    const tw = document.createTreeWalker(c, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n.nodeType === 1 && n.tagName !== "IMG") continue;
      let r;
      if (n.nodeType === 3) {
        if (!n.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        r = range.getBoundingClientRect();
      } else r = n.getBoundingClientRect();
      if (r.width) {
        gauche = Math.min(gauche, r.left);
        droite = Math.max(droite, r.right);
      }
    }
    // Largeur du nom lui-même + marges intérieures : ne dépend pas de l'alignement (en-tête centré)
    if (droite) besoin = Math.max(besoin, droite - gauche + marges);
  }
  if (besoin > tete.getBoundingClientRect().width + 1) tete.style.minWidth = Math.ceil(besoin) + "px";
}

// ---------- Boutons Copier dans les tableaux ----------
// Tableau des jours (1re colonne « Date ») : un bouton par date, qui copie « Sur le plan cardiaque : … », puis « CAT : … ».
// Tableau des examens : un bouton par date d'en-tête, qui copie la biologie du jour, une ligne par catégorie (🧂 seul sur sa ligne).

const NO_EMOJI = /[\p{Extended_Pictographic}️]/gu;
const mdCells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
const isMdSep = (l) => /^\s*\|[\s|:-]+\|\s*$/.test(l);
const plain = (s, br = " ") =>
  (s || "")
    .replace(INVISIBLES, "")
    .replace(/<br\s*\/?>/gi, br)
    .replace(/~~[\s\S]*?~~/g, "")
    .replace(/==|\*\*|__/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a)
    .split(br === "\n" ? "\n" : /\n/)
    .map((x) => x.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join(br === "\n" ? "\n" : " ")
    .trim();
const label = (s) => plain(s).replace(NO_EMOJI, "").trim();
const dateOf = (s) => label(s).replace(/[*_]/g, "").replace(/\s+/g, " ").trim();
// Texte d'une case sans le jour de la semaine ajouté à l'affichage
const texteCase = (cell) => {
  const j = cell.querySelector(":scope > .jour-semaine");
  return j ? (cell.textContent || "").replace(j.textContent, "") : cell.textContent || "";
};
// Jour de la semaine d'une date « jj/mm » (année déduite : une date à plus de 2 mois dans le futur est de l'année d'avant)
const JOURS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
function jourSemaine(txt, aujourdhui = new Date()) {
  const m = (txt || "").match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return "";
  const j = +m[1], mo = +m[2] - 1;
  let an = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : aujourdhui.getFullYear();
  let d = new Date(an, mo, j);
  if (!m[3] && d - aujourdhui > 60 * 864e5) d = new Date(--an, mo, j);
  return d.getDate() === j && d.getMonth() === mo ? JOURS[d.getDay()] : "";
}
const isCat = (name) => /^(CAT|conduite à tenir)\b/i.test(name.replace(/[()]/g, " ").trim());
const lowerFirst = (s) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
// « Sur le plan … » : tournure par colonne quand le nom seul sonne mal ; sinon le nom, minuscule au premier mot (sigles gardés)
const PLAN = { ionogramme: "ionique", tabac: "du tabac", "général": "général" };

// Unités par défaut (normes du labo à venir). Une unité écrite dans le nom de l'examen, « NT-proBNP (ng/L) », passe avant.
const UNITS = {
  na: "mmol/L", k: "mmol/L", cl: "mmol/L", chlore: "mmol/L", bicarbonates: "mmol/L", hco3: "mmol/L", "rés. alcaline": "mmol/L",
  "créatinine": "µmol/L", dfg: "mL/min/1,73 m²", "urée": "mmol/L", mg: "mmol/L", "magnésium": "mmol/L",
  calcium: "mmol/L", "calcémie": "mmol/L", "calcium corrigé": "mmol/L", phosphore: "mmol/L", "phosphorémie": "mmol/L",
  crp: "mg/L", pct: "µg/L", "procalcitonine": "µg/L", bnp: "ng/L", "nt-probnp": "ng/L", troponine: "ng/L", "troponine us": "ng/L",
  "protéines": "g/L", "protidémie": "g/L", albumine: "g/L", "préalbumine": "g/L",
  asat: "UI/L", alat: "UI/L", ggt: "UI/L", pal: "UI/L", lipase: "UI/L", ldh: "UI/L", cpk: "UI/L",
  bilirubine: "µmol/L", "bilirubine totale": "µmol/L", "bilirubine libre": "µmol/L", "bilirubine conjuguée": "µmol/L",
  ferritine: "µg/L", fer: "µmol/L", transferrine: "g/L", cst: "%", haptoglobine: "g/L",
  b9: "nmol/L", "folates": "nmol/L", b12: "pmol/L", "vitamine d": "µg/L", "25-oh vitamine d": "µg/L",
  "glycémie": "g/L", hba1c: "%", "acide urique": "µmol/L", "uricémie": "µmol/L", lactates: "mmol/L",
  tsh: "mUI/L", t4: "pmol/L", "t4l": "pmol/L", psa: "ng/mL", igg: "g/L", iga: "g/L", igm: "g/L",
  "cll k": "mg/L", "cll l": "mg/L", "d-dimères": "ng/mL", "ddimères": "ng/mL", "cholestérol": "g/L", "cholestérol total": "g/L", "cholestérol non-hdl": "g/L", "triglycérides": "g/L", ldl: "g/L", hdl: "g/L",
  hb: "g/dL", "hémoglobine": "g/dL", vgm: "fL", tcmh: "pg", ccmh: "g/dL", ht: "%", "hématocrite": "%",
  gb: "G/L", leucocytes: "G/L", pnn: "G/L", "neutrophiles": "G/L", lymphocytes: "G/L", monocytes: "G/L",
  "éosinophiles": "G/L", "basophiles": "G/L", pne: "G/L", pnb: "G/L", "réticulocytes": "G/L", plaquettes: "G/L",
  tp: "%", fii: "%", fv: "%", fvii: "%", fx: "%", "fibrinogène": "g/L", inr: "", tca: "",
};
const unitOf = (name) => UNITS[name.toLowerCase().trim()] || "";
// La valeur commence par un nombre sans unité collée derrière : l'unité s'insère juste après le nombre (« 62 (2N) » → « 62 UI/L (2N) »)
function withUnit(v, unit) {
  if (!unit) return v;
  const m = v.match(/^([<>≤≥]?\s*\d+(?:[.,]\d+)?)(.*)$/s);
  if (!m || /^\s*(?:[%µ]|[A-Za-z]{1,4}\b|\/)/.test(m[2])) return v;
  return m[1] + " " + unit + m[2];
}

// En-tête du tableau des jours d'hospitalisation : « Date » puis les plans. « Date | Heure » est un relevé de constantes
const enteteJours = (cases) => cases.length > 0 && dateOf(cases[0]) === "Date" && !/^heures?$/i.test(dateOf(cases[1] || ""));

// rang : quand plusieurs lignes portent la même date (jour et soir), 0 pour la première, 1 pour la suivante…
// Plusieurs tableaux de jours dans la note : le premier qui a cette date
function dayText(ls, date, rang = 0) {
  for (let h = 0; h < ls.length; h++) {
    if (!/^\s*\|/.test(ls[h]) || !enteteJours(mdCells(ls[h]))) continue;
    const texte = texteDuJour(ls, h, date, rang);
    if (texte) return texte;
  }
  return "";
}
function texteDuJour(ls, h, date, rang) {
  const head = mdCells(ls[h]).map(label);
  let vues = 0;
  for (let i = h + 1; i < ls.length && /^\s*\|/.test(ls[i]); i++) {
    if (isMdSep(ls[i])) continue;
    const c = mdCells(ls[i]);
    if (!date || dateOf(c[0]) !== date) continue;
    if (vues++ < rang) continue;
    const parts = [];
    let cat = "";
    // Toutes les colonnes présentes, dans l'ordre, quel que soit leur nombre ; cases vides ou manquantes ignorées ; CAT toujours en dernier
    head.forEach((name, j) => {
      if (!j || !c[j]) return;
      if (isCat(name)) {
        // Un tiret par élément, à la ligne ; un élément seul reste sur la ligne de « CAT : »
        const items = plain(c[j], "\n").split(/\n|\s;\s/).map((x) => upperFirst(x.replace(/^[-•]\s+/, "").replace(/[\s.;,]+$/, "").trim())).filter(Boolean);
        if (items.length) cat = items.length > 1 ? "CAT :\n" + items.map((x) => "- " + x).join("\n") : "CAT : " + items[0] + ".";
      } else {
        const v = plain(c[j], "\n"); // retours à la ligne de la case gardés
        if (!v) return;
        // En-tête déjà rédigé « Sur le plan des vertiges » : on ne rajoute pas « Sur le plan »
        const n = name.replace(/^sur\s*le plan\s+/i, "");
        // Colonne « Autre » / « Autres » : son nom seul, « Sur le plan autre » ne veut rien dire
        if (/^autres?$/i.test(n.trim())) return void parts.push(upperFirst(n.trim()) + " : " + lowerFirst(v));
        parts.push(n ? "Sur le plan " + (PLAN[n.toLowerCase()] || lowerFirst(n)) + " : " + lowerFirst(v) : upperFirst(v));
      }
    });
    if (cat) parts.push(cat);
    return parts.join("\n\n");
  }
  return "";
}

function bioText(ls, colIdx) {
  const h = ls.findIndex((l) => /^\s*\|/.test(l) && mdCells(l).some((c) => plain(c) === "Examen"));
  if (h < 0) return "";
  const head = mdCells(ls[h]);
  const ex = head.findIndex((c) => plain(c) === "Examen");
  const groups = new Map();
  const emojiOf = (s) => ((s || "").match(/(\p{Extended_Pictographic})/u) || [, ""])[1];
  let cat = "";
  for (let i = h + 1; i < ls.length && /^\s*\|/.test(ls[i]); i++) {
    if (isMdSep(ls[i])) continue;
    const c = mdCells(ls[i]);
    const raw = plain(c[ex] || "");
    // Catégorie de la ligne : émoji du bouton de la 1re colonne, « ^ » = même catégorie que la ligne du dessus,
    // à défaut l'émoji écrit devant le nom de l'examen (« CRP » sans émoji reste avec 🧪 si sa ligne a le bouton 🧪)
    const before = c.slice(0, ex).join(" ");
    if (!before.trim().startsWith("^")) cat = emojiOf(plain(before)) || emojiOf(raw) || (raw ? cat : "");
    else if (!cat) cat = emojiOf(raw);
    const v = plain(c[colIdx] || "");
    if (!raw || !v || v === "^" || v === "<") continue;
    // Coagulation copiée sur la ligne de l'hématologie (son 🔴, retiré comme une pastille, n'est plus là pour la classer)
    const emo = estCoag(raw) ? "🩸" : cat || emojiOf(raw);
    let name = raw.replace(NO_EMOJI, "").trim();
    let unit = "";
    const m = name.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    if (m) [name, unit] = [m[1], m[2]];
    if (!groups.has(emo)) groups.set(emo, []);
    groups.get(emo).push(`${name} ${withUnit(v, unit || unitOf(name))}`);
  }
  return [...groups.values()].map((g) => g.join(", ")).join("\n");
}

// Traitements (mêmes règles que l'ancien bloc « À copier ») :
// habituel = tableau « Traitement habituel » tel quel ; actuel = médicaments non barrés des deux tableaux.
function traitement(ls, actuel) {
  const h = ls.findIndex((l) => /^#{1,6}\s/.test(l.trim()) && /Traitement/i.test(l));
  if (h < 0) return "";
  const out = [];
  let inHabituel = false;
  for (let i = h + 1; i < ls.length && !/^#{1,6}\s/.test(ls[i].trim()); i++) {
    const l = ls[i];
    if (!/^\s*\|/.test(l)) { inHabituel = false; continue; }
    if (isMdSep(l)) continue;
    const raw = mdCells(l);
    const c0 = raw.map((x) => plain(x));
    if (c0.length > 1 && c0.slice(1).every((x) => x === "<" || x === "^")) { inHabituel = /habituel/i.test(c0[0]); continue; }
    if (c0[0] === "Nom" || (/^Traitement$/i.test(c0[0]) && /^Posologie$/i.test(c0[1] || ""))) continue;
    if (!actuel && !inHabituel) continue;
    const c = actuel
      ? raw.map((x) => plain(x.replace(/<br\s*\/?>/gi, ", ")).replace(/(,\s*)+(?=,)/g, "").replace(/^,\s*|,\s*$/g, ""))
      : raw.map((x) => plain(x.replace(/~~/g, ""), " "));
    c[0] = (c[0] || "").replace(NO_EMOJI, "").replace(/‍/g, "").trim(); // émoji de classe devant le médicament : pas copié
    if (c[0]) out.push(c[1] ? `${c[0]} : ${c[1]}` : c[0]);
  }
  return out.join("\n");
}

// ---------- Parties du tableau des antécédents ----------
// Bouton + dans la 1re case du tableau : menu des parties absentes, insérée à sa place dans cet ordre
// (oncologiques, cardiaques, neurologiques, digestifs, rhumatologiques, les autres spécialités, Autres, chirurgicaux en dernier).
const PARTIES = [
  ["🦀", "Oncologiques"], ["🫀", "Cardiaques"], ["🧠", "Neurologiques"], ["💩", "Digestifs"], ["🦴", "Rhumatologiques"],
  ["🫁", "Pneumologiques"], ["🫙", "Néphro-uro"], ["🎭", "Psychiatriques"],
  ["🍬", "Endocrinologiques"], ["🍰", "Dermatologiques"], ["🩸", "Hématologiques"], ["☣️", "Infectieux"], ["", "Autres"], ["🔪", "Chirurgicaux"],
];
const partieTitre = ([e, n]) => (e ? e + " " + n : n);
// Rang d'une ligne titre dans PARTIES, d'après son texte (« 🫀 Cardiaques » ou ancien « Antécédents cardiaques ») ; -1 si inconnue
function partieRang(line) {
  const t = label(line).toLowerCase().replace(/antécédents/g, "").replace(/[|<*]/g, " ").trim();
  if (/^médicaux/.test(t)) return PARTIES.findIndex(([, n]) => n === "Autres"); // ancien titre « Antécédents médicaux »
  return PARTIES.findIndex(([, n]) => t === n.toLowerCase() || t.split(/\s+/)[0] === n.toLowerCase());
}
const isTitleLine = (l) => {
  if (!/^\s*\|/.test(l) || isMdSep(l)) return false;
  const c = mdCells(l);
  return c.length > 1 && c.slice(1).every((x) => x === "<");
};
const isPartieTitre = (s) => /^Antécédents\b/i.test(s) || PARTIES.some(([, n]) => s.toLowerCase() === n.toLowerCase());

// Texte de la note avec la partie ajoutée, ou null
function ajouterPartie(text, rang) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const h = ls.findIndex((l) => /^#{1,6}\s/.test(l.trim()) && /Antécédents/i.test(l));
  if (h < 0) return null;
  let a = h + 1;
  while (a < ls.length && !/^\s*\|/.test(ls[a])) {
    if (/^#{1,6}\s/.test(ls[a].trim())) return null;
    a++;
  }
  let b = a;
  while (b < ls.length && /^\s*\|/.test(ls[b])) b++;
  if (b === a) return null;
  const titres = [];
  for (let i = a; i < b; i++) if (isTitleLine(ls[i])) titres.push({ i, r: partieRang(ls[i]) });
  if (titres.some((t) => t.r === rang)) return null;
  const cols = mdCells(ls[a]).length;
  const titre = "| **" + partieTitre(PARTIES[rang]) + "** |" + " < |".repeat(cols - 1);
  const vide = "|" + "  |".repeat(cols);
  const suivant = titres.find((t) => t.r > rang);
  if (!suivant) ls.splice(b, 0, titre, vide);
  else if (suivant.i === a) ls.splice(a, 2, titre, ls[a + 1], vide, ls[a]); // nouvelle 1re partie : elle prend l'en-tête
  else ls.splice(suivant.i, 0, titre, vide);
  return ls.join(nl);
}

// ---------- Copie d'une case du tableau des antécédents ----------
// Case de gauche : l'antécédent seul, sans émoji ni date. Case de droite : la date (écrite sous l'antécédent, après un <br>)
// puis le détail : « Depuis 2017. Dysfonction VG sévère »
const texteCopie = (s) =>
  plain(s.replace(/<br\s*\/?>/gi, ", ").replace(/~~|\*/g, "")).replace(NO_EMOJI, "").replace(/\u200d/g, "").replace(/\s+/g, " ").replace(/^[,\s]+|[,\s]+$/g, "");
function antecedentCase(ligne, droite) {
  const c = mdCells(ligne);
  const [nom, ...suite] = (c[0] || "").split(/<br\s*\/?>/i).map(texteCopie);
  if (!droite) return nom || "";
  const date = suite.filter(Boolean).map((d) => d.replace(/^\((.*)\)$/, "$1").trim()).join(", ");
  const detail = c.slice(1).map(texteCopie).filter(Boolean).join(", ");
  if (!date) return detail;
  const debut = date[0].toUpperCase() + date.slice(1);
  return detail ? debut + (/[.?!]$/.test(debut) ? " " : ". ") + detail : debut;
}
// Ligne de la note qui a le même texte que la ligne affichée (gauche, droite) ; à égalité, la plus proche de son rang
function ligneAntecedent(ls, rang, gauche, droite, comparable) {
  const h = ls.findIndex((l) => /^#{1,6}\s/.test(l.trim()) && /Antécédents/i.test(l));
  if (h < 0) return "";
  let best = null;
  let n = -2; // en-tête et séparateur ne comptent pas : la 1re ligne du corps a le rang 0
  for (let i = h + 1; i < ls.length && !/^#{1,6}\s/.test(ls[i].trim()); i++) {
    if (!/^\s*\|/.test(ls[i])) continue;
    const k = n++;
    if (isMdSep(ls[i]) || isTitleLine(ls[i])) continue;
    const c = mdCells(ls[i]);
    if (comparable(c[0]) !== gauche || comparable(c[1]) !== droite) continue;
    if (!best || Math.abs(k - rang) < Math.abs(best.k - rang)) best = { k, l: ls[i] };
  }
  return best ? best.l : "";
}
// Texte affiché d'une case, sans les boutons ajoutés par le module
function texteSansBoutons(cell) {
  if (!cell) return "";
  const c = cell.cloneNode(true);
  c.querySelectorAll("button, .pastille, .pastille-fantome, .table-row-drag-handle, .table-col-drag-handle").forEach((x) => x.remove());
  return c.textContent || "";
}

// Nouvelle colonne de date à droite du tableau des examens (en-tête « jj/mm » du jour), ou null
function ajouterColonne(text, date) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const h = ls.findIndex((l) => /^\s*\|/.test(l) && mdCells(l).some((c) => plain(c) === "Examen"));
  if (h < 0) return null;
  if (mdCells(ls[h]).some((c) => plain(c) === date)) return "!La colonne du " + date + " existe déjà";
  for (let i = h; i < ls.length && /^\s*\|/.test(ls[i]); i++) {
    const cell = i === h ? " " + date + " " : isMdSep(ls[i]) ? " --- " : "  ";
    ls[i] = /\|\s*$/.test(ls[i]) ? ls[i].replace(/\s*$/, "") + cell + "|" : ls[i] + " |" + cell + "|";
  }
  return ls.join(nl);
}

function copyButton(cell, build, app, path, fin = false) {
  if (cell.querySelector(":scope > .tableau-copier")) return;
  const btn = createEl("button", { cls: "tableau-copier clickable-icon", attr: { "aria-label": "Copier", type: "button" } });
  setIcon(btn, "copy");
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Texte de la note affichée autour du bouton (même pas encore enregistré) ; sinon le fichier.
    // Pas « le premier onglet de la note trouvé » : un autre onglet ou une autre fenêtre pouvait donner une version ancienne.
    // getViewData et pas l'éditeur : en mode lecture, l'éditeur caché garde l'ancien texte après une modification
    // venue d'ailleurs (autre PC par Sync, pastille), et la copie donnait une version périmée
    let src = null;
    app.workspace.iterateAllLeaves((leaf) => {
      const v = leaf.view;
      if (src === null && v && v.file && v.file.path === path && v.getViewData && v.containerEl.contains(btn)) src = v.getViewData();
    });
    if (src === null) {
      const file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      src = await app.vault.read(file);
    }
    // Pastilles d'importance (« - [!] », « 🔴 ») retirées : elles ne vont pas dans le texte copié
    const text = build(src.split(/\r?\n/).map((l) => l.replace(/^(\s*(?:>\s*)*[-*+]\s+)\[!\]\s+/, "$1").replace(/\s*🔴/g, "").replace(/<span class="pastille"><\/span>\s*/g, "")));
    if (!text) return void new Notice("Rien à copier");
    // Presse-papiers refusé (fenêtre sans le focus) : l'ancien contenu restait, sans message
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      const ta = document.body.createEl("textarea");
      ta.value = text;
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (!ok) return void new Notice("Copie impossible, réessayer");
    }
    setIcon(btn, "check");
    setTimeout(() => setIcon(btn, "copy"), 1500);
  });
  if (fin) cell.append(btn);
  else cell.prepend(btn);
}

// Boutons d'affichage dans l'en-tête d'un tableau : état commun à toutes les notes, gardé sur ce PC, porté par une
// classe du document (le tableau redessiné retrouve donc aussitôt le bon affichage)
const BASCULES = {
  copies: { cls: "atcd-copies-visibles", icones: ["copy", "copy-x"], noms: ["Afficher les boutons Copier", "Masquer les boutons Copier"] },
  arretes: { cls: "traitements-arretes-masques", icones: ["eye", "eye-off"], noms: ["Masquer les traitements arrêtés", "Afficher les traitements arrêtés"] },
};

// Lignes des traitements arrêtés (barrés) d'un tableau Traitement, masquées ou non par le bouton du titre
// Hauteur du texte et des boutons d'une case (en mode modification, le texte est dans .table-cell-wrapper)
function hauteurContenu(td) {
  const range = td.ownerDocument.createRange();
  let haut = Infinity, bas = -Infinity;
  for (const n of td.childNodes) {
    // Éléments posés par-dessus la case (poignées, pastille fantôme) : hors du texte
    if (n.nodeType === 1 && td.ownerDocument.defaultView.getComputedStyle(n).position === "absolute") continue;
    if (n.nodeType === 1 && n.matches(".table-cell-wrapper")) range.selectNodeContents(n);
    else range.selectNode(n);
    const r = range.getBoundingClientRect();
    if (!r.height) continue;
    haut = Math.min(haut, r.top);
    bas = Math.max(bas, r.bottom);
  }
  return bas > haut ? bas - haut : 0;
}

// Tableau des jours : quand le haut d'une case Date très haute passe sous l'en-tête (défilement du tableau ou de la
// note), la date descend avec la lecture, sans jamais dépasser le bas de sa case. Fait par une marge intérieure en
// haut de la case : rien n'est déplacé dans le tableau, et la hauteur de la ligne ne change pas.
function suivreDates(table, hautNote) {
  const th = table.querySelector("thead th") || table.querySelector("tr > th");
  if (!th) return;
  const limite = Math.max(th.getBoundingClientRect().bottom, hautNote + th.offsetHeight);
  for (const tr of corpsDe(table)) {
    const td = tr.children[0];
    if (!td || td.tagName !== "TD") continue;
    const avant = Number(td.dataset.dateDecale) || 0;
    const r = td.getBoundingClientRect();
    let dec = 0;
    if (r.top < limite && r.bottom > limite) {
      const marge = parseFloat(td.ownerDocument.defaultView.getComputedStyle(td).paddingTop) - avant;
      const libre = r.height - hauteurContenu(td) - 2 * marge - 2;
      dec = Math.round(Math.max(0, Math.min(limite - r.top, libre)));
      if (dec === avant) continue;
      td.style.paddingTop = dec ? marge + dec + "px" : "";
    } else {
      if (!avant) continue;
      td.style.paddingTop = "";
    }
    td.dataset.dateDecale = dec;
  }
}

function marquerArretes(table) {
  const head = enteteDe(table);
  const titre = head && head.children[0] ? label(head.children[0].textContent) : "";
  if (!/^Traitement( habituel| actuel)?$/i.test(titre)) return;
  for (const tr of corpsDe(table)) tr.classList.toggle("traitement-arrete", caseBarree(tr.children[0]));
}

// Première case entièrement barrée : tout son texte (émoji compris) est dans un passage barré
function caseBarree(cell) {
  if (!cell) return false;
  let barre = false;
  const tw = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.data.replace(INVISIBLES, "").trim() || n.parentElement.closest("button")) continue;
    if (!n.parentElement.closest("del, s, strike, .cm-strikethrough")) return false;
    barre = true;
  }
  return barre;
}

module.exports = class ExamFiltresPlugin extends Plugin {
  // Bouton d'affichage (voir BASCULES), posé à droite d'un titre par titres.js
  addBascule(cell, quoi) {
    const b = BASCULES[quoi];
    const cle = "outils-hospit-" + quoi;
    const actif = () => this.app.loadLocalStorage(cle) === "1";
    const montrer = (btn) => {
      btn.ownerDocument.body.classList.toggle(b.cls, actif());
      setIcon(btn, b.icones[actif() ? 1 : 0]);
      btn.setAttribute("aria-label", b.noms[actif() ? 1 : 0]);
    };
    if (cell.querySelector(":scope > .tableau-bascule")) return;
    const btn = createEl("button", { cls: "tableau-bascule clickable-icon", attr: { type: "button", "data-bascule": quoi } });
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.app.saveLocalStorage(cle, actif() ? null : "1");
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.view && leaf.view.containerEl) leaf.view.containerEl.querySelectorAll(`.tableau-bascule[data-bascule="${quoi}"]`).forEach(montrer);
      });
    });
    cell.append(btn);
    montrer(btn);
  }

  onload() {
    this.decharge = false; // passe à true au déchargement : les observateurs de tableaux s'arrêtent
    this.etats = new Map(); // chemin de la note -> { chosen, cats } affichés
    this.commentaires = new Set(); // blocs « commentaires-bio » affichés
    this.registerMarkdownCodeBlockProcessor("commentaires-bio", (source, el, ctx) => {
      const bloc = {
        path: ctx.sourcePath,
        dessiner: () => {
          const liste = commentairesVisibles(source, this.etats.get(ctx.sourcePath));
          el.empty();
          el.style.display = liste.length ? "" : "none";
          if (!liste.length) return;
          const ul = el.createEl("ul");
          for (const c of liste) {
            const li = ul.createEl("li");
            li.createEl("strong", { text: c.label });
            li.append(" " + c.dates + " : " + c.texte);
          }
        },
      };
      const enfant = new MarkdownRenderChild(el);
      enfant.onload = () => this.commentaires.add(bloc);
      enfant.onunload = () => this.commentaires.delete(bloc);
      ctx.addChild(enfant);
      bloc.dessiner();
    });
    this.choix = new Map(); // chemin de la note -> catégorie choisie ("" = tout)
    this.anciennes = new Set(); // notes dont les prélèvements d'avant l'hospitalisation (ou de plus d'un mois) sont affichés
    this.aImporter = new Map(); // chemin de la note -> dates anciennes des notes CyberLab absentes de la fiche
    // Examen ajouté par le bouton + (examens.js) : le filtre passe sur sa catégorie, sinon il restait sur une autre
    // et l'examen ajouté (ou la catégorie créée, ☣️ pour des hémocultures) n'apparaissait pas
    this.appliquers = new Map(); // tableau des examens -> { path, apply }
    this.registerDomEvent(window, "outils-hospit-examen-ajoute", (e) => {
      const { path, emoji } = e.detail || {};
      const cat = (emoji || "").replace(/️/g, "").trim();
      if (!path || !cat) return;
      this.choix.set(path, cat);
      const reappliquer = () => {
        for (const [table, a] of this.appliquers) {
          if (!table.isConnected) this.appliquers.delete(table);
          else if (a.path === path) a.apply();
        }
      };
      reappliquer();
      for (const delai of [100, 400]) setTimeout(reappliquer, delai); // tableau redessiné après l'écriture
    });
    // Tableau des jours : position de défilement par note, gardée pendant que la note est ouverte
    // (le tableau redessiné au clic dans une case ne repart pas en bas) ; oubliée à la réouverture : retour en bas
    this.posJours = new Map();
    // Positions oubliées à l'ouverture d'une autre note : en y revenant, le tableau des jours repart en bas
    this.noteOuverte = null;
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      if (!file || file.path === this.noteOuverte) return;
      this.noteOuverte = file.path;
      for (const k of [...this.posJours.keys()]) if (k.endsWith("|" + file.path)) this.posJours.delete(k);
    }));

    // Passage lecture <-> modification : le tableau devient visible sans que le DOM change
    this.mesures = new WeakMap();
    this.visibilite = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting && this.mesures.has(e.target)) this.mesures.get(e.target)();
    });
    this.register(() => this.visibilite.disconnect());

    this.registerMarkdownPostProcessor((el, ctx) => {
      setTimeout(() => this.scan(el, ctx.sourcePath), 0);
    });

    // Aperçu direct : les tableaux sont rendus par l'éditeur, on les surveille
    let pending = false;
    // Traité avant l'affichage (microtâche) : le tableau redessiné (case sélectionnée, changement de mode)
    // n'apparaît jamais une image avec toutes ses lignes, ce qui faisait sauter la note
    const observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        this.scanWorkspace();
      });
    });
    observer.observe(this.app.workspace.containerEl, { childList: true, subtree: true });
    this.register(() => observer.disconnect());
    this.app.workspace.onLayoutReady(() => this.scanWorkspace());

    // En-tête figé aussi quand c'est la note qui défile : l'en-tête n'est collant que dans le cadre du tableau,
    // il sortait de l'écran avec le haut du tableau. On le décale de la hauteur du tableau passée au-dessus de l'écran.
    let calcul = false;
    const suivreNote = () => {
      if (calcul) return;
      calcul = true;
      requestAnimationFrame(() => {
        calcul = false;
        for (const table of this.app.workspace.containerEl.querySelectorAll("table.tableau-jours, table.exam-filtrable, table.tableau-long")) {
          const cadre = table.closest(".cm-scroller, .markdown-preview-view");
          if (!cadre || !table.offsetParent) continue;
          const t = table.getBoundingClientRect();
          const haut = cadre.getBoundingClientRect().top;
          const entete = table.querySelector("thead") || table.querySelector("tr");
          const max = Math.max(0, table.clientHeight - (entete ? entete.offsetHeight : 0));
          const dec = Math.round(Math.min(Math.max(0, haut - t.top), max)) + "px";
          if (table.style.getPropertyValue("--entete-decalage") !== dec) table.style.setProperty("--entete-decalage", dec);
          if (table.classList.contains("tableau-jours")) suivreDates(table, haut);
          // Mode modification : la colonne Examen (et la case émoji) ne peut pas y être collante (le cadre qui défile
          // de gauche à droite est autour du tableau) ; elle est décalée du défilement horizontal, voir filtres.css
          // Décalage = ce qu'il faut pour amener la colonne au bord gauche visible du cadre qui défile (marge intérieure
          // comprise : le cadre d'Obsidian a 16 px de marge où les dates restaient visibles à gauche des émojis)
          if (table.classList.contains("exam-filtrable") && table.closest(".markdown-source-view")) {
            let cadreX = null;
            for (let el = table; el && !el.matches(".cm-scroller, .workspace-leaf"); el = el.parentElement) {
              if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") { cadreX = el; break; }
            }
            const fixe = table.querySelector(".exam-filtre-fixe");
            let x = 0;
            if (cadreX && fixe) {
              const avant = parseFloat(table.style.getPropertyValue("--exam-defile-x")) || 0;
              const origine = fixe.getBoundingClientRect().left - avant; // position de la colonne sans décalage
              x = Math.max(0, cadreX.getBoundingClientRect().left + cadreX.clientLeft - origine);
            }
            const v = Math.round(x) + "px";
            if (table.style.getPropertyValue("--exam-defile-x") !== v) table.style.setProperty("--exam-defile-x", v);
          }
        }
        // Boutons de catégorie au-dessus du tableau des examens : en mode modification c'est un cadre autour du tableau
        // (et des boutons) qui défile de gauche à droite, les boutons partaient avec les colonnes. On les décale
        // du défilement horizontal de ces cadres, jusqu'à la note elle-même (non comprise)
        for (const bar of this.app.workspace.containerEl.querySelectorAll(".exam-filtre-barre")) {
          let x = 0;
          for (let el = bar.parentElement; el && !el.matches(".cm-scroller, .markdown-preview-view, .workspace-leaf"); el = el.parentElement) x += el.scrollLeft;
          const v = x ? "translateX(" + Math.round(x) + "px)" : "";
          if (bar.style.transform !== v) bar.style.transform = v;
        }
      });
    };
    this.registerDomEvent(document, "scroll", suivreNote, { capture: true, passive: true });
    this.registerDomEvent(window, "resize", suivreNote);

    const rescan = () => requestAnimationFrame(() => this.scanWorkspace());
    this.registerEvent(this.app.workspace.on("layout-change", rescan));
    this.registerEvent(this.app.workspace.on("active-leaf-change", rescan));
  }

  onunload() {
    this.decharge = true;
    document.querySelectorAll(".exam-filtre-barre, .tableau-copier, .tableau-bascule").forEach((b) => b.remove());
    for (const b of Object.values(BASCULES)) document.body.classList.remove(b.cls);
    document.querySelectorAll(".traitement-arrete").forEach((r) => r.classList.remove("traitement-arrete"));
    document.querySelectorAll("td[data-date-decale]").forEach((td) => { td.style.paddingTop = ""; delete td.dataset.dateDecale; });
    document.querySelectorAll("table.tableau-jours").forEach((t) => t.classList.remove("tableau-jours"));
    document.querySelectorAll("table.exam-filtrable").forEach((t) => {
      t.classList.remove("exam-filtrable");
      delete t.dataset[DONE];
      delete t.dataset[MESURE];
      t.querySelectorAll("tr").forEach((tr) => (tr.style.display = ""));
      t.querySelectorAll("th, td").forEach((c) => (c.style.display = ""));
      t.style.height = "";
    });
  }

  scanWorkspace() {
    this.app.workspace.iterateAllLeaves((leaf) => {
      const path = leaf.view && leaf.view.file ? leaf.view.file.path : "";
      if (leaf.view && leaf.view.containerEl) this.scan(leaf.view.containerEl, path);
    });
  }

  scan(root, path) {
    for (const [quoi, b] of Object.entries(BASCULES)) root.ownerDocument.body.classList.toggle(b.cls, this.app.loadLocalStorage("outils-hospit-" + quoi) === "1");
    for (const table of root.querySelectorAll("table")) {
      if (path) this.addCopyButtons(table, path);
      this.marquerTableauLong(table);
      if (table.dataset[DONE]) {
        if (!table.previousElementSibling || !table.previousElementSibling.classList.contains("exam-filtre-barre")) {
          delete table.dataset[DONE]; // barre effacée par un nouveau rendu : on la remet
        } else {
          if (!table.dataset[MESURE] && this.mesures.has(table)) this.mesures.get(table)();
          continue;
        }
      }
      if (!isExamTable(table)) continue;
      this.enhance(table, path || "");
    }
  }

  // Autre tableau plus haut que les trois quarts de la note (note des normes, par exemple) : en-tête figé
  // pendant le défilement de la note, comme le tableau des jours (voir --entete-decalage)
  marquerTableauLong(table) {
    if (table.classList.contains("tableau-jours") || table.classList.contains("exam-filtrable")) return;
    const cadre = table.closest(".cm-scroller, .markdown-preview-view");
    if (!cadre || !table.offsetParent || !table.querySelector("thead")) return;
    const long = table.offsetHeight > cadre.clientHeight * 0.75;
    if (long !== table.classList.contains("tableau-long")) table.classList.toggle("tableau-long", long);
  }

  addCopyButtons(table, path) {
    const head = enteteDe(table);
    if (!head) return;
    const headCells = [...head.children];
    const jours = enteteJours(headCells.map((c) => c.textContent));
    if (!jours) table.classList.remove("tableau-jours");
    if (jours) {
      table.classList.add("tableau-jours");
      table.classList.remove("tableau-long"); // marqué « long » quand ses cases étaient encore vides (Sheets Extended 1.x)
      this.positionJours(table, path);
      // Un bouton par ligne, même encore vide : la date est relue au clic (lignes et colonnes ajoutées au fur et à mesure)
      for (const tr of corpsDe(table)) {
        const cell = tr.children[0];
        if (!cell) continue;
        // Date et rang relus au clic ; deux lignes du même jour : chacune copie la sienne (pas toujours la première)
        copyButton(cell, (ls) => {
          const date = dateOf(texteCase(cell));
          const lignes = tr.parentElement ? [...tr.parentElement.children] : [tr];
          const rang = lignes.slice(0, lignes.indexOf(tr)).filter((r) => r.children[0] && dateOf(texteCase(r.children[0])) === date).length;
          return dayText(ls, date, rang);
        }, this.app, path);
        // Jour de la semaine sous la date (affichage seulement, rien n'est écrit dans la note)
        const jour = jourSemaine(dateOf(texteCase(cell)));
        const ancien = cell.querySelector(":scope > .jour-semaine");
        if (ancien && ancien.textContent !== jour) ancien.remove();
        if (jour && !cell.querySelector(":scope > .jour-semaine")) cell.createDiv({ cls: "jour-semaine", text: jour });
      }
      return;
    }
    const titre = headCells.length ? label(headCells[0].textContent) : "";
    if (isPartieTitre(titre)) {
      // Tableau sans parties (« Antécédents » seul en titre) : rien à ajouter, l'émoji de chaque ligne suffit
      if (!/^Antécédents$/i.test(titre)) this.addPartieButton(headCells[0], path);
      this.addAntecedentButtons(table, path);
      return;
    }
    if (/^Traitement( habituel| actuel)?$/i.test(titre)) {
      const actuel = !/habituel/i.test(titre); // « Traitement » seul (tableau unique) : médicaments en cours, non barrés
      // Tableau unique : ses boutons sont à droite du titre (titres.js) ; anciens tableaux habituel / actuel : un Copier chacun
      if (!/^Traitement$/i.test(titre)) copyButton(headCells[0], (ls) => traitement(ls, actuel), this.app, path);
      marquerArretes(table);
      return;
    }
    const ex = headCells.findIndex((c) => textOf(c) === "Examen");
    if (ex < 0) return;
    this.addColonneButton(headCells[headCells.length - 1], path);
    headCells.forEach((cell, i) => {
      // Rang de la colonne relu au clic : une date insérée plus tard ne décale pas les boutons
      if (i > ex && !isColUnite(textOf(cell)) && textOf(cell)) copyButton(cell, (ls) => bioText(ls, [...cell.parentElement.children].indexOf(cell)), this.app, path);
    });
  }

  // + dans la dernière case de l'en-tête des examens : colonne du jour ajoutée à droite (mode modification seulement, voir filtres.css)
  // Tableau des jours affiché en bas (derniers jours) à l'ouverture de la note ; ensuite il garde la position choisie,
  // même redessiné (clic dans une case, passage lecture/modification), jusqu'à la réouverture de la note
  positionJours(table, path) {
    this.garderPosition(table, "jours|" + path, true);
  }

  // Défilement interne d'un tableau (jours, examens) gardé par note :
  // - nouveau tableau (autre mode, tableau recréé) : remis à la position gardée, sinon en bas (bas = true) ou en haut ;
  // - même tableau redessiné (case modifiée en mode modification) : sa hauteur retombe un instant et le défilement
  //   repartait à 0, enregistré comme nouvelle position ; on remet la position d'avant le redessin.
  garderPosition(table, key, bas) {
    if (table.dataset.posGardee) return;
    table.dataset.posGardee = "1";
    let redessin = false;
    // Clic dans une case (mode modification) : la colonne éditée s'élargit, les lignes au-dessus raccourcissent et tout
    // remontait ; l'éditeur peut aussi faire défiler vers le haut de la case. On garde la ligne cliquée au même endroit
    // de l'écran : sa position est notée au clic, puis rétablie dans les instants qui suivent.
    // (Obsidian peut remplacer le tableau au clic : le recalage vise le tableau de cette note affiché à ce moment.)
    table.dataset.cle = key;
    if (!this.ancres) this.ancres = new Map();
    const ancreActive = () => {
      const a = this.ancres.get(key);
      return a && performance.now() < a.fin ? a : null;
    };
    table.addEventListener("pointerdown", (e) => {
      const tr = e.target instanceof Element && e.target.closest("tr");
      // Barre de défilement (cible = le tableau lui-même) ou en-tête : rien à faire
      if (!tr || !table.contains(tr) || tr.closest("thead")) return;
      this.ancres.set(key, { idx: tr.rowIndex, top: tr.getBoundingClientRect().top - table.getBoundingClientRect().top, fin: performance.now() + 3000 });
      const recaler = () => {
        const a = ancreActive();
        if (!a) return;
        for (const t of this.app.workspace.containerEl.querySelectorAll("table")) {
          if (t.dataset.cle !== key || !t.isConnected || !t.offsetParent) continue;
          const r = t.rows[a.idx];
          if (!r) continue;
          // Position par rapport au tableau : un défilement de la note ne compte pas
          const d = r.getBoundingClientRect().top - t.getBoundingClientRect().top - a.top;
          if (Math.abs(d) <= 2) continue;
          // Tableau déjà en bas de son défilement : il ne pourrait pas descendre plus ; une marge temporaire en bas
          // (retirée à la molette) donne la place nécessaire
          const manque = t.scrollTop + d - (t.scrollHeight - t.clientHeight);
          if (manque > 0) t.style.paddingBottom = (parseFloat(t.style.paddingBottom) || 0) + Math.ceil(manque) + "px";
          t.scrollTop += d;
        }
      };
      requestAnimationFrame(() => {
        recaler();
        requestAnimationFrame(recaler);
      });
      // Le réarrangement des colonnes dure jusqu'à 2 s après le clic : on suit chaque changement de taille des lignes
      if (this.suiviLignes) this.suiviLignes.disconnect();
      this.suiviLignes = new ResizeObserver(() => recaler());
      for (const r of table.rows) this.suiviLignes.observe(r);
      const suivi = this.suiviLignes;
      setTimeout(() => suivi.disconnect(), 3000);
    }, { capture: true });
    table.addEventListener("wheel", () => {
      this.ancres.delete(key);
      if (table.style.paddingBottom) table.style.paddingBottom = "";
    }, { passive: true, capture: true });
    // Position gardée = distance au bas du tableau (tableau des jours, calé en bas) ou au haut (examens) :
    // en lecture et en modification les lignes n'ont pas la même hauteur, la distance au bas reste juste
    const lire = () => (bas ? table.scrollHeight - table.clientHeight - table.scrollTop : table.scrollTop);
    const appliquer = (v) => (table.scrollTop = bas ? table.scrollHeight - table.clientHeight - v : v);
    const visible = () => table.isConnected && !!table.offsetParent && table.clientHeight > 0;
    table.addEventListener("scroll", () => {
      // Tableau qu'on cache (passage lecture <-> modification) : il retombe à 0 sans que l'utilisateur ait défilé ;
      // ce 0 ne doit pas devenir la position du tableau de l'autre mode
      if (!visible()) return;
      if (!redessin) this.posJours.set(key, lire());
    }, { passive: true });
    const placer = () => {
      if (!visible()) return false;
      const pos = this.posJours.get(key);
      appliquer(pos === undefined ? 0 : pos);
      this.posJours.set(key, lire());
      return true;
    };
    const mo = new MutationObserver(() => {
      if (!table.isConnected) return void mo.disconnect();
      const pos = this.posJours.get(key);
      if (pos === undefined || !visible()) return;
      redessin = true;
      // Ligne cliquée à garder en place (ancre) : c'est elle qui décide de la position, pas le défilement d'avant
      if (!ancreActive() && Math.abs(lire() - pos) > 1) appliquer(pos);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          redessin = false;
          if (visible()) this.posJours.set(key, lire());
        });
      });
    });
    mo.observe(table, { childList: true, subtree: true, characterData: true });
    this.register(() => mo.disconnect());
    placer();
    // Tableau caché (autre mode, onglet en arrière-plan) : replacé à chaque réapparition, sur la position commune
    // aux deux modes (passage lecture -> modification : même endroit du tableau)
    if (!this.visiPos) {
      this.placeurs = new WeakMap();
      this.visiPos = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting && this.placeurs.has(e.target)) this.placeurs.get(e.target)();
      });
      this.register(() => this.visiPos.disconnect());
    }
    this.placeurs.set(table, placer);
    this.visiPos.observe(table);
  }

  addColonneButton(cell, path) {
    if (cell.querySelector(":scope > .exam-ajout-colonne")) return;
    const btn = createEl("button", { cls: "exam-ajout-colonne", text: "+", attr: { type: "button", "aria-label": "Ajouter une colonne (date du jour)" } });
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const d = new Date();
      const date = String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0");
      const view = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
        .find((v) => v instanceof MarkdownView && v.file && v.file.path === path && v.containerEl.contains(btn));
      await this.ecrire(view, path, (t) => ajouterColonne(t, date));
    });
    cell.append(btn);
  }

  // Écrit fn(texte) dans la note : par l'éditeur en mode modification (Ctrl+Z, sans saut d'écran), sinon par le fichier.
  // fn renvoie le nouveau texte, null (rien à faire) ou « !message »
  async ecrire(view, path, fn) {
    const dire = (r) => new Notice(r === null ? "Tableau introuvable" : r.slice(1));
    if (view && view.getMode() === "source" && view.editor) {
      const old = view.editor.getValue();
      const neu = fn(old);
      if (neu === null || neu.startsWith("!")) return void dire(neu);
      const cm = view.editor.cm;
      if (cm && cm.dispatch) {
        let a = 0;
        while (a < old.length && old[a] === neu[a]) a++;
        let b = 0;
        while (b < old.length - a && b < neu.length - a && old[old.length - 1 - b] === neu[neu.length - 1 - b]) b++;
        const top = cm.scrollDOM.scrollTop;
        cm.dispatch({ changes: { from: a, to: old.length - b, insert: neu.slice(a, neu.length - b) }, scrollIntoView: false });
        requestAnimationFrame(() => (cm.scrollDOM.scrollTop = top));
      } else view.editor.setValue(neu);
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    let r0 = "";
    await this.app.vault.process(file, (t) => {
      const r = fn(t);
      r0 = r;
      return r === null || r.startsWith("!") ? t : r;
    });
    if (r0 === null || r0.startsWith("!")) dire(r0);
  }

  // Antécédents : un bouton Copier par case remplie (à droite aussi quand seule la date, écrite à gauche, est à copier)
  addAntecedentButtons(table, path) {
    const { comparable } = MODULES.pastilles._test;
    const corps = corpsDe(table);
    for (const tr of corps) {
      const [g, d] = tr.children;
      if (!g || !d) continue;
      const titre = g.colSpan > 1 || textOf(d) === "<" || isPartieTitre(label(textOf(g)));
      const nom = !titre && !!textOf(g);
      const voulus = [[g, nom, false], [d, !titre && (!!textOf(d) || (nom && !!g.querySelector("br"))), true]];
      for (const [cell, voulu, droite] of voulus) {
        if (!voulu) {
          const b = cell.querySelector(":scope > .tableau-copier");
          if (b && !b.classList.contains("tableau-partie")) b.remove();
          continue;
        }
        // Ligne retrouvée au clic par son texte : des lignes ajoutées au-dessus ne décalent pas la copie
        copyButton(cell, (ls) => {
          const rang = corpsDe(table).indexOf(tr);
          const l = ligneAntecedent(ls, rang, comparable(texteSansBoutons(tr.children[0])), comparable(texteSansBoutons(tr.children[1])), comparable);
          return l && antecedentCase(l, droite);
        }, this.app, path);
        cell.querySelector(":scope > .tableau-copier").classList.add("atcd-copier");
      }
    }
  }

  addPartieButton(cell, path) {
    if (cell.querySelector(":scope > .tableau-partie")) return;
    const btn = createEl("button", { cls: "tableau-copier tableau-partie clickable-icon", attr: { "aria-label": "Ajouter une partie", type: "button" } });
    setIcon(btn, "plus");
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const view = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
        .find((v) => v instanceof MarkdownView && v.file && v.file.path === path && v.containerEl.contains(btn));
      const file = this.app.vault.getAbstractFileByPath(path);
      const src = view && view.getViewData ? view.getViewData() : file instanceof TFile ? await this.app.vault.read(file) : "";
      const presents = new Set(src.split(/\r?\n/).filter(isTitleLine).map(partieRang));
      const menu = new Menu();
      PARTIES.forEach((p, rang) => {
        if (presents.has(rang)) return;
        menu.addItem((it) => it.setTitle(partieTitre(p)).onClick(() => this.insererPartie(view, path, rang)));
      });
      menu.showAtMouseEvent(e);
    });
    cell.prepend(btn);
  }

  // Mode modification : par l'éditeur (annulable avec Ctrl+Z, sans saut d'écran) ; mode lecture : par le fichier
  async insererPartie(view, path, rang) {
    if (view && view.getMode() === "source" && view.editor) {
      const old = view.editor.getValue();
      const neu = ajouterPartie(old, rang);
      if (neu === null) return void new Notice("Partie déjà présente ou tableau introuvable");
      const cm = view.editor.cm;
      if (cm && cm.dispatch) {
        // Seules les lignes modifiées sont remplacées, en lignes entières : coupé au caractère près, le passage tombait
        // au milieu d'un émoji quand le titre ajouté et le suivant commencent par la même moitié (🧠 avant 🦴), et rien ne s'affichait
        let a = 0;
        while (a < old.length && old[a] === neu[a]) a++;
        a = old.lastIndexOf("\n", a - 1) + 1;
        let b = 0;
        while (b < old.length - a && old[old.length - 1 - b] === neu[neu.length - 1 - b]) b++;
        while (b > 0 && old[old.length - b] !== "\n") b--; // fin de passage sur une fin de ligne
        const top = cm.scrollDOM.scrollTop;
        cm.dispatch({ changes: { from: a, to: old.length - b, insert: neu.slice(a, neu.length - b) }, scrollIntoView: false });
        requestAnimationFrame(() => (cm.scrollDOM.scrollTop = top));
      } else view.editor.setValue(neu);
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    let ok = false;
    await this.app.vault.process(file, (t) => {
      const r = ajouterPartie(t, rang);
      ok = r !== null;
      return ok ? r : t;
    });
    if (!ok) new Notice("Partie déjà présente ou tableau introuvable");
  }

  enhance(table, path) {
    table.dataset[DONE] = "1";
    this.garderPosition(table, "examens|" + path, false);
    table.classList.add("exam-filtrable");
    table.classList.remove("tableau-long"); // marqué « long » quand ses cases étaient encore vides (Sheets Extended 1.x)

    const bar = createDiv({ cls: "exam-filtre-barre" });
    table.parentElement.insertBefore(bar, table);

    const masquer = (rows, vide) => masquerColonnesVides(table, rows, vide, colonnesAnciennes(table, path), this.anciennes.has(path));
    let signature = null; // catégories des lignes au dernier affichage des boutons
    const apply = () => {
      const rows = categorize(table);
      signature = rows.map((r) => r.cat).join("|");
      const cats = [...new Set(rows.map((r) => r.cat).filter(Boolean))];
      let chosen = this.choix.get(path) || "";
      if (!cats.includes(chosen)) chosen = cats[0] || "";
      this.etats.set(path, { chosen, cats });
      for (const b of this.commentaires) if (b.path === path) b.dessiner();
      bar.empty();
      for (const c of cats) {
        const b = bar.createEl("button", { cls: "exam-filtre-bouton", text: c, attr: { title: "N'afficher que " + c } });
        if (c === chosen) b.addClass("is-active");
        b.addEventListener("mousedown", (e) => e.preventDefault()); // ne pas déplacer le curseur de l'éditeur
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.choix.set(path, c);
          apply();
        });
      }
      // + (mode modification, voir filtres.css) : ajoute un examen dans la catégorie affichée, ou dans la sienne (examens.js)
      const plus = bar.createEl("button", { cls: "exam-filtre-bouton exam-filtre-plus", text: "+", attr: { type: "button", "aria-label": "Ajouter un examen" } });
      plus.addEventListener("mousedown", (e) => e.preventDefault());
      plus.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("outils-hospit-ajouter-examen", { detail: { el: bar, emoji: chosen } }));
      });
      // Fusionner : importe un autre tableau de biologie (ex. export CyberLab) sans doublons et en remplaçant ⏳
      const mergeBtn = bar.createEl("button", {
        cls: "exam-filtre-bouton exam-filtre-fusion",
        text: "Fusionner",
        attr: { type: "button", title: "Fusionner un autre tableau de biologie dans celui-ci" },
      });
      mergeBtn.addEventListener("mousedown", (e) => e.preventDefault());
      mergeBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const root = table.closest(".markdown-reading-view, .markdown-source-view, .view-content") || document;
        const tableIndex = Math.max(0, [...root.querySelectorAll("table")].filter(isExamTable).indexOf(table));
        window.dispatchEvent(new CustomEvent("outils-hospit-fusionner-bio", { detail: { path, tableIndex } }));
      });
      // Première ligne vide (bouton émoji sans émoji) toujours affichée : c'est par elle qu'on crée une nouvelle catégorie
      // (☣️ pour des hémocultures) ; cachée avec les autres, aucune catégorie ne pouvait plus être ajoutée
      const vide = rows.find(({ tr, cat }) => {
        const b = !cat && tr.querySelector("button.exam-emoji-inline-picker");
        return b && !texteDe(b).trim();
      });
      for (const r of rows) r.tr.style.display = !chosen || r.cat === chosen || r === vide ? "" : "none";
      const nb = masquer(rows, vide);
      if (nb) {
        const montre = this.anciennes.has(path);
        const hospit = colonnesAnciennes(table, path).hospit;
        const b = bar.createEl("button", {
          cls: "exam-filtre-bouton exam-filtre-anciennes",
          text: (hospit ? "Avant l'hospit (" : "Plus d'un mois (") + nb + ")",
          attr: { type: "button", title: (montre ? "Masquer" : "Afficher") + (hospit ? " les prélèvements d'avant l'hospitalisation" : " les prélèvements de plus d'un mois") },
        });
        if (montre) b.addClass("is-active");
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (montre) this.anciennes.delete(path);
          else this.anciennes.add(path);
          apply();
        });
      }
      const manque = premier() ? this.aImporter.get(path) || 0 : 0;
      if (manque) {
        const b = bar.createEl("button", {
          cls: "exam-filtre-bouton exam-filtre-anciennes",
          text: "Ajouter les anciennes (" + manque + ")",
          attr: { type: "button", title: "Copier dans la fiche les biologies d'avant l'hospitalisation (notes CyberLab de À classer)" },
        });
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          b.disabled = true;
          this.anciennes.add(path);
          try {
            const n = await MODULES.fusionbio._test.ecrireAnciennes(this.app, path);
            this.aImporter.delete(path);
            new Notice(n ? "Biologies anciennes ajoutées à la fiche : " + n + " date(s)" : "Aucune biologie ancienne à ajouter");
          } catch (err) {
            b.disabled = false;
            new Notice("Ajout impossible : " + (err?.message || err), 6000);
          }
        });
      }
      markLabelCells(table);
    };
    // Seul le premier tableau d'examens de la note reçoit les anciennes biologies
    const premier = () => {
      const root = table.closest(".markdown-reading-view, .markdown-source-view, .view-content") || document;
      return [...root.querySelectorAll("table")].find(isExamTable) === table;
    };
    MODULES.fusionbio._test.compterAnciennes(this.app, path).then((n) => {
      if (this.decharge || !table.isConnected || (this.aImporter.get(path) || 0) === n) return;
      this.aImporter.set(path, n);
      apply();
    }).catch((err) => console.error("[Outils hospit / filtres] Biologies anciennes :", err));
    // Un tableau caché (l'autre mode de la note, onglet en arrière-plan) mesure 0 : on attend qu'il soit affiché
    const measure = () => {
      if (!table.isConnected || !table.offsetParent || !table.getClientRects().length) return;
      apply();
      table.dataset[MESURE] = "1";
      if (this.visibilite) this.visibilite.unobserve(table);
    };
    this.mesures.set(table, measure);
    this.appliquers.set(table, { path, apply });
    // Émojis en image : leur largeur n'est connue qu'une fois chargés, la colonne Examen est remesurée à ce moment
    table.addEventListener("load", () => elargirLabels(table), true);
    setTimeout(() => table.isConnected && elargirLabels(table), 800);
    apply();
    measure();
    if (!table.dataset[MESURE] && this.visibilite) this.visibilite.observe(table);
    this.suivreContenu(table, () => {
      const rows = categorize(table);
      if (rows.map((r) => r.cat).join("|") === signature) {
        const vide = rows.find(({ tr, cat }) => {
          const b = !cat && tr.querySelector("button.exam-emoji-inline-picker");
          return b && !texteDe(b).trim();
        });
        masquer(rows, vide);
        return;
      }
      apply();
      // Tableau caché : mesures refaites à sa prochaine apparition
      if (!table.offsetParent || !table.getClientRects().length) {
        delete table.dataset[MESURE];
        if (this.visibilite) this.visibilite.observe(table);
      }
    });
  }

  // Cases remplies après coup : Sheets Extended 1.x (PC du travail) reconstruit les tableaux du mode lecture et remplit
  // leurs cases en différé. Les boutons étaient calculés une fois, sur des cases encore vides : la barre restait vide
  // et tout le tableau s'affichait. On refait les boutons dès que les catégories des lignes changent.
  suivreContenu(table, maj) {
    let prevu = false;
    const obs = new MutationObserver(() => {
      if (this.decharge) return void obs.disconnect();
      if (prevu) return;
      prevu = true;
      requestAnimationFrame(() => {
        prevu = false;
        if (!this.decharge) maj();
      });
    });
    obs.observe(table, { childList: true, subtree: true, characterData: true });
  }
};

module.exports._test = { commentairesVisibles, marquerArretes, copyButton, PARTIES, antecedentCase, ligneAntecedent, categorize, corpsDe, texteDe, masquerColonnesVides, colonnesAnciennes, jourSemaine, ajouterColonne, ajouterPartie, partieRang, dayText, bioText, traitement, withUnit, unitOf, dateOf };
