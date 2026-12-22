const { MarkdownView, Modal, Notice, Plugin } = require("obsidian");

// Bouton en haut à droite des notes : vide toutes les notes Markdown du dossier « À classer »
// après confirmation, sans fermer les onglets ouverts et sans toucher aux autres types de fichiers.

const CLS = "outils-vider-a-classer";
const DOSSIER = "À classer";

function estDansAClasser(path) {
  const norm = String(path || "").normalize("NFC");
  return norm.startsWith(DOSSIER.normalize("NFC") + "/");
}

function notesAClasser(app) {
  return app.vault
    .getMarkdownFiles()
    .filter((f) => estDansAClasser(f.path))
    .sort((a, b) => a.basename.localeCompare(b.basename, "fr"));
}

function vuesOuvertesPour(app, file) {
  return app.workspace
    .getLeavesOfType("markdown")
    .map((leaf) => leaf.view)
    .filter((view) => view instanceof MarkdownView && view.file && view.file.path === file.path);
}

async function estNonVide(app, file) {
  for (const view of vuesOuvertesPour(app, file)) {
    if (view.getMode() === "source" && view.editor && view.editor.getValue() !== "") {
      return true;
    }
  }
  const contenu = await app.vault.read(file);
  return contenu !== "";
}

async function viderNotes(app, files) {
  let count = 0;
  for (const file of files) {
    for (const view of vuesOuvertesPour(app, file)) {
      if (view.getMode() === "source" && view.editor && view.editor.getValue() !== "") {
        view.editor.setValue("");
      }
    }
    await app.vault.process(file, () => "");
    count++;
  }
  return count;
}

class ConfirmationViderModal extends Modal {
  constructor(app, files, onConfirm) {
    super(app);
    this.files = files;
    this.onConfirm = onConfirm;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("outils-vider-modal");

    this.titleEl.setText(`Vider « ${DOSSIER} »`);

    const n = this.files.length;
    contentEl.createEl("p", {
      text: `Vider ${n} note${n > 1 ? "s" : ""} Markdown dans « ${DOSSIER} » ?`,
    });

    const liste = contentEl.createEl("ul", { cls: "outils-vider-liste" });
    for (const f of this.files) {
      liste.createEl("li", { text: f.basename });
    }

    contentEl.createEl("p", {
      cls: "outils-vider-info",
      text: "Les onglets ouverts resteront ouverts et les autres documents (PDF, images…) ne sont pas touchés.",
    });

    const actions = contentEl.createDiv({ cls: "modal-button-container" });
    const annuler = actions.createEl("button", { text: "Annuler" });
    annuler.addEventListener("click", () => this.close());

    const confirmer = actions.createEl("button", { text: "Vider", cls: "mod-warning" });
    confirmer.addEventListener("click", async () => {
      confirmer.disabled = true;
      annuler.disabled = true;
      try {
        await this.onConfirm();
      } finally {
        this.close();
      }
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

module.exports = class ViderAClasserPlugin extends Plugin {
  onload() {
    this.enCours = false;
    const addAll = () =>
      this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.containerEl.querySelector("." + CLS)) return;
        view.addAction("folder-x", `Vider « ${DOSSIER} »`, () => this.demanderConfirmation()).addClass(CLS);
      });
    this.app.workspace.onLayoutReady(addAll);
    this.registerEvent(this.app.workspace.on("layout-change", addAll));
    this.registerEvent(this.app.workspace.on("active-leaf-change", addAll));

    this.addCommand({
      id: "vider-a-classer",
      name: `Vider les notes Markdown de « ${DOSSIER} »`,
      callback: () => this.demanderConfirmation(),
    });
  }

  onunload() {
    document.querySelectorAll("." + CLS).forEach((b) => b.remove());
  }

  async demanderConfirmation() {
    if (this.enCours) return;
    const toutes = notesAClasser(this.app);
    if (!toutes.length) {
      new Notice(`Aucune note Markdown dans « ${DOSSIER} ».`);
      return;
    }

    const nonVides = [];
    for (const f of toutes) {
      if (await estNonVide(this.app, f)) nonVides.push(f);
    }
    if (!nonVides.length) {
      new Notice(`Toutes les notes Markdown de « ${DOSSIER} » sont déjà vides.`);
      return;
    }

    new ConfirmationViderModal(this.app, nonVides, async () => {
      if (this.enCours) return;
      this.enCours = true;
      try {
        const n = await viderNotes(this.app, nonVides);
        new Notice(`${n} note${n > 1 ? "s" : ""} vidée${n > 1 ? "s" : ""} dans « ${DOSSIER} ».`);
      } catch (e) {
        console.error("Outils hospit, vider À classer", e);
        new Notice("Erreur lors du vidage : " + (e && e.message ? e.message : e));
      } finally {
        this.enCours = false;
      }
    }).open();
  }
};

module.exports._test = { estDansAClasser, notesAClasser, estNonVide, viderNotes, ConfirmationViderModal };
