const { Modal, Notice, Plugin, apiVersion } = require("obsidian");

// Un seul plugin : chaque module (MODULES, écrit par build.cjs) est chargé comme un enfant, et déchargé avec lui.
// Un module qui plante au chargement n'empêche plus les autres ; la commande Diagnostic dit lequel et pourquoi.

const INVISIBLES = /[​⁠﻿]/g;
const propre = (el) => (el.textContent || "").replace(INVISIBLES, "").trim();

// a plus ancien que b (« 1.2.10 » < « 2.0.3 »)
function plusAncien(a, b) {
  const x = String(a || "").split(".").map((n) => parseInt(n, 10) || 0);
  const y = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  }
  return false;
}

module.exports = class OutilsHospitPlugin extends Plugin {
  onload() {
    this.etatModules = [];
    for (const [nom, Module] of Object.entries(MODULES)) {
      const k = this.etatModules.push([nom, "chargé"]) - 1;
      const echec = (err) => {
        this.etatModules[k] = [nom, "ERREUR : " + (err && err.message ? err.message : err)];
        console.error("Outils hospit, module " + nom, err);
      };
      // Chargé à la main plutôt que par addChild : le chargement d'un Plugin est asynchrone,
      // son erreur arrive comme une promesse rejetée qu'addChild laisserait passer sans rien dire
      try {
        const child = new Module(this.app, this.manifest);
        this.register(() => child.unload());
        Promise.resolve(child.load()).catch(echec);
      } catch (err) {
        echec(err);
      }
    }
    this.addCommand({ id: "diagnostic", name: "Diagnostic", callback: () => this.diagnostic() });
    // Sheets Extended trop ancien sur ce PC : dit une fois au démarrage, puisque personne ne lance le Diagnostic
    this.app.workspace.onLayoutReady(() => {
      const avis = this.avisSheets();
      if (avis) new Notice("Outils hospit : " + avis, 20000);
    });
  }

  // Sheets Extended (cases fusionnées) : les versions 1.x reconstruisent les tableaux du mode lecture
  // (deux lignes vides en tête, cases remplies en différé) ; avant la 2.0.3, les cases fusionnées
  // ne marchent plus en mode modification depuis Obsidian 1.13. Les modules suivent, mais mieux vaut le mettre à jour.
  avisSheets() {
    const p = this.app.plugins;
    if (!p || !p.enabledPlugins || !p.enabledPlugins.has("sheets") || !p.manifests || !p.manifests.sheets) return "";
    const v = p.manifests.sheets.version || "";
    const ancien = plusAncien(v, "2.0.0") || (plusAncien(v, "2.0.3") && !plusAncien(apiVersion, "1.13.0"));
    if (!ancien) return "";
    return "Sheets Extended est en version " + v + " sur ce PC. Mettez-le à jour : Réglages, Modules complémentaires, Vérifier les mises à jour.";
  }

  diagnostic() {
    const v = (typeof process !== "undefined" && process.versions) || {};
    const p = this.app.plugins || {};
    const version = (id) => (p.manifests && p.manifests[id] ? p.manifests[id].version : "?");
    const actifs = [...(p.enabledPlugins || [])].sort().map((id) => id + " " + version(id));
    const lignes = [
      "Outils hospit " + this.manifest.version + " (dossier " + this.manifest.dir + ")",
      "Obsidian " + apiVersion + ", Electron " + (v.electron || "?") + ", Chrome " + (v.chrome || "?"),
      "Modules complémentaires actifs : " + (actifs.join(", ") || "aucun"),
    ];
    const avis = this.avisSheets();
    if (avis) lignes.push("À faire : " + avis);
    lignes.push("", ...this.etatModules.map(([n, e]) => n + " : " + e), "");

    const leaf = this.app.workspace.activeLeaf;
    const vue = leaf && leaf.view;
    if (vue && vue.file && vue.containerEl) {
      const lecture = vue.getMode && vue.getMode() === "preview";
      // Seulement les tableaux du mode affiché : l'autre mode, caché, a aussi les siens
      const root = vue.containerEl.querySelector(lecture ? ".markdown-reading-view" : ".markdown-source-view") || vue.containerEl;
      const tables = [...root.querySelectorAll("table")];
      const examens = tables.filter((t) => [...t.rows].slice(0, 4).some((r) => [...r.cells].some((c) => propre(c) === "Examen")));
      lignes.push("Note : " + vue.file.basename + " (mode " + (lecture ? "lecture" : "modification") + ")");
      lignes.push("Tableaux affichés : " + tables.length + ", dont tableau des examens : " + examens.length);
      examens.forEach((t, k) => {
        const avant = t.previousElementSibling;
        const barre = avant && avant.classList.contains("exam-filtre-barre") ? avant : null;
        const vides = [...t.rows].filter((r) => !r.cells.length).length;
        const entete = t.querySelector("thead tr") || [...t.rows].find((r) => r.cells.length);
        lignes.push(
          "Examens " + (k + 1) + " : " + t.rows.length + " lignes dont " + vides + " vides, en-tête " + (t.tHead ? "dans thead" : "hors thead") +
            " (« " + (entete ? [...entete.cells].slice(0, 3).map(propre).join(" | ") : "") + " »)"
        );
        lignes.push(
          "  Sheets : " + ([t.id, t.dataset.sheetsProcessed && "traité"].filter(Boolean).join(", ") || "rien") +
            " ; filtre : " + (t.dataset.examFiltreFait ? "posé" : "absent") + (t.dataset.examFiltreMesure ? ", mesuré" : "") +
            " ; barre : " + (barre ? barre.querySelectorAll(".exam-filtre-bouton").length + " bouton(s) de catégorie" : "absente")
        );
        // Où sont les lignes et quelles catégories le filtre y trouve
        const t2 = MODULES.filtres && MODULES.filtres._test;
        const corps = t2 ? t2.corpsDe(t) : [];
        const cats = t2 ? [...new Set(t2.categorize(t).map((r) => r.cat).filter(Boolean))] : [];
        const l1 = corps[0];
        lignes.push(
          "  Lignes du corps : " + corps.length + " (dans tbody : " + t.querySelectorAll("tbody tr").length + ")" +
            " ; catégories trouvées : " + (cats.join(" ") || "aucune") +
            " ; 1re ligne : " + (l1 ? l1.cells.length + " case(s), boutons " + l1.querySelectorAll("button").length + ", texte « " + [...l1.cells].slice(0, 2).map((c) => (t2 && t2.texteDe ? t2.texteDe(c) : c.textContent).trim()).join(" | ").slice(0, 30) + " »" : "aucune")
        );
        // Forme du nom de l'examen dans la 1re ligne (balises seulement, sans le texte), pour voir comment l'émoji est affiché
        if (l1 && l1.cells[1]) lignes.push(
          "  Case Examen : " + l1.cells[1].innerHTML.replace(/>[^<]{4,}</g, ">…<").replace(/\s(class|src)="[^"]{40,}"/g, ' $1="…"').slice(0, 300)
        );
      });
    }
    const texte = lignes.join("\n");
    const m = new Modal(this.app);
    m.titleEl.setText("Outils hospit : diagnostic");
    m.contentEl.createEl("pre", { text: texte }).style.whiteSpace = "pre-wrap";
    const b = m.contentEl.createEl("button", { text: "Copier le diagnostic" });
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(texte);
        b.setText("Copié");
      } catch (e) {
        b.setText("Copie impossible");
      }
    });
    m.open();
  }
};

module.exports._test = { plusAncien };
