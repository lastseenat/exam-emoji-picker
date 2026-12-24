const { MarkdownView, Notice, Plugin } = require("obsidian");

// Efface de la note les termes listés dans la note SCRIPT (où qu'elle soit dans le coffre, Générateur d'abord), relue à chaque usage.
// Chaque passage "entre guillemets" de SCRIPT est un terme, effacé là où il se trouve dans la ligne
// (les courriers collés tiennent souvent sur une seule ligne de plusieurs milliers de caractères) :
// - X = un nombre (numéro de page « 1 / 3 »)
// - XX, XXX… au début ou à la fin du terme = un nom (« DUPONT Jean », « CAIS, Sandra ») ou sinon un mot (date, IPP)
// - XX, XXX… au milieu = un court texte jusqu'à la suite du terme (« 05/12/2026 11:08:56 » dans « Mot du XX - XX »)
// - un espace = un ou plusieurs espaces ou sauts de ligne, avec un deux-points permis avant (« Patient: »)
// Met aussi en titre Markdown niveau 3 (### Titre) les 14 intitulés médicaux ci-dessous s'ils apparaissent en tête de section (sans garder ceux qui sont vides).

const CLS = "outils-effaceur";
const SOURCE = "SCRIPT";
const NIVEAU_TITRE = "###";

const TITRES_SECTIONS = [
  "Conclusion de l'examen clinique initial",
  "Événements marquants au cours du séjour",
  "Destination du patient à la sortie",
  "Évolution au cours du séjour",
  "Traitement habituel d'entrée",
  "Entretien médical d'entrée",
  "Histoire de la maladie",
  "Planification des soins",
  "Prescription de sortie",
  "Diagnostic clinique",
  "Examen clinique",
  "Antécédents",
  "Synthèse",
  "Sortie",
];

const MAJ = "A-ZÀ-ÖØ-Þ";
const NOM = `[${MAJ}][${MAJ}'’-]+(?:\\s+[${MAJ}][${MAJ}'’-]+)*,?\\s+[${MAJ}][a-zß-öø-ÿ'’]+(?:-[${MAJ}][a-zß-öø-ÿ'’]+)?`;
const BORD = `(?:${NOM}|\\S+?)`;

const echapper = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Majuscules et minuscules indifférentes, pour le texte du terme seulement (les noms gardent les leurs)
const sansCasse = (p) => Array.from(p, (c) => {
  const bas = c.toLowerCase(), haut = c.toUpperCase();
  return bas !== haut && haut.length === 1 ? `[${bas}${haut}]` : echapper(c);
}).join("");

const normaliserComparaison = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const TITRES_PROTEGES = new Set(TITRES_SECTIONS.map(normaliserComparaison));
TITRES_PROTEGES.add("diagnostics cliniques");
TITRES_PROTEGES.add("examens cliniques");

// Construit une regex tolérante aux accents et apostrophes droits/typographiques
function motifTitre(titre) {
  const mapAccents = {
    a: "[aàâäAÀÂÄ]",
    e: "[eéèêëEÉÈÊË]",
    i: "[iîïIÎÏ]",
    o: "[oôöOÔÖ]",
    u: "[uùûüUÙÛÜ]",
    c: "[cçCÇ]",
  };
  let out = "";
  const chars = [...titre];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "'" || ch === "’") {
      out += "['’]";
    } else if (/\s/.test(ch)) {
      out += "\\s+";
    } else {
      const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (i === 0) {
        // Exige une majuscule au début du titre pour éviter les faux positifs dans les phrases courantes
        const u = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
        const accentsMaj = {
          A: "[AÀÂÄ]",
          E: "[EÉÈÊË]",
          I: "[IÎÏ]",
          O: "[OÔÖ]",
          U: "[UÙÛÜ]",
          C: "[CÇ]",
        };
        out += accentsMaj[u] || echapper(u);
      } else {
        out += mapAccents[base] || sansCasse(ch);
      }
    }
  }
  // Accepte « Diagnostic clinique » / « Diagnostics cliniques » et « Examen clinique » / « Examens cliniques »
  if (titre === "Diagnostic clinique") {
    return "Diagnostics?\\s+[Cc]liniques?";
  }
  if (titre === "Examen clinique") {
    return "Examens?\\s+[Cc]liniques?";
  }
  return out;
}

const TITRES_MOTIFS = TITRES_SECTIONS.map((titre) => ({
  titre,
  regex: new RegExp(`(?<![\\p{L}\\d])(${motifTitre(titre)})(?![\\p{L}\\d])`, "gu"),
}));

