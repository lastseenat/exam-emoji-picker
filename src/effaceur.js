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
  // Accepte « Diagnostic clinique » ou « Diagnostics cliniques » (avec majuscule initiale)
  if (titre === "Diagnostic clinique") {
    return "Diagnostics?\\s+[Cc]liniques?";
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
      if (suiv.prefixeNorm !== prefixeNorm) {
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
  const parties = terme.trim().split(/(X+|\s+)/).filter((p) => p !== "");
  const motif = parties.map((p, i) => {
    if (p === "X") return "\\d+";
    if (/^X+$/.test(p)) {
      if (i === parties.length - 1) return `(?:${NOM}|\\S+)`;
      return i === 0 ? BORD : "[^\\n]{1,60}?";
    }
    if (/^\s+$/.test(p)) return ":?\\s+";
    if (!souple) return echapper(p);
    if (/^né$/i.test(p)) return `${sansCasse(p)}(?:e|\\(e\\))?(?:\\s+[${MAJ}][${MAJ}'’-]*(?![\\p{L}]))*`;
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
    t === "Diagnostic clinique" ? "Diagnostics?\\s+cliniques?" : motifTitre(t)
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
    for (let passe = 0, change = true; passe < 5 && change; passe++) {
      change = false;
      for (let i = 0; i + min <= mots.length; ) {
        let pris = 0;
        for (let j = mots.length; j >= i + min && /^\p{Lu}/u.test(mots[i]); j--) {
          const candidat = mots.slice(i, j).join(" ");
          if (TITRES_PROTEGES.has(normaliserComparaison(candidat))) continue;
          const re = construireRegex(candidat);
          if (re.test(texte)) {
            texte = texte.replace(construireRegex(candidat), () => { compter(); return " "; });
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

function effacer(texte, termes) {
  let total = 0;
  for (const t of termes) texte = texte.replace(construireRegex(t, true), () => { total++; return " "; });
  for (const t of termes) texte = morceaux(texte, t, () => total++);
  if (total) texte = texte.replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+|[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  const misEnForme = formaterTitres(texte);
  return {
    texte: misEnForme.texte,
    total,
    totalTitres: misEnForme.totalTitres,
    totalVides: misEnForme.totalVides,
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
    const notes = this.app.vault.getMarkdownFiles().filter((n) => n.basename === SOURCE);
    const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
    if (!f) return null;
    return [...(await this.app.vault.read(f)).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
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

module.exports._test = { effacer, formaterTitres };
