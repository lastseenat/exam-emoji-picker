const { MarkdownView, Notice, Plugin } = require("obsidian");

// Efface de la note les termes listés dans la note SCRIPT (où qu'elle soit dans le coffre, Générateur d'abord), relue à chaque usage.
// Chaque passage "entre guillemets" de SCRIPT est un terme, effacé là où il se trouve dans la ligne
// (les courriers collés tiennent souvent sur une seule ligne de plusieurs milliers de caractères) :
// - X = un nombre (numéro de page « 1 / 3 »)
// - XX, XXX… au début ou à la fin du terme = un nom (« DUPONT Jean », « CAIS, Sandra ») ou sinon un mot (date, IPP)
// - XX, XXX… au milieu = un court texte jusqu'à la suite du terme (« 05/12/2026 11:08:56 » dans « Mot du XX - XX »)
// - un espace = un ou plusieurs espaces ou sauts de ligne, avec un deux-points permis avant (« Patient: »)

const CLS = "outils-effaceur";
const SOURCE = "SCRIPT";

const MAJ = "A-ZÀ-ÖØ-Þ";
const NOM = `[${MAJ}][${MAJ}'’-]+(?:\\s+[${MAJ}][${MAJ}'’-]+)*,?\\s+[${MAJ}][a-zß-öø-ÿ'’]+(?:-[${MAJ}][a-zß-öø-ÿ'’]+)?`;
const BORD = `(?:${NOM}|\\S+?)`;

const echapper = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Majuscules et minuscules indifférentes, pour le texte du terme seulement (les noms gardent les leurs)
const sansCasse = (p) => Array.from(p, (c) => {
  const bas = c.toLowerCase(), haut = c.toUpperCase();
  return bas !== haut && haut.length === 1 ? `[${bas}${haut}]` : echapper(c);
}).join("");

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
function morceaux(texte, terme, compter) {
  const blocs = terme.trim().split(/\s*\bX+\b\s*/).map((b) => b.replace(/^[\s,:-]+|[\s,:-]+$/g, "")).filter(Boolean);
  const min = 3;
  for (const bloc of blocs) {
    const mots = bloc.split(/\s+/);
    for (let passe = 0, change = true; passe < 5 && change; passe++) {
      change = false;
      for (let i = 0; i + min <= mots.length; ) {
        let pris = 0;
        for (let j = mots.length; j >= i + min && /^\p{Lu}/u.test(mots[i]); j--) {
          const re = construireRegex(mots.slice(i, j).join(" "));
          if (re.test(texte)) {
            texte = texte.replace(construireRegex(mots.slice(i, j).join(" ")), () => { compter(); return " "; });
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
    const notes = this.app.vault.getMarkdownFiles().filter((n) => n.basename === SOURCE);
    const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
    if (!f) return null;
    return [...(await this.app.vault.read(f)).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  }

  async effacerNote(view) {
    const termes = await this.termes();
    if (!termes) { new Notice("Note SCRIPT introuvable dans le coffre"); return; }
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