const PREP_AVANT = /(?:^|[\s(])(?:l['’]|d['’]|de|du|des|la|le|les|à|au|aux|en|sans|avec|sur|pour|par|avant|après|apres|pendant|son|sa|ses|mon|ma|mes|votre|vos|leur|leurs|un|une|aucun|aucune)\s*$/i;
const MOT_SUIVANT_PHRASE = /^(?:est|était|etait|sont|étaient|etaient|reste|demeure|montre|retrouve|retrouvait|révèle|revele|semble|paraît|parait|prévue?|prevue?|envisagée?|envisagee?|différée?|differee?|programmée?|programmee?|effectuée?|effectuee?|réalisée?|realisee?|normale?|favorable|défavorable|defavorable|compliquée?|compliquee?|simple|rapide|difficile|impossible|possible|prochaine?|tardive|précoce|precoce|retardée?|retardee?|avancée?|avancee?|annulée?|annulee?|maintenue?|suspendue?|confirmée?|confirmee?|sans|avec|à|au|aux|de|du|des|en|le|la|les|pour|vers|chez|dans|pendant|durant)\b/i;

function estFauxPositif(ligne, index, matchText, titreCanonique) {
  const avant = ligne.slice(0, index);
  const apres = ligne.slice(index + matchText.length);
  const debutDeLigne = /^\s*$/.test(avant);

  // Ne pas toucher au Markdown déjà en gras ou dans un lien [[...]]
  const nbGrasAvant = (avant.match(/\*\*/g) || []).length;
  if (nbGrasAvant % 2 === 1) return true;
  if (avant.endsWith("**") || apres.startsWith("**")) return true;
  const dernierOuvrant = avant.lastIndexOf("[[");
  const dernierFermant = avant.lastIndexOf("]]");
  if (dernierOuvrant > dernierFermant) return true;

  // Si précédé d'une préposition/article sur la même ligne (ex. « à la Sortie »), ce n'est pas un titre
  if (!debutDeLigne && PREP_AVANT.test(avant)) return true;

  // Pour les titres courts d'un ou deux mots courants en début de phrase (ex. « Sortie prévue... »),
  // exiger un contexte de titre si suivi directement d'un mot de phrase courante sans « : »
  const estCourt = titreCanonique === "Sortie" || titreCanonique === "Synthèse" || titreCanonique === "Antécédents" || titreCanonique === "Examen clinique";
  if (estCourt && !/^\s*:/.test(apres) && !/^\s*$/.test(apres)) {
    const suite = apres.trimStart();
    if (MOT_SUIVANT_PHRASE.test(suite)) return true;
  }

  return false;
}

function estLigneTitreSection(corps) {
  const m = corps.trim().match(/^#{2,6}\s+(.+)$/);
  return !!(m && TITRES_PROTEGES.has(normaliserComparaison(m[1])));
}

function formaterTitresDansLigne(corps, prefixeBloc) {
  // Trouver toutes les occurrences valides sans chevauchement (du plus long au plus court)
  const hits = [];
  for (const { titre, regex } of TITRES_MOTIFS) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(corps)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (hits.some((h) => start < h.end && end > h.start)) continue;
      if (estFauxPositif(corps, start, m[0], titre)) continue;
      const canonical =
        titre === "Diagnostic clinique" && /s\b/i.test(m[0]) ? "Diagnostics cliniques" : titre;
      hits.push({ start, end, canonical });
    }
  }

  if (!hits.length) return { lignes: [prefixeBloc + corps], count: 0, vides: 0 };

  hits.sort((a, b) => a.start - b.start);

  const morceauxTexte = [];
  let cursor = 0;
  let vides = 0;
  for (const h of hits) {
    const avant = corps.slice(cursor, h.start).trimEnd();
    if (avant) {
      morceauxTexte.push(avant);
    } else if (morceauxTexte.length > 0 && estLigneTitreSection(morceauxTexte[morceauxTexte.length - 1])) {
      // Le titre précédent n'avait aucun contenu avant le titre suivant : on ne le garde pas
      morceauxTexte.pop();
      vides++;
    }
    morceauxTexte.push(`${NIVEAU_TITRE} ${h.canonical}`);
    let apresStart = h.end;
    // Supprimer un éventuel « : » collé juste après l'intitulé
    const reste = corps.slice(apresStart);
    const mColon = reste.match(/^\s*:\s*/);
    if (mColon) apresStart += mColon[0].length;
    else {
      const mSpace = reste.match(/^\s+/);
      if (mSpace) apresStart += mSpace[0].length;
    }
    cursor = apresStart;
  }
  const fin = corps.slice(cursor).trimStart();
  if (fin) morceauxTexte.push(fin);

  // Construire les lignes avec saut de ligne vide avant chaque **Titre** (sauf en tout début de bloc)
  const lignes = [];
  let count = 0;
  for (let i = 0; i < morceauxTexte.length; i++) {
    const seg = morceauxTexte[i];
    const estTitre = estLigneTitreSection(seg);
    if (estTitre) count++;
    if (estTitre && lignes.length > 0 && lignes[lignes.length - 1] !== prefixeBloc.trimEnd()) {
      lignes.push(prefixeBloc.trimEnd());
    }
    lignes.push(prefixeBloc + seg);
  }

  return { lignes, count, vides };
}

