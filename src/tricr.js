const { MarkdownView, Notice, Plugin, TFile } = require("obsidian");

// Tri des CR sous les titres « CR » et « CR ancien » : par date, ou par type (émoji, dans l'ordre de la note
// « Émojis des CR ») puis par date. Chaque titre est trié à part, mais un clic les trie tous.

const TITRE_CR = /^#{1,6}\s.*(?:^|[^\p{L}])CR(?![\p{L}])/u;
const TITRE_NOTE = /^#{1,6}\s/;
const DEBUT_CR = /^>\s*\[![^\]]+\][+-]?\s*(.*)$/;
const GROUPE_EMOJI = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)/u;
const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

const simple = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const emojiDe = (titre) => ((titre.trim().match(GROUPE_EMOJI) || [, ""])[1]).replace(/️/g, "");

// Première date du titre, en nombre aaaammjj ; null sans date. Sans année : la plus proche dans le passé
// (une date à plus de 2 mois dans le futur est de l'année d'avant, comme dans le tableau des jours)
function dateDuTitre(titre, aujourdhui = new Date()) {
  const t = simple(titre);
  const num = (a, m, j) => (m >= 1 && m <= 12 && j <= 31 ? a * 10000 + m * 100 + j : null);
  const annee = (t.match(/\b(20\d\d)\b/) || [])[1];
  const sansAnnee = (m, j) => {
    if (annee) return +annee;
    const a = aujourdhui.getFullYear();
    return new Date(a, m - 1, j || 1) - aujourdhui > 60 * 864e5 ? a - 1 : a;
  };
  let x = t.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/);
  if (x) return num(x[3] ? (x[3].length === 2 ? 2000 + +x[3] : +x[3]) : sansAnnee(+x[2], +x[1]), +x[2], +x[1]);
  x = t.match(/(?<![\d/])(\d{1,2})\/(20\d\d)/);
  if (x) return num(+x[2], +x[1], 0);
  const k = MOIS.findIndex((m) => new RegExp("\\b" + m + "\\b").test(t));
  return k < 0 ? null : num(sansAnnee(k + 1, 0), k + 1, 0);
}

// Ligne du premier titre CR, ou -1
const premierTitreCR = (ls) => ls.findIndex((l) => TITRE_CR.test(l));

// Texte de la note avec les CR triés (mode « date », « date-inverse » ou « emoji »), ou null si rien ne change.
// ordre : émojis dans l'ordre voulu. seul : numéro de la ligne du seul titre à trier (tous sinon)
function trierCR(text, mode, ordre = [], seul = -1, aujourdhui = new Date()) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < ls.length; ) {
    out.push(ls[i]);
    const trier = TITRE_CR.test(ls[i]) && (seul < 0 || seul === i);
    i++;
    if (!trier) continue;
    let fin = i;
    while (fin < ls.length && !TITRE_NOTE.test(ls[fin])) fin++;
    // Un CR va de son titre au titre de CR suivant : le texte collé sans « > » sous un encadré le suit
    const avant = [];
    const blocs = [];
    for (; i < fin; i++) {
      const m = ls[i].match(DEBUT_CR);
      if (m) blocs.push({ titre: m[1], lignes: [ls[i]], k: blocs.length });
      else (blocs.length ? blocs[blocs.length - 1].lignes : avant).push(ls[i]);
    }
    const rang = (b) => {
      const e = emojiDe(b.titre);
      const k = ordre.indexOf(e);
      return e ? (k < 0 ? 900 : k) : 1000;
    };
    const cles = blocs.map((b) => ({ b, r: mode === "emoji" ? rang(b) : 0, e: mode === "emoji" ? emojiDe(b.titre) : "", d: dateDuTitre(b.titre, aujourdhui) ?? 99999999 }));
    // Ordre inverse : seules les dates sont retournées, les CR sans date restent à la fin
    const parDate = (x, y) => (mode === "date-inverse" && x.d < 99999999 && y.d < 99999999 ? y.d - x.d : x.d - y.d);
    cles.sort((x, y) => x.r - y.r || (x.e < y.e ? -1 : x.e > y.e ? 1 : 0) || parDate(x, y) || x.b.k - y.b.k);
    if (cles.every((c, n) => c.b.k === n)) {
      out.push(...ls.slice(fin - avant.length - blocs.reduce((s, b) => s + b.lignes.length, 0), fin));
      continue;
    }
    // Les lignes vides restent à leur place entre les CR, une au moins : deux encadrés collés n'en feraient qu'un
    const vides = blocs.map((b) => {
      let n = 0;
      while (b.lignes.length > 1 && !b.lignes[b.lignes.length - 1].trim()) { b.lignes.pop(); n++; }
      return n;
    });
    out.push(...avant);
    cles.forEach((c, n) => out.push(...c.b.lignes, ...Array(Math.max(vides[n], n < cles.length - 1 || fin < ls.length ? 1 : 0)).fill("")));
  }
  const res = out.join(nl);
  return res === text ? null : res;
}

module.exports = class TriCrPlugin extends Plugin {
  onload() {
    this.constructor.instance = this; // appelé par les boutons des titres (titres.js)
    for (const [mode, nom] of [["date", "Trier les CR par date"], ["emoji", "Trier les CR par type (émoji), puis par date"]]) {
      this.addCommand({
        id: "trier-cr-" + mode,
        name: nom,
        checkCallback: (checking) => {
          const view = this.app.workspace.getActiveViewOfType(MarkdownView);
          if (!view || !view.file) return false;
          if (!checking) this.trier(view, view.file.path, mode);
          return true;
        },
      });
    }
  }

  async ordre() {
    const { lireRegles } = MODULES.cremojis._test;
    const notes = this.app.vault.getMarkdownFiles().filter((n) => n.basename === "Émojis des CR");
    const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
    return f ? [...new Set(lireRegles(await this.app.vault.cachedRead(f)).map(([, e]) => emojiDe(e)))] : [];
  }

  async trier(view, path, mode) {
    const ordre = await this.ordre();
    // Par date : du plus ancien au plus récent ; déjà dans cet ordre, le même bouton l'inverse
    let inverse = false;
    const calcul = (t) => {
      const r = trierCR(t, mode, ordre);
      inverse = r === null && mode === "date";
      return inverse ? trierCR(t, "date-inverse", ordre) : r;
    };
    let fait = false;
    if (view && view.getMode() === "source" && view.editor) {
      // Lignes entières : un remplacement coupé au caractère près peut tomber au milieu d'un émoji
      const old = view.editor.getValue();
      const neu = calcul(old);
      if (neu !== null) {
        fait = true;
        const a = old.split("\n"), b = neu.split("\n");
        let d = 0;
        while (d < a.length && a[d] === b[d]) d++;
        let fa = a.length - 1, fb = b.length - 1;
        while (fa > d && fb > d && a[fa] === b[fb]) { fa--; fb--; }
        view.editor.replaceRange(b.slice(d, fb + 1).join("\n"), { line: d, ch: 0 }, { line: fa, ch: a[fa].length });
      }
    } else {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      await this.app.vault.process(file, (t) => {
        const neu = calcul(t);
        fait = neu !== null;
        return fait ? neu : t;
      });
    }
    new Notice(!fait ? "CR déjà dans cet ordre" : mode !== "date" ? "CR triés par type" : inverse ? "CR triés du plus récent au plus ancien" : "CR triés du plus ancien au plus récent");
  }
};

module.exports._test = { premierTitreCR, trierCR, dateDuTitre, emojiDe };
