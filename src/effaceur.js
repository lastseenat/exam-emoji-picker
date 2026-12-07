const { MarkdownView, Notice, Plugin } = require("obsidian");

// Efface de la note les termes listés dans la note SCRIPT (à la racine du coffre), relue à chaque usage.
// Chaque passage "entre guillemets" de SCRIPT est un terme : X = un mot (numéro de page),
// XX, XXX… = n'importe quel texte sur la ligne, les espaces tolèrent aussi les sauts de ligne.
// Un terme ne s'efface que s'il occupe des lignes entières (évite d'effacer « 1 / 2 » au milieu d'une phrase).

const CLS = "outils-effaceur";
const SOURCE = "SCRIPT.md";

function construireRegex(terme) {
  const motif = terme.trim().split(/(X+|\s+)/).filter((p) => p !== "").map((p) => {
    if (p === "X") return "\\S+";
    if (/^X+$/.test(p)) return "[^\\n]+?";
    if (/^\s+$/.test(p)) return "\\s+";
    return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("");
  return new RegExp("^[ \\t]*" + motif + "[ \\t]*(?:\\r?\\n|$)", "gm");
}

function effacer(texte, termes) {
  let total = 0;
  for (const t of termes) texte = texte.replace(construireRegex(t), () => { total++; return ""; });
  return { texte: total ? texte.replace(/\n{3,}/g, "\n\n") : texte, total };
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
