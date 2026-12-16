const { MarkdownView, Plugin, setIcon } = require("obsidian");

// Boutons juste après les titres de la note, au même endroit en mode lecture et en mode modification
// (dans les tableaux, ils bougeaient avec la largeur des colonnes et leurs clics se mêlaient à ceux du tableau) :
// - Antécédents : trier, afficher ou masquer les boutons Copier des cases ;
// - Traitement : trier, masquer les médicaments arrêtés, copier (mode modification ; en lecture, Copier est déjà à droite) ;
// - CR (premier titre) : trier par date ou par type ;
// - chaque question sous « ## Analyse » : « Lu », qui la range dans la note Questions de la semaine (lu.js).

const TITRE = /^#{1,6}\s/;
const UNIQUE = /^\s*\|\s*\*\*\s*(Antécédents|Traitement)\s*\*\*\s*\|/;

// Titres qui reçoivent des boutons : [{ ligne, sorte }], un seul par sorte, et seulement si leur tableau est au
// format actuel (un seul tableau, titré « Antécédents » ou « Traitement »)
function titresDe(ls) {
  const out = [];
  const vus = new Set();
  const cr = MODULES.tricr._test.premierTitreCR(ls);
  const lu = new Set(MODULES.lu._test.questions(ls));
  for (let i = 0; i < ls.length; i++) {
    if (!TITRE.test(ls[i])) continue;
    if (lu.has(i)) { out.push({ ligne: i, sorte: "lu", titre: ls[i] }); continue; }
    if (i === cr) { out.push({ ligne: i, sorte: "cr" }); continue; }
    const sorte = /Antécédents/i.test(ls[i]) ? "antecedents" : /Traitement/i.test(ls[i]) ? "traitement" : "";
    if (!sorte || vus.has(sorte)) continue;
    for (let k = i + 1; k < ls.length && !TITRE.test(ls[k]); k++) {
      const m = ls[k].match(UNIQUE);
      if (!m) continue;
      if ((m[1] === "Traitement") === (sorte === "traitement")) {
        vus.add(sorte);
        out.push({ ligne: i, sorte });
      }
      break;
    }
  }
  return out;
}

module.exports = class TitresPlugin extends Plugin {
  onload() {
    this.register(() => document.querySelectorAll(".titre-boutons").forEach((b) => b.remove()));
    this.registerMarkdownPostProcessor((el, ctx) => {
      const h = el.querySelector("h1, h2, h3, h4, h5, h6");
      const info = h && ctx.getSectionInfo(el);
      if (!info || h.querySelector(":scope > .titre-boutons")) return;
      const t = titresDe(info.text.split(/\r?\n/)).find((x) => x.ligne === info.lineStart);
      if (t) h.append(this.boutons(t.sorte, ctx.sourcePath, true, t.titre));
    });
    // Mode modification : posés par l'éditeur au bout de la ligne du titre
    try {
      this.registerEditorExtension(this.extension());
    } catch (e) {
      console.error("Outils hospit, boutons des titres en mode modification", e);
    }
  }

  vueDe(el) {
    return this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
      .find((v) => v instanceof MarkdownView && v.containerEl.contains(el));
  }

  bouton(groupe, icone, nom, agir) {
    const btn = createEl("button", { cls: "titre-bouton clickable-icon", attr: { type: "button", "aria-label": nom } });
    setIcon(btn, icone);
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      agir(this.vueDe(btn));
    });
    groupe.append(btn);
  }

  boutons(sorte, path, lecture, titre) {
    const groupe = createEl("span", { cls: "titre-boutons" });
    if (sorte === "lu") {
      this.bouton(groupe, "check", "Lu : ranger dans la note Questions de la semaine", (view) => MODULES.lu.instance.lu(view, titre));
      groupe.firstChild.classList.add("bouton-lu");
      groupe.firstChild.createSpan({ text: "Lu" });
      return groupe;
    }
    if (sorte === "cr") {
      const trier = (mode) => (view) => MODULES.tricr.instance.trier(view, view && view.file ? view.file.path : path, mode);
      this.bouton(groupe, "calendar-arrow-down", "Trier les CR par date (recliquer pour inverser)", trier("date"));
      this.bouton(groupe, "shapes", "Trier les CR par type (émoji), puis par date", trier("emoji"));
      return groupe;
    }
    const nom = sorte === "traitement" ? "Traitement" : "Antécédents";
    this.bouton(groupe, "arrow-up-narrow-wide", "Trier (par émoji, barrés en haut)", (view) => {
      if (view && view.file) MODULES.tableaux.instance.runSort(view, view.file, (t) => (t.header.match(UNIQUE) || [])[1] === nom);
    });
    const filtres = MODULES.filtres;
    filtres.prototype.addBascule.call(this, groupe, sorte === "traitement" ? "arretes" : "copies");
    if (sorte === "traitement" && !lecture) filtres._test.copyButton(groupe, (ls) => filtres._test.traitement(ls, true), this.app, path, true);
    return groupe;
  }

  extension() {
    const { Decoration, ViewPlugin, WidgetType } = require("@codemirror/view");
    const titres = this;
    class Boutons extends WidgetType {
      constructor(sorte, titre) {
        super();
        this.sorte = sorte;
        this.titre = titre;
      }
      eq(autre) { return autre.sorte === this.sorte && autre.titre === this.titre; }
      toDOM() { return titres.boutons(this.sorte, "", false, this.titre); }
      ignoreEvent() { return true; }
    }
    const decorer = (cm) => Decoration.set(titresDe(cm.state.doc.toString().split("\n"))
      .map((t) => Decoration.widget({ widget: new Boutons(t.sorte, t.titre), side: 1 }).range(cm.state.doc.line(t.ligne + 1).to)));
    return ViewPlugin.fromClass(class {
      constructor(cm) { this.decorations = decorer(cm); }
      update(u) { if (u.docChanged) this.decorations = decorer(u.view); }
    }, { decorations: (v) => v.decorations });
  }
};

module.exports._test = { titresDe, UNIQUE };
