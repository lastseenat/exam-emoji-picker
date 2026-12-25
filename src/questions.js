const { ItemView, MarkdownRenderer, MarkdownView, Notice, Plugin, setIcon } = require("obsidian");

// Vue « Questions d'analyse » : affiche toutes les questions (### sous « ## Analyse ») des notes de Analyses/,
// triées par numéro croissant, avec le bouton « Lu » qui applique exactement les mêmes règles que lu.js.

const VIEW_TYPE = "outils-hospit-questions-view";
const DOSSIER_ANALYSES = "Analyses";
const DOSSIER_QUESTIONS = "Révisions/Questions";
const DEF = /^\[\^([^\]]+)\]:\s?(.*)$/;
const REF = /\[\^([^\]]+)\](?!:)/g;

const sansVidesAutour = (ls) => {
  let a = 0, b = ls.length;
  while (a < b && !ls[a].trim()) a++;
  while (b > a && !ls[b - 1].trim()) b--;
  return ls.slice(a, b);
};

const refsDe = (texte) => [...new Set([...texte.matchAll(REF)].map((m) => m[1]))];

// Numéro en tête du titre (gère « ### 12. ==Titre== », « ### ==12. Titre== », « ### 12. Titre »)
function numeroDe(ligne) {
  const propre = ligne.replace(/^###\s+/, "").replace(/==/g, "").trim();
  const m = propre.match(/^(\d+)\.\s*/);
  return m ? parseInt(m[1], 10) : null;
}

const titreNet = (ligne) => ligne.replace(/^###\s+/, "").replace(/==/g, "").replace(/^\d+\.\s*/, "").trim();

// Liste les questions d'une note d'analyse pour l'affichage (garde le surlignage ==...== et les sources utiles)
function listerQuestions(texte) {
  const ls = texte.replace(/\r\n/g, "\n").split("\n");
  const defs = new Map();
  for (const l of ls) {
    const m = l.match(DEF);
    if (m) defs.set(m[1], m[2].trim());
  }
  const indices = MODULES.lu._test.questions(ls);
  return indices.map((debut) => {
    let fin = debut + 1;
    while (fin < ls.length && !/^#{1,3}\s/.test(ls[fin])) fin++;
    const section = ls.slice(debut + 1, fin);
    const corpsBrut = sansVidesAutour(section.filter((l) => !DEF.test(l))).join("\n");
    const utiles = new Map(refsDe(corpsBrut).filter((id) => defs.has(id)).map((id) => [id, defs.get(id)]));
    const ligneTitre = ls[debut];
    return {
      ligneIndex: debut,
      ligneTitre,
      numero: numeroDe(ligneTitre),
      titre: titreNet(ligneTitre),
      surligne: ligneTitre.includes("=="),
      corpsBrut,
      defs: utiles,
    };
  });
}

// Prépare le Markdown d'une question pour le rendu isolé (préfixe les notes de bas de page pour éviter les collisions)
function markdownAffichage(q, prefixe) {
  let corps = q.corpsBrut;
  const defs = [];
  if (q.defs && q.defs.size > 0) {
    corps = corps.replace(REF, (m, id) => (q.defs.has(id) ? `[^${prefixe}_${id}]` : m));
    for (const [id, def] of q.defs) {
      defs.push(`[^${prefixe}_${id}]: ${def}`);
    }
  }
  return defs.length ? `${corps}\n\n${defs.join("\n")}` : corps;
}

function trierQuestions(liste, inverse = false) {
  return [...liste].sort((a, b) => {
    const aNum = a.numero !== null;
    const bNum = b.numero !== null;
    if (aNum && bNum) {
      if (a.numero !== b.numero) return inverse ? b.numero - a.numero : a.numero - b.numero;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    }
    const cmpPatient = (a.patient || "").localeCompare(b.patient || "", "fr");
    if (cmpPatient !== 0) return cmpPatient;
    return a.ligneIndex - b.ligneIndex;
  });
}

class QuestionsAnalyseView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.filtrePatient = "";
    this.inverse = false;
    this.enCours = false;
    this.timerMaj = null;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Questions d'analyse"; }
  getIcon() { return "list-ordered"; }

  async onOpen() {
    await this.rafraichir();
  }

  async onClose() {
    if (this.timerMaj) {
      clearTimeout(this.timerMaj);
      this.timerMaj = null;
    }
  }

  planifierRafraichissement() {
    if (this.timerMaj) clearTimeout(this.timerMaj);
    this.timerMaj = setTimeout(() => {
      this.timerMaj = null;
      this.rafraichir();
    }, 250);
  }

  async chargerQuestions() {
    const { patientDe } = MODULES.lu._test;
    const fichiers = this.app.vault.getMarkdownFiles().filter((f) => f.parent && f.parent.path === DOSSIER_ANALYSES);
    const toutes = [];
    for (const file of fichiers) {
      const contenu = await this.app.vault.cachedRead(file);
      const patient = patientDe(file.basename);
      for (const q of listerQuestions(contenu)) {
        toutes.push({ ...q, file, patient });
      }
    }
    return trierQuestions(toutes, this.inverse);
  }

  async rafraichir() {
    const root = this.contentEl;
    const scrollTop = root.scrollTop;
    const toutes = await this.chargerQuestions();

    const patients = new Map();
    for (const q of toutes) {
      patients.set(q.patient, (patients.get(q.patient) || 0) + 1);
    }
    if (this.filtrePatient && !patients.has(this.filtrePatient)) {
      this.filtrePatient = "";
    }
    const affichees = this.filtrePatient ? toutes.filter((q) => q.patient === this.filtrePatient) : toutes;

    root.empty();
    root.addClass("qa-view");

    const barre = root.createDiv({ cls: "qa-toolbar" });
    const gauche = barre.createDiv({ cls: "qa-toolbar-left" });
    gauche.createSpan({ cls: "qa-count", text: `${affichees.length} question${affichees.length > 1 ? "s" : ""}` });

    const select = gauche.createEl("select", { cls: "dropdown qa-select" });
    const optTous = select.createEl("option", { value: "", text: `Tous les patients (${toutes.length})` });
    if (!this.filtrePatient) optTous.selected = true;
    for (const [nom, n] of [...patients.entries()].sort((a, b) => a[0].localeCompare(b[0], "fr"))) {
      const opt = select.createEl("option", { value: nom, text: `${nom} (${n})` });
      if (this.filtrePatient === nom) opt.selected = true;
    }
    select.addEventListener("change", () => {
      this.filtrePatient = select.value;
      this.rafraichir();
    });

    const droite = barre.createDiv({ cls: "qa-toolbar-right" });
    const btnOrdre = droite.createEl("button", {
      cls: "qa-tool-btn clickable-icon",
      attr: { type: "button", "aria-label": this.inverse ? "Ordre décroissant (cliquer pour croissant)" : "Ordre croissant (cliquer pour décroissant)" },
    });
    setIcon(btnOrdre, this.inverse ? "arrow-down-9-1" : "arrow-up-1-9");
    btnOrdre.createSpan({ text: this.inverse ? "N → 1" : "1 → N" });
    btnOrdre.addEventListener("click", () => {
      this.inverse = !this.inverse;
      this.rafraichir();
    });

    const btnMaj = droite.createEl("button", {
      cls: "qa-tool-btn clickable-icon",
      attr: { type: "button", "aria-label": "Actualiser" },
    });
    setIcon(btnMaj, "refresh-cw");
    btnMaj.addEventListener("click", () => this.rafraichir());

    const liste = root.createDiv({ cls: "qa-list" });
    if (!affichees.length) {
      liste.createDiv({ cls: "qa-empty", text: "Aucune question en attente dans Analyses." });
      return;
    }

    for (let i = 0; i < affichees.length; i++) {
      const q = affichees[i];
      const carte = liste.createDiv({ cls: "qa-card" });

      const entete = carte.createDiv({ cls: "qa-card-header" });
      const titreEl = entete.createEl("h3", { cls: "qa-card-title" });
      if (q.numero !== null) {
        titreEl.createSpan({ cls: "qa-num", text: `${q.numero}. ` });
      }
      if (q.surligne) {
        titreEl.createEl("mark", { cls: "qa-highlight", text: q.titre });
      } else {
        titreEl.createSpan({ text: q.titre });
      }

      const actions = entete.createDiv({ cls: "qa-card-actions" });

      const lienPatient = actions.createEl("button", {
        cls: "qa-patient-btn",
        text: q.patient,
        attr: { type: "button", "aria-label": `Ouvrir ${q.file.basename}` },
      });
      lienPatient.addEventListener("click", () => this.ouvrirSource(q));

      const btnLu = actions.createEl("button", {
        cls: "qa-lu-btn clickable-icon",
        attr: { type: "button", "aria-label": "Lu : ranger dans la note Questions de la semaine" },
      });
      setIcon(btnLu, "check");
      btnLu.createSpan({ text: "Lu" });
      btnLu.addEventListener("click", async () => {
        btnLu.disabled = true;
        const ok = await this.validerQuestion(q);
        if (ok) {
          carte.remove();
          await this.rafraichir();
        } else {
          btnLu.disabled = false;
        }
      });

      const corpsEl = carte.createDiv({ cls: "qa-card-body markdown-rendered" });
      const md = markdownAffichage(q, `q${i}`);
      await MarkdownRenderer.render(this.app, md, corpsEl, q.file.path, this);
    }

    root.scrollTop = scrollTop;
  }

  async ouvrirSource(q) {
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.openFile(q.file, { eState: { line: q.ligneIndex } });
  }

  async validerQuestion(q) {
    if (!q || !q.file || this.enCours) return false;
    this.enCours = true;
    try {
      const { nomSemaine, patientDe, extraire, inserer } = MODULES.lu._test;
      const { vault } = this.app;
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        const view = leaf.view;
        if (view instanceof MarkdownView && view.file && view.file.path === q.file.path && view.getMode() === "source") {
          await view.save();
        }
      }
      const lf = (t) => t.replace(/\r\n/g, "\n");
      const extrait = extraire(lf(await vault.read(q.file)), q.ligneTitre);
      if (!extrait) {
        new Notice("Question introuvable dans la note, rien n'a été déplacé");
        return false;
      }
      const nom = nomSemaine(new Date());
      const chemin = `${DOSSIER_QUESTIONS}/${nom}.md`;
      const patient = patientDe(q.file.basename);
      if (!vault.getAbstractFileByPath(DOSSIER_QUESTIONS)) {
        await vault.createFolder(DOSSIER_QUESTIONS);
      }
      const cible = vault.getAbstractFileByPath(chemin);
      if (cible) {
        await vault.process(cible, (t) => inserer(lf(t), patient, extrait));
      } else {
        await vault.create(chemin, inserer("", patient, extrait));
      }
      const ecrit = lf(await vault.adapter.read(chemin));
      if (!ecrit.includes("### " + extrait.titre)) {
        new Notice("Écriture dans la note Questions non confirmée, la question reste ici");
        return false;
      }
      await vault.process(q.file, (t) => {
        const r = extraire(lf(t), q.ligneTitre);
        return r ? r.reste : t;
      });
      new Notice(`Question rangée dans « ${nom} »`);
      return true;
    } catch (e) {
      console.error("Outils hospit, vue Questions d'analyse", e);
      new Notice("Bouton Lu : " + e.message);
      return false;
    } finally {
      this.enCours = false;
    }
  }
}

module.exports = class QuestionsPlugin extends Plugin {
  onload() {
    this.registerView(VIEW_TYPE, (leaf) => new QuestionsAnalyseView(leaf, this));

    this.addRibbonIcon("list-ordered", "Questions d'analyse", () => {
      this.activerVue();
    });

    this.addCommand({
      id: "ouvrir-questions-analyse",
      name: "Ouvrir les questions d'analyse",
      callback: () => this.activerVue(),
    });

    const estAnalyse = (file) => file && file.path && file.path.startsWith(DOSSIER_ANALYSES + "/");
    const majVues = () => {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view instanceof QuestionsAnalyseView) {
          leaf.view.planifierRafraichissement();
        }
      }
    };
    const maj = (file) => { if (estAnalyse(file)) majVues(); };

    this.registerEvent(this.app.vault.on("modify", maj));
    this.registerEvent(this.app.vault.on("create", maj));
    this.registerEvent(this.app.vault.on("delete", maj));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (estAnalyse(file) || (oldPath && oldPath.startsWith(DOSSIER_ANALYSES + "/"))) majVues();
    }));
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async activerVue() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }
};

module.exports._test = { numeroDe, titreNet, listerQuestions, markdownAffichage, trierQuestions };
