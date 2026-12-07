const { Plugin, TFile } = require("obsidian");

// Émoji ajouté devant le titre d'un CR (« > [!NOTE]- Scanner crâne 3/12 » → « > [!NOTE]- 📡 Scanner crâne 3/12 »)
// d'après la note « Émojis des CR » (tableau « Mots | Émoji »), dès qu'on arrête de taper.

const NOM = "Émojis des CR";
const TITRE = /^(>\s*\[![^\]]+\][+-]?[ \t]+)(\S.*)$/;
const EMOJI = /^\p{Extended_Pictographic}/u;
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

function emojiPour(titre, regles) {
  const t = sansAccent(titre);
  for (const [re, emo] of regles) if (re.test(t)) return emo;
  return "";
}

module.exports = class CrEmojisPlugin extends Plugin {
  onload() {
    this.regles = null;
    this.minuteur = null;
    this.registerEvent(this.app.vault.on("modify", (f) => { if (f instanceof TFile && f.basename === NOM) this.regles = null; }));
    this.registerEvent(this.app.workspace.on("editor-change", (editor) => {
      clearTimeout(this.minuteur);
      this.minuteur = setTimeout(() => this.completer(editor).catch((e) => console.error("Outils hospit, émojis des CR", e)), ATTENTE);
    }));
  }

  onunload() {
    clearTimeout(this.minuteur);
  }

  async chargerRegles() {
    if (this.regles) return this.regles;
    const notes = this.app.vault.getMarkdownFiles().filter((n) => n.basename === NOM);
    const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
    this.regles = f ? lireRegles(await this.app.vault.cachedRead(f)) : [];
    return this.regles;
  }

  async completer(editor) {
    const n = editor.lineCount();
    // Rien à faire sans titre de callout : on évite de lire la note des règles à chaque frappe
    const lignes = [];
    for (let i = 0; i < n; i++) {
      const m = editor.getLine(i).match(TITRE);
      if (m && !EMOJI.test(m[2])) lignes.push([i, m]);
    }
    if (!lignes.length) return;
    const regles = await this.chargerRegles();
    for (const [i, m] of lignes) {
      if (editor.getLine(i) !== m[0]) continue; // ligne modifiée entretemps
      const emo = emojiPour(m[2], regles);
      if (emo) editor.replaceRange(emo + " ", { line: i, ch: m[1].length });
    }
  }
};

module.exports._test = { lireRegles, emojiPour };
