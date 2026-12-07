const { MarkdownView, Notice, Plugin } = require("obsidian");

// Efface de la note les termes listés dans la note SCRIPT (à la racine du coffre), relue à chaque usage.
// Chaque passage "entre guillemets" de SCRIPT est un terme, effacé là où il se trouve dans la ligne
// (les courriers collés tiennent souvent sur une seule ligne de plusieurs milliers de caractères) :
// - X = un nombre (numéro de page « 1 / 3 »)
// - XX, XXX… au début ou à la fin du terme = un nom (« DUPONT Jean », « CAIS, Sandra ») ou sinon un mot (date, IPP)
// - XX, XXX… au milieu = un court texte jusqu'à la suite du terme (« 05/12/2026 11:08:56 » dans « Mot du XX - XX »)
// - un espace = un ou plusieurs espaces ou sauts de ligne, avec un deux-points permis avant (« Patient: »)

const CLS = "outils-effaceur";
const SOURCE = "SCRIPT.md";

const MAJ = "A-ZÀ-ÖØ-Þ";
const NOM = `[${MAJ}][${MAJ}'’-]+(?:\\s+[${MAJ}][${MAJ}'’-]+)*,?\\s+[${MAJ}][a-zß-öø-ÿ'’]+(?:-[${MAJ}][a-zß-öø-ÿ'’]+)?`;
const BORD = `(?:${NOM}|\\S+?)`;

function construireRegex(terme) {
  const parties = terme.trim().split(/(X+|\s+)/).filter((p) => p !== "");
  const motif = parties.map((p, i) => {
    if (p === "X") return "\\d+";
    if (/^X+$/.test(p)) {
      if (i === parties.length - 1) return `(?:${NOM}|\\S+)`;
      return i === 0 ? BORD : "[^\\n]{1,60}?";
    }
    if (/^\s+$/.test(p)) return ":?\\s+";
    return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("");
  // Bornes : pas d'effacement au milieu d'un mot
  return new RegExp("(?<![\\p{L}\\d])" + motif + "(?![\\p{L}\\d])", "gu");
}

function effacer(texte, termes) {
  let total = 0;
  for (const t of termes) texte = texte.replace(construireRegex(t), () => { total++; return " "; });
  if (total) texte = texte.replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+|[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  return { texte, total };
}

module.exports = class EffaceurPlugin extends Plugin {
  onload() {
    // Bouton en haut à droite de chaque note
    const addAll = () =>
      this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.containerEl.querySelector("." + CLS)) return;
        view.addAction("eraser", "Effacer les termes de SCRIPT", () => this.effacerNote(view)).addClass(CLS);
      });
    this.app.workspace.onLayoutReady(addAll);
    this.registerEvent(this.app.workspace.on("layout-change", addAll));

    this.addCommand({
      id: "effacer-termes",
      name: "Effacer les termes de SCRIPT (sélection ou note entière)",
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
    const f = this.app.vault.getAbstractFileByPath(SOURCE);
    if (!f) return null;
    return [...(await this.app.vault.read(f)).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  }

  async effacerNote(view) {
    const termes = await this.termes();
    if (!termes) { new Notice("Note SCRIPT introuvable à la racine du coffre"); return; }
    let total = 0;
    // Sélection en mode édition : seulement la sélection
    if (view.getMode() === "source" && view.editor.somethingSelected()) {
      const r = effacer(view.editor.getSelection(), termes);
      total = r.total;
      if (total) view.editor.replaceSelection(r.texte);
    } else if (view.file) {
      // Note entière par le fichier : l'éditeur caché du mode lecture peut être périmé
      await this.app.vault.process(view.file, (data) => {
        const r = effacer(data, termes);
        total = r.total;
        return r.texte;
      });
    }
    new Notice(total + " passage(s) effacé(s)");
  }
};