function parserPrefixeBloc(ligne) {
  const mQuote = ligne.match(/^((?:\s*>\s*)+)(.*)$/);
  const prefixeBloc = mQuote ? mQuote[1].replace(/\s*$/, " ") : "";
  const corps = mQuote ? mQuote[2] : ligne;
  return { prefixeBloc, prefixeNorm: prefixeBloc.trimEnd(), corps };
}

function formaterTitres(texte) {
  const srcLignes = texte.split("\n");
  const outLignes = [];
  const nouveauxTitresIdx = new Set();
  let totalTitres = 0;
  let totalVides = 0;

  for (const ligne of srcLignes) {
    const { prefixeBloc, corps } = parserPrefixeBloc(ligne);

    // Ignorer les lignes de titres Markdown, tableaux, callouts [!NOTE] ou séparateurs
    if (/^\s*(?:#{1,6}\s|\||\[!|---+$)/.test(corps) || !corps.trim()) {
      outLignes.push(ligne);
      continue;
    }

    const res = formaterTitresDansLigne(corps, prefixeBloc);
    totalTitres += res.count;
    totalVides += res.vides;
    // Éviter un double saut de ligne vide avant un titre si la ligne précédente était déjà vide
    if (
      res.count > 0 &&
      res.lignes.length > 0 &&
      outLignes.length > 0 &&
      estLigneTitreSection(res.lignes[0].slice(prefixeBloc.length)) &&
      outLignes[outLignes.length - 1].trim() !== (prefixeBloc.trimEnd() || "")
    ) {
      outLignes.push(prefixeBloc.trimEnd());
    }
    for (const l of res.lignes) {
      const idx = outLignes.push(l) - 1;
      if (res.count > 0 && estLigneTitreSection(l.slice(prefixeBloc.length))) {
        nouveauxTitresIdx.add(idx);
      }
    }
  }

  // Supprimer les titres de section qui n'ont aucun contenu après eux
  const supprimes = new Set();
  for (let i = outLignes.length - 1; i >= 0; i--) {
    const { prefixeNorm, corps } = parserPrefixeBloc(outLignes[i]);
    if (!estLigneTitreSection(corps)) continue;

    let j = i + 1;
    let estVide = true;
    while (j < outLignes.length) {
      if (supprimes.has(j)) { j++; continue; }
      const suiv = parserPrefixeBloc(outLignes[j]);
      if (prefixeNorm ? suiv.prefixeNorm !== prefixeNorm : /^\s*\[!/.test(suiv.corps)) {
        // On sort du bloc (ex. fin du callout > ) : rien dans ce bloc après le titre
        estVide = true;
        break;
      }
      if (!suiv.corps.trim()) { j++; continue; }
      if (estLigneTitreSection(suiv.corps) || /^\s*#{1,6}\s/.test(suiv.corps)) {
        estVide = true;
        break;
      }
      estVide = false;
      break;
    }

    if (estVide) {
      supprimes.add(i);
      totalVides++;
      if (nouveauxTitresIdx.has(i)) totalTitres--;
    }
  }

  // Reconstruire sans les titres supprimés ni les lignes vides orphelines/doublées
  const nettoyees = [];
  let supprimePrefixe = null;
  for (let i = 0; i < outLignes.length; i++) {
    if (supprimes.has(i)) {
      supprimePrefixe = parserPrefixeBloc(outLignes[i]).prefixeNorm;
      continue;
    }
    const cur = outLignes[i];
    const { prefixeNorm, corps } = parserPrefixeBloc(cur);
    const estLigneVide = !corps.trim();

    if (estLigneVide) {
      if (nettoyees.length === 0) continue;
      const prev = parserPrefixeBloc(nettoyees[nettoyees.length - 1]);
      if (!prev.corps.trim() && prev.prefixeNorm === prefixeNorm) continue;
      if (supprimePrefixe === prefixeNorm && /^\s*\[!/.test(prev.corps)) continue;
      if (!prev.corps.trim() && prev.prefixeNorm && prev.prefixeNorm !== prefixeNorm) {
        nettoyees.pop();
      }
      nettoyees.push(cur);
      continue;
    }

    if (supprimePrefixe !== null && nettoyees.length > 0) {
      const prev = parserPrefixeBloc(nettoyees[nettoyees.length - 1]);
      const avantPrev = nettoyees.length > 1 ? parserPrefixeBloc(nettoyees[nettoyees.length - 2]) : null;
      const videOrpheline =
        !prev.corps.trim() &&
        prev.prefixeNorm === supprimePrefixe &&
        (prev.prefixeNorm !== prefixeNorm || !avantPrev || /^\s*\[!/.test(avantPrev.corps));
      if (videOrpheline) nettoyees.pop();
    }
    supprimePrefixe = null;
    nettoyees.push(cur);
  }
  while (nettoyees.length > 0 && !parserPrefixeBloc(nettoyees[nettoyees.length - 1]).corps.trim()) {
    nettoyees.pop();
  }

  const resultat = nettoyees.join("\n").replace(/\n{3,}/g, "\n\n");
  return { texte: resultat, totalTitres: Math.max(0, totalTitres), totalVides };
}

// souple : terme entier, sans tenir compte de la casse, « né » valant aussi « née NOMDENAISSANCE »
function construireRegex(terme, souple) {
  const brut = terme.trim();
  // « Service: XX » (ou « Service : XX ») : efface toute la mention jusqu'en fin de ligne sans toucher à « service de ... » en prose
  if (/^Service\s*:\s*X+$/i.test(brut)) {
    return new RegExp("(?<![\\p{L}\\d])Service[ \\t]*:[^\\n]*", "gu");
  }
  // « Unité X » : exige la majuscule pour ne pas effacer « unité de soins » en prose
  if (/^Unité\s+X+$/.test(brut)) {
    return new RegExp("(?<![\\p{L}\\d])Unité[ \\t]*:?[ \\t]*\\d+[A-Za-z0-9-]*(?![\\p{L}\\d])", "gu");
  }
  const parties = brut.split(/(X+|\s+)/).filter((p) => p !== "");
  const motif = parties.map((p, i) => {
    if (p === "X") return "\\d+";
    if (/^X+$/.test(p)) {
      if (i === parties.length - 1) return `(?:${NOM}|\\S+)`;
      return i === 0 ? BORD : "[^\\n]{1,60}?";
    }
    if (/^\s+$/.test(p)) {
      // Avant un « XX » final (ex. « Responsable de la sortie XX »), rester sur la même ligne pour ne pas manger le titre suivant
      if (i === parties.length - 2 && /^X+$/.test(parties[i + 1])) return ":?[ \\t]+";
      return ":?(?:[ \\t]|\\n(?![ \\t]*\\n))+";
    }
    if (!souple) return echapper(p);
    if (/^né$/i.test(p)) return `${sansCasse(p)}(?:e|\\(e\\))?(?:[ \\t]+[${MAJ}][${MAJ}'’-]*(?![\\p{L}]))*`;
    return sansCasse(p);
  }).join("");
  // Bornes : pas d'effacement au milieu d'un mot
  return new RegExp("(?<![\\p{L}\\d])" + motif + "(?![\\p{L}\\d])", "gu");
}

// Morceaux d'un terme qui n'apparaît pas en entier (titres de sections séparés par leur contenu, en-tête de première
// page sans « - NOM ») : chaque plus longue suite de mots du terme présente dans le texte est effacée, en plusieurs passes.
// Un morceau commence par une majuscule (début d'un titre) et compte au moins 3 mots, pour ne pas effacer
// « Patient », « Mot du » ou « de la » dans le texte.
// Les 14 intitulés médicaux protégés ne sont jamais effacés isolément par morceaux().
const REGEX_TITRES_PROTEGES = new RegExp(
  TITRES_SECTIONS.map((t) =>
    t === "Diagnostic clinique"
      ? "Diagnostics?\\s+cliniques?"
      : t === "Examen clinique"
        ? "Examens?\\s+cliniques?"
        : motifTitre(t)
  ).join("|"),
  "giu"
);

function morceaux(texte, terme, compter) {
  // Retirer les 14 intitulés protégés avant de découper en morceaux (le terme entier a déjà été testé avant),
  // afin qu'un sous-morceau comme « Evénements marquants au cours du » ne soit jamais effacé non plus.
  const segmentsSansTitres = terme
    .replace(REGEX_TITRES_PROTEGES, " |TITRE| ")
    .split("|TITRE|");
  const blocs = [];
  for (const seg of segmentsSansTitres) {
    for (const b of seg.trim().split(/\s*\bX+\b\s*/)) {
      const propre = b.replace(/^[\s,:-]+|[\s,:-]+$/g, "");
      if (propre) blocs.push(propre);
    }
  }
  const min = 3;
  for (const bloc of blocs) {
    const mots = bloc.split(/\s+/);
    const couverts = new Array(mots.length).fill(false);
    for (let passe = 0, change = true; passe < 5 && change; passe++) {
      change = false;
      for (let i = 0; i + min <= mots.length; ) {
        if (couverts[i]) { i++; continue; }
        let pris = 0;
        for (let j = mots.length; j >= i + min && /^\p{Lu}/u.test(mots[i]); j--) {
          if (j < mots.length && !/^(?:[\p{Lu}\-–—(]|\d)/u.test(mots[j])) continue;
          const candidat = mots.slice(i, j).join(" ");
          if (TITRES_PROTEGES.has(normaliserComparaison(candidat))) continue;
          const re = construireRegex(candidat);
          if (re.test(texte)) {
            texte = texte.replace(construireRegex(candidat), () => { compter(); return " "; });
            for (let k = i; k < j; k++) couverts[k] = true;
            pris = j - i;
            change = true;
            break;
          }
        }
        i += pris || 1;
      }
    }
  }
  return texte;
}

const REGEX_IMPORT_MOTS = /Lors de l['’]import des mots d['’]évolution dans la synthèse,\s*souhaitez-vous les afficher avec la date\s*\/(?:\s*(?:oui|non))?\s*i?ntervenant(?:\s*(?:oui|non))?/gi;
const REGEX_PASSAGE_URGENCES = /Voulez-vous\s+récupérer\s+les\s+informations\s+issues\s+du\s+passage\s+aux\s+Urgences(?:\s*\([^)]*\))?\s*\??(?:\s*(?:oui|non))?/gi;
const REGEX_MOT_DU = new RegExp(
  `^(Mot\\s+du\\s+\\d{2}\\/\\d{2}\\/\\d{2,4}(?:\\s+\\d{2}:\\d{2}(?::\\d{2})?)?(?:\\s*-\\s*(?:${NOM}|[^\\n]+(?=$)))?)`
);

function nettoyerChampsEtTitresVides(texte) {
  let suppr = 0;
  // Bandeau « Voulez-vous récupérer les informations issues du passage aux Urgences ... »
  texte = texte.replace(REGEX_PASSAGE_URGENCES, () => {
    suppr++;
    return " ";
  });
  // Consigne d'import des mots d'évolution (multi-ligne selon la mise en page PDF)
  texte = texte.replace(REGEX_IMPORT_MOTS, () => {
    suppr++;
    return " ";
  });
  // Champs de mesures sans valeur (« Poids : kg », « Taille cm », « IMC kg/m2 »)
  texte = texte.replace(/\b(?:Poids\s*:?\s*kg|Taille\s*:?\s*cm|IMC\s*:?\s*kg\/m[2²])\b/gi, () => {
    suppr++;
    return " ";
  });
  // Champs vides de la ligne Entrée / Sortie / Médecin référent
  texte = texte.replace(/^((?:\s*>\s*)*Entrée\b[^\n]*)$/gm, (ligne) => {
    let mod = ligne.replace(/\s+\bSortie\b(?=\s*(?:\bMédecin\s+référent\b|$))/g, () => {
      suppr++;
      return "";
    });
    mod = mod.replace(/\s+\bMédecin\s+référent\s*:?\s*$/g, () => {
      suppr++;
      return "";
    });
    return mod;
  });
  // Titres Markdown vides (#, ##, ###…) laissés après effacement
  const lignes = texte.split("\n").filter((l) => {
    const { corps } = parserPrefixeBloc(l);
    if (/^\s*#{1,6}\s*$/.test(corps)) {
      suppr++;
      return false;
    }
    return true;
  });
  return { texte: lignes.join("\n"), suppr };
}

function fusionnerTableauxAntecedents(texte) {
  const ls = texte.split("\n");
  const blocs = [];
  let i = 0;
  while (i < ls.length) {
    const { corps } = parserPrefixeBloc(ls[i]);
    if (!/^\|\s*Date\s*\|\s*Type\s*\|\s*Antécédent\b/i.test(corps.trim())) {
      blocs.push(ls[i]);
      i++;
      continue;
    }
    const lignesTableau = [ls[i]];
    i++;
    while (i < ls.length) {
      const c = parserPrefixeBloc(ls[i]).corps.trim();
      if (/^\|/.test(c)) {
        lignesTableau.push(ls[i]);
        i++;
        continue;
      }
      // Regarder par-dessus des lignes vides s'il y a un autre tableau d'antécédents juste après (saut de page)
      let k = i;
      while (k < ls.length && !parserPrefixeBloc(ls[k]).corps.trim()) k++;
      if (k < ls.length && /^\|\s*Date\s*\|\s*Type\s*\|\s*Antécédent\b/i.test(parserPrefixeBloc(ls[k]).corps.trim())) {
        i = k + 1;
        // Ignorer l'en-tête et le séparateur du tableau suivant
        if (i < ls.length && /^\|\s*[-:\s|]+\|\s*$/.test(parserPrefixeBloc(ls[i]).corps.trim())) i++;
        continue;
      }
      break;
    }

    const parsed = lignesTableau.map((l) => {
      const { prefixeBloc, corps: c } = parserPrefixeBloc(l);
      let cells = c.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((x) => x.trim());
      const isSep = /^\|\s*[-:\s|]+\|\s*$/.test(c.trim());
      if (!isSep && /^(?:MED|CHIR|FAM|ALL|GYN|OBST|TOX|BIO|PSY|AUTRE)$/.test(cells[0] || "")) {
        cells = ["", ...cells];
      }
      return { prefixeBloc, cells, isSep };
    });
    const maxCols = Math.max(...parsed.map((r) => r.cells.length));
    if (parsed.length > 0 && parsed[0].cells.length < maxCols && maxCols === 4) {
      parsed[0].cells = ["Date", "Type", "Antécédent", "Commentaire"];
    }
    for (const r of parsed) {
      while (r.cells.length < maxCols) r.cells.push(r.isSep ? "---" : "");
      if (r.isSep) r.cells = r.cells.map(() => "---");
      blocs.push(`${r.prefixeBloc}| ${r.cells.join(" | ")} |`);
    }
  }
  return blocs.join("\n");
}

function supprimerRubriquesVides(lignes) {
  const estRubriqueVideable = (corps) =>
    /^\s*\*\*(?:Habitudes?\s+de\s+vie|Motif\s+d['’]entr[eé]e)\*\*\s*:?\s*$/i.test(corps);
  const aSupprimer = new Set();
  for (let i = 0; i < lignes.length; i++) {
    const { prefixeNorm, corps } = parserPrefixeBloc(lignes[i]);
    if (!estRubriqueVideable(corps)) continue;
    let j = i + 1;
    let vide = true;
    while (j < lignes.length) {
      const suiv = parserPrefixeBloc(lignes[j]);
      if (suiv.prefixeNorm !== prefixeNorm) break;
      const t = suiv.corps.trim();
      if (!t) { j++; continue; }
      if (/^(?:#{1,6}\s|\*\*(?:Motif\s+d['’]entr[eé]e|Habitudes?\s+de\s+vie|Poids|Mot\s+du)\b)/.test(t)) break;
      vide = false;
      break;
    }
    if (vide) aSupprimer.add(i);
  }
  if (!aSupprimer.size) return lignes;
  const out = [];
  for (let i = 0; i < lignes.length; i++) {
    if (aSupprimer.has(i)) continue;
    const cur = lignes[i];
    const { prefixeNorm, corps } = parserPrefixeBloc(cur);
    if (!corps.trim() && out.length > 0) {
      const prev = parserPrefixeBloc(out[out.length - 1]);
      if (!prev.corps.trim() && prev.prefixeNorm === prefixeNorm) continue;
    }
    out.push(cur);
  }
  return out;
}

function mettreRubriquesEnGras(texte) {
  const lignes = supprimerRubriquesVides(texte.split("\n").map((ligne) => {
    const { prefixeBloc, corps } = parserPrefixeBloc(ligne);
    if (!corps.trim() || /^\s*(?:#{1,6}\s|\||\[!|---+$)/.test(corps)) return ligne;

    let out = corps;
    if (!/^\s*\*\*/.test(out)) {
      out = out
        .replace(/^(\s*)(Motif\s+d['’]entr[eé]e)\b/i, "$1**$2**")
        .replace(/^(\s*)(Habitudes?\s+de\s+vie)\b/i, "$1**$2**")
        .replace(REGEX_MOT_DU, "**$1**");
    }
    // Poids suivi d'une valeur (majuscule exigée pour éviter « perte de poids de 5 kg »)
    out = out.replace(/(?<!\*)\bPoids(?=\s*:?\s*\d)/g, "**Poids**");
    return prefixeBloc + out;
  }));

  // Aérer autour des rubriques de l'entretien médical d'entrée (ligne vide après Entretien, avant Motif et avant Habitude de vie)
  const espacees = [];
  for (let i = 0; i < lignes.length; i++) {
    const ligne = lignes[i];
    const { prefixeBloc, prefixeNorm, corps } = parserPrefixeBloc(ligne);
    const estRubriqueAvantVide = /^\s*\*\*(?:Motif\s+d['’]entr[eé]e|Habitudes?\s+de\s+vie)\*\*/i.test(corps);
    if (estRubriqueAvantVide && espacees.length > 0) {
      const prev = parserPrefixeBloc(espacees[espacees.length - 1]);
      if (prev.corps.trim() && prev.prefixeNorm === prefixeNorm) {
        espacees.push(prefixeNorm);
      }
    }
    espacees.push(ligne);
    if (estLigneTitreSection(corps) && i + 1 < lignes.length) {
      const suiv = parserPrefixeBloc(lignes[i + 1]);
      if (suiv.corps.trim() && (prefixeNorm ? suiv.prefixeNorm === prefixeNorm : !/^\s*\[!/.test(suiv.corps))) {
        espacees.push(prefixeBloc.trimEnd());
      }
    }
  }
  return espacees.join("\n").replace(/\n{3,}/g, "\n\n");
}

function nettoyerCorpsPlanification(lignesSection) {
  const estTableauVideOuNon = (bloc) => {
    const dataRows = bloc.filter((c) => !/^\|\s*[-:\s|]+\|\s*$/.test(c));
    return dataRows.every((row) =>
      row
        .replace(/^\||\|$/g, "")
        .split("|")
        .every((cell) => {
          const v = cell.trim();
          return !v || /^(?:oui|non)\.?$/i.test(v);
        })
    );
  };

  const out = [];
  for (let k = 0; k < lignesSection.length; k++) {
    const { corps } = parserPrefixeBloc(lignesSection[k]);
    const t = corps.trim();
    if (!t) {
      out.push(lignesSection[k]);
      continue;
    }
    if (/^\s*\|/.test(t)) {
      const debut = k;
      const bloc = [t];
      while (k + 1 < lignesSection.length && /^\s*\|/.test(parserPrefixeBloc(lignesSection[k + 1]).corps.trim())) {
        k++;
        bloc.push(parserPrefixeBloc(lignesSection[k]).corps.trim());
      }
      if (!estTableauVideOuNon(bloc)) {
        for (let m = debut; m <= k; m++) out.push(lignesSection[m]);
      }
      continue;
    }
    if (/^(?:oui|non)\.?$/i.test(t)) continue;
    if (/^[-•*]\s*$/.test(t)) continue;
    if (/^(?:[-•*]\s*)?(?:Rendez-vous\s+du\s+patient|Autre|Consignes)\s*:?$/i.test(t)) continue;
    out.push(lignesSection[k]);
  }
  return out;
}

function supprimerSectionsInutiles(texte) {
  const ls = texte.split("\n");
  const resultat = [];
  let suppr = 0;

  for (let i = 0; i < ls.length; i++) {
    const { prefixeNorm, corps } = parserPrefixeBloc(ls[i]);
    const titre = corps.trim();
    const estEvenements = /^#{2,6}\s+[ÉéEe]v[eéè]nements\s+marquants\s+au\s+cours\s+du\s+s[eé]jour\s*$/i.test(titre);
    const estPlanif = /^#{2,6}\s+Planification\s+des\s+soins\s*$/i.test(titre);
    if (!estEvenements && !estPlanif) {
      resultat.push(ls[i]);
      continue;
    }

    let j = i + 1;
    while (j < ls.length) {
      const suiv = parserPrefixeBloc(ls[j]);
      if (prefixeNorm ? suiv.prefixeNorm !== prefixeNorm : /^\s*\[!/.test(suiv.corps)) break;
      if (/^\s*#{1,6}\s/.test(suiv.corps)) break;
      j++;
    }

    if (estEvenements) {
      suppr++;
      i = j - 1;
      continue;
    }

    const sectionNettoyee = nettoyerCorpsPlanification(ls.slice(i + 1, j));
    const nonVides = sectionNettoyee.filter((l) => parserPrefixeBloc(l).corps.trim());
    if (nonVides.length === 0) {
      suppr++;
      i = j - 1;
      continue;
    }

    resultat.push(ls[i], ...sectionNettoyee);
    if (sectionNettoyee.length !== j - (i + 1)) suppr++;
    i = j - 1;
  }

  if (!suppr) return { texte, suppr: 0 };

  const out = [];
  for (let i = 0; i < resultat.length; i++) {
    const cur = resultat[i];
    const { prefixeNorm, corps } = parserPrefixeBloc(cur);
    if (!corps.trim()) {
      if (out.length === 0) continue;
      const prev = parserPrefixeBloc(out[out.length - 1]);
      if (!prev.corps.trim() && prev.prefixeNorm === prefixeNorm) continue;
    }
    out.push(cur);
  }
  while (out.length > 0 && !parserPrefixeBloc(out[out.length - 1]).corps.trim()) {
    out.pop();
  }
  return { texte: out.join("\n").replace(/\n{3,}/g, "\n\n"), suppr };
}

function effacer(texte, termes, options = {}) {
  let total = 0;
  for (const t of termes) texte = texte.replace(construireRegex(t, true), () => { total++; return " "; });
  for (const t of termes) texte = morceaux(texte, t, () => total++);
  const nettoye = nettoyerChampsEtTitresVides(texte);
  texte = nettoye.texte;
  total += nettoye.suppr;
  if (total) texte = texte.replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+|[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  if (options.sansTitres) return { texte, total, totalTitres: 0, totalVides: 0 };
  const misEnForme = formaterTitres(texte);
  const sansInutiles = supprimerSectionsInutiles(misEnForme.texte);
  const fusionne = fusionnerTableauxAntecedents(sansInutiles.texte);
  return {
    texte: mettreRubriquesEnGras(fusionne),
    total,
    totalTitres: misEnForme.totalTitres,
    totalVides: misEnForme.totalVides + sansInutiles.suppr,
  };
}

module.exports = class EffaceurPlugin extends Plugin {
  onload() {
    // Bouton en haut à droite de chaque note
    const addAll = () =>
      this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.containerEl.querySelector("." + CLS)) return;
        view.addAction("eraser", "Effacer les termes de SCRIPT et formater les titres", () => this.effacerNote(view)).addClass(CLS);
      });
    this.app.workspace.onLayoutReady(addAll);
    this.registerEvent(this.app.workspace.on("layout-change", addAll));

    this.addCommand({
      id: "effacer-termes",
      name: "Effacer les termes de SCRIPT et formater les titres (sélection ou note entière)",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return false;
        if (!checking) this.effacerNote(view);
        return true;
      },
    });
  }

  onunload() {
    document.querySelectorAll("." + CLS).forEach((b) => b.remove());
  }

  async termes() {
    return lireTermes(this.app);
  }

  async effacerNote(view) {
    const termes = await this.termes();
    if (!termes) { new Notice("Note SCRIPT introuvable dans le coffre"); return; }
    let total = 0;
    let totalTitres = 0;
    let totalVides = 0;
    // Sélection en mode édition : seulement la sélection
    if (view.getMode() === "source" && view.editor.somethingSelected()) {
      const r = effacer(view.editor.getSelection(), termes);
      total = r.total;
      totalTitres = r.totalTitres;
      totalVides = r.totalVides;
      if (total || totalTitres || totalVides) view.editor.replaceSelection(r.texte);
    } else if (view.file) {
      // Note entière par le fichier : l'éditeur caché du mode lecture peut être périmé
      await this.app.vault.process(view.file, (data) => {
        const r = effacer(data, termes);
        total = r.total;
        totalTitres = r.totalTitres;
        totalVides = r.totalVides;
        return r.texte;
      });
    }
    const parties = [`${total} passage(s) effacé(s)`];
    if (totalTitres) parties.push(`${totalTitres} titre(s) mis en forme`);
    if (totalVides) parties.push(`${totalVides} titre(s) vide(s) retiré(s)`);
    new Notice(parties.join(", "));
  }
};

async function lireTermes(app) {
  const notes = app.vault.getMarkdownFiles().filter((n) => n.basename === SOURCE);
  const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
  if (!f) return null;
  return [...(await app.vault.read(f)).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

module.exports._test = { effacer, formaterTitres, lireTermes };
