const { Plugin, TFile } = require("obsidian");

// Émoji ajouté dès qu'on arrête de taper :
// - devant le titre d'un CR (« > [!NOTE]- Scanner crâne 3/12 » → « > [!NOTE]- 📡 Scanner crâne 3/12 »), d'après la note « Émojis des CR »
// - devant un médicament du tableau sous le titre Traitement (« ~~Tramadol 50~~ » → « ~~😩 Tramadol 50~~ »),
//   d'après la note « Émojis des médicaments »
// - devant un antécédent du tableau sous le titre Antécédents : d'après la note « Émojis des antécédents »
//   (ou, dans un ancien tableau en parties « | **🫀 Cardiaques** | < | », l'émoji de sa partie)
// Un émoji doublé (deux PC qui l'ajoutent chacun avant de se synchroniser, pastille entre les deux) est ramené à un seul.
// Les deux notes : tableau « Mots | Émoji », cherchées partout dans le coffre (Générateur d'abord).

const NOTES = { cr: "Émojis des CR", med: "Émojis des médicaments", atcd: "Émojis des antécédents" };
const CELLULE = /^(\|[ \t]*)(~~)?([^|]*)\|/; // 1re case d'une ligne de tableau, barrée ou non
const TITRE = /^(>\s*\[![^\]]+\][+-]?[ \t]+)(\S.*)$/;
const EMOJI = /^\p{Extended_Pictographic}/u;
const PARTIE = /^\|\s*\*\*\s*(\p{Extended_Pictographic}\uFE0F?)?[^|]*\*\*\s*\|\s*<\s*\|/u; // ligne titre d'une partie des antécédents
const ATTENTE = 1000; // ms sans frappe avant d'ajouter l'émoji

const sansAccent = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Règles du tableau : [regex des mots, émoji], dans l'ordre de la note
function lireRegles(texte) {
  const regles = [];
  for (const ligne of texte.split("\n")) {
    if (!/^\s*\|/.test(ligne) || /^\s*\|[\s|:-]+\|\s*$/.test(ligne)) continue;
    const c = ligne.trim().replace(/^\||\|$/g, "").split("|").map((x) => x.trim());
    if (c.length < 2 || !c[1] || sansAccent(c[0]) === "mots") continue;
    // Mot en majuscules (ASP, RP, IDE) : mot entier ; sinon début d'un mot (« kine » trouve « Kinésithérapie »)
    const mots = c[0].split("/").map((m) => m.trim()).filter(Boolean).map((m) => {
      const entier = /\p{Lu}/u.test(m) && m === m.toUpperCase();
      return echapper(sansAccent(m)).replace(/\s+/g, "\\s+") + (entier ? "(?![\\p{L}\\d])" : "");
    });
    if (!mots.length) continue;
    // Précédé d'un début de titre ou d'un caractère qui n'est ni lettre ni chiffre
    const re = new RegExp("(?:^|[^\\p{L}\\d])(?:" + mots.join("|") + ")", "u");
    regles.push([re, c[1]]);
  }
  return regles;
}

// Balises en tête du texte (pastille rouge « <span class="pastille"></span> ») : l'émoji se place après elles,
// et c'est le texte qui les suit qui dit s'il y a déjà un émoji. Renvoie [position d'insertion, texte après les balises]
function apresBalises(texte, debut) {
  const b = texte.match(/^\s*(?:<[^>]*>\s*)*/)[0];
  return [debut + b.length, texte.slice(b.length).trim()];
}

// Émoji écrit deux fois de suite, avec ou sans pastille (« 💧 <span class="pastille"></span>💧 NaCl ») : un seul gardé
const DOUBLE = /^((?:>\s*\[![^\]]+\][+-]?|\|)[ \t]*(?:~~)?)((?:<[^>]*>\s*)*)(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s*((?:<[^>]*>\s*)*)\3\s*/u;
function sansDouble(ligne) {
  let l = ligne;
  for (let m; (m = l.match(DOUBLE)); ) l = m[1] + (m[2] || m[4]) + m[3] + " " + l.slice(m[0].length);
  return l;
}

function emojiPour(titre, regles) {
  const t = sansAccent(titre);
  for (const [re, emo] of regles) if (re.test(t)) return emo;
  return "";
}

module.exports = class CrEmojisPlugin extends Plugin {
  onload() {
    this.regles = {};
    this.minuteur = null;
    this.registerEvent(this.app.vault.on("modify", (f) => {
      if (!(f instanceof TFile)) return;
      for (const [k, nom] of Object.entries(NOTES)) if (f.basename === nom) delete this.regles[k];
    }));
    // Heure de la dernière saisie faite dans ce PC (frappe, collage, dépôt), fenêtres détachées comprises :
    // c'est elle, et non le focus de la fenêtre, qui distingue une modification locale d'une arrivée par Sync.
    // Avec le focus, un CR collé puis un retour aussitôt vers le logiciel du dossier restait sans émoji
    this.saisie = 0;
    const ecouter = (doc) => {
      for (const ev of ["beforeinput", "keydown", "paste", "drop"]) this.registerDomEvent(doc, ev, () => { this.saisie = Date.now(); }, true);
    };
    ecouter(document);
    this.registerEvent(this.app.workspace.on("window-open", (win) => ecouter(win.doc)));
    this.registerEvent(this.app.workspace.on("editor-change", (editor) => {
      clearTimeout(this.minuteur);
      this.minuteur = setTimeout(() => this.completer(editor).catch((e) => console.error("Outils hospit, émojis automatiques", e)), ATTENTE);
    }));
  }

  onunload() {
    clearTimeout(this.minuteur);
  }

  async chargerRegles(k) {
    if (this.regles[k]) return this.regles[k];
    const notes = this.app.vault.getMarkdownFiles().filter((n) => n.basename === NOTES[k]);
    const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
    this.regles[k] = f ? lireRegles(await this.app.vault.cachedRead(f)) : [];
    return this.regles[k];
  }

  async completer(editor) {
    // Pas pendant un passage précédent (règles en cours de lecture : le même émoji serait ajouté deux fois),
    // ni sans saisie locale récente : une note modifiée sur un autre PC et arrivée par Sync y recevrait
    // aussi l'émoji, et les deux ajouts se cumuleraient
    if (this.enCours || Date.now() - this.saisie > ATTENTE + 2000) return;
    this.enCours = true;
    try {
      const n = editor.lineCount();
      // Lignes sans émoji à compléter : [ligne, texte, position d'insertion, texte à reconnaître, règles]
      // Rien à faire sans candidat : on évite de lire les notes de règles à chaque frappe
      const cands = [];
      let traitement = false;
      let antecedents = false;
      let partie = ""; // émoji de la partie en cours (vide pour « Autres »)
      for (let i = 0; i < n; i++) {
        let l = editor.getLine(i);
        if (/^#{1,6}\s/.test(l)) {
          traitement = /traitement/i.test(l);
          antecedents = /antécédents/i.test(l);
          partie = "";
          continue;
        }
        if (traitement || antecedents || l.startsWith(">")) {
          const propre = sansDouble(l);
          if (propre !== l) {
            editor.replaceRange(propre, { line: i, ch: 0 }, { line: i, ch: l.length });
            l = propre;
          }
        }
        const m = l.match(TITRE);
        if (m) {
          const [pos, texte] = apresBalises(m[2], m[1].length);
          if (texte && !EMOJI.test(texte)) cands.push([i, l, pos, texte, "cr"]);
          continue;
        }
        const t = antecedents && l.match(PARTIE);
        if (t) { partie = t[1] || ""; continue; }
        if (!traitement && !antecedents) continue;
        const c = l.match(CELLULE);
        if (!c || /^\s*\|[\s|:-]+\|\s*$/.test(l)) continue;
        const [pos, brut] = apresBalises(c[3], c[1].length + (c[2] ? 2 : 0));
        const nom = brut.replace(/~~/g, "").trim();
        // Case vide, fusionnée (< ^), titre en gras ou déjà avec émoji : rien
        if (!nom || /^[<^]$/.test(nom) || /^\*\*/.test(nom) || EMOJI.test(nom)) continue;
        cands.push([i, l, pos, nom, traitement ? "med" : partie ? "" : "atcd", partie]);
      }
      for (const [i, l, pos, texte, k, deLaPartie] of cands) {
        const regles = k ? await this.chargerRegles(k) : null;
        if (editor.getLine(i) !== l) continue; // ligne modifiée entretemps
        const emo = k ? emojiPour(k === "atcd" ? texte.split(/<br/i)[0] : texte, regles) : deLaPartie;
        if (emo) editor.replaceRange(emo + " ", { line: i, ch: pos });
      }
    } finally {
      this.enCours = false;
    }
  }
};

module.exports._test = { PARTIE, sansDouble, lireRegles, emojiPour, CELLULE, apresBalises };
