const { MarkdownView, Modal, Notice, Plugin, PluginSettingTab, Setting, SuggestModal } = require("obsidian");

const EXAM_BUTTON_PATTERN =
  /<button class="exam-emoji-inline-picker" data-exam-emoji-picker>(.*?)<\/button>/;
const EXAM_BUTTON_PATTERN_GLOBAL =
  /<button class="exam-emoji-inline-picker" data-exam-emoji-picker>(.*?)<\/button>/g;
const EXAM_BUTTON_HTML =
  '<button class="exam-emoji-inline-picker" data-exam-emoji-picker></button>';

const EXAM_EMOJIS = [
  ["🧪", "Biochimie"],
  ["🔊", "Échographie"],
  ["☣️", "Microbiologie"],
  ["🫙", "Prélèvement"],
  ["📡", "Imagerie"],
  ["🧲", "IRM"],
  ["🩻", "Radiographie"],
  ["🫀", "Cardiologie"],
  ["🩸", "Hématologie"],
  ["🧂", "Ionogramme"],
  ["🔴", "Coagulation"],
];

// Examens proposés par le bouton +, selon l'émoji de la ligne (modifiables dans les réglages du plugin).
// L'unité entre parenthèses seulement quand elle est précisée dans les notes ; la valeur se tape seule dans la case du jour
const DEFAULT_EXAMS = {
  Biochimie: [
    "CRP", "PCT", "Albumine", "Protéines", "BNP (ng/L)", "NT-proBNP", "Troponine", "Ferritine", "Fer (mg/L)", "CST (%)",
    "Transferrine", "B12 (pmol/L)", "B9 (nmol/L)", "TSH", "ASAT", "ALAT", "GGT", "PAL", "Bilirubine", "Lipase", "LDH", "CPK",
    "Haptoglobine", "Glycémie", "HbA1c", "Calcium", "Phosphore", "Urée", "Acide urique", "Vitamine D", "EPS", "PSA", "EAL (anomalie lipidique)",
    "Cholestérol total", "HDL", "LDL", "Cholestérol non-HDL", "Triglycérides",
    "IgG (g/L)", "IgA", "IgM", "CLL K (mg/L)", "CLL L (mg/L)",
  ],
  Ionogramme: ["Na", "K", "Créatinine", "DFG", "Urée", "Mg", "Calcium", "Phosphore", "Chlore", "Bicarbonates"],
  Hématologie: [
    "Hb", "GB", "PNN", "Lymphocytes", "Monocytes", "Éosinophiles", "Plaquettes", "VGM", "Réticulocytes",
    "IDGR", "Myélémie", "Frottis",
  ],
  Coagulation: ["TP", "INR", "TCA", "Fibrinogène", "D-dimères", "Facteur II", "Facteur V", "Facteur VII", "Facteur X", "Anti-Xa"],
  Microbiologie: ["Hémocultures", "ECBU", "PCR Grippe/Covid/VRS", "Antigénuries", "Coproculture", "Sérologies"],
  Prélèvement: ["BU", "ECBU", "Protéinurie", "Créatininurie", "Prot/créat", "Ponction lombaire", "Ponction pleurale"],
  Imagerie: ["Scanner thoracique", "Scanner abdomino-pelvien", "Angioscanner", "Scanner cérébral", "TEP-scanner"],
  IRM: ["IRM cérébrale", "IRM médullaire", "IRM abdominale"],
  Radiographie: ["Radiographie thoracique", "ASP"],
  Cardiologie: ["ECG", "ETT", "Holter ECG", "MAPA"],
  Échographie: ["ETT", "Échographie abdominale", "Échographie rénale", "Écho-doppler veineux", "Écho-doppler artériel", "Échographie pleurale"],
};

// Examen qui ajoute d'un coup toutes ses lignes (« EAL » tapée telle quelle aussi)
const GROUPES = [{ re: /^EAL\b|lipidique/i, emoji: "🧪", noms: ["Cholestérol total", "HDL", "LDL", "Cholestérol non-HDL", "Triglycérides"] }];

const stripVariation = (s) => (s || "").replace(/️/g, "").trim();
const labelOfEmoji = (emoji) => {
  const found = EXAM_EMOJIS.find(([e]) => stripVariation(e) === stripVariation(emoji));
  return found ? found[1] : null;
};
// Émoji du bouton : au travail (Sheets Extended 2.x, aperçu en direct), l'émoji est affiché en image (alt = l'émoji),
// absente de textContent : le + proposait alors tous les examens et ne retrouvait pas la ligne
const emojiOf = (el) => {
  if (!el) return "";
  let t = "";
  for (const n of el.childNodes) t += n.nodeType === 3 ? n.textContent : n.tagName === "IMG" ? n.alt || "" : emojiOf(n);
  return t;
};
const normalize = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

class ExamEmojiModal extends Modal {
  constructor(app, onSelect) {
    super(app);
    this.onSelect = onSelect;
  }

  onOpen() {
    this.setTitle("Choisir un type d’examen");
    this.modalEl.addClass("exam-emoji-modal");

    const grid = this.contentEl.createDiv({ cls: "exam-emoji-grid" });

    EXAM_EMOJIS.forEach(([emoji, label], index) => {
      const button = grid.createEl("button", {
        cls: "exam-emoji-button",
        attr: {
          type: "button",
          "aria-label": label,
          title: index < 10 ? `${(index + 1) % 10} — ${label}` : label,
        },
      });
      button.createSpan({ cls: "exam-emoji-symbol", text: emoji });
      button.createSpan({ cls: "exam-emoji-label", text: label });
      button.addEventListener("click", () => this.insertEmoji(emoji));
    });

    this.scope.register([], "1", () => this.insertEmoji(EXAM_EMOJIS[0][0]));
    this.scope.register([], "2", () => this.insertEmoji(EXAM_EMOJIS[1][0]));
    this.scope.register([], "3", () => this.insertEmoji(EXAM_EMOJIS[2][0]));
    this.scope.register([], "4", () => this.insertEmoji(EXAM_EMOJIS[3][0]));
    this.scope.register([], "5", () => this.insertEmoji(EXAM_EMOJIS[4][0]));
    this.scope.register([], "6", () => this.insertEmoji(EXAM_EMOJIS[5][0]));
    this.scope.register([], "7", () => this.insertEmoji(EXAM_EMOJIS[6][0]));
    this.scope.register([], "8", () => this.insertEmoji(EXAM_EMOJIS[7][0]));
    this.scope.register([], "9", () => this.insertEmoji(EXAM_EMOJIS[8][0]));
    this.scope.register([], "0", () => this.insertEmoji(EXAM_EMOJIS[9][0]));
  }

  insertEmoji(emoji) {
    this.onSelect(emoji);
    this.close();
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Liste des examens à ajouter : on tape pour filtrer, Entrée sur un texte absent de la liste l'ajoute tel quel
// Après les examens de la catégorie : ceux des autres catégories qui correspondent au texte tapé
// (PCR tapée sur une ligne dont la liste ne la contient pas : proposée quand même, sans la retaper)
class ExamNameModal extends SuggestModal {
  constructor(app, names, title, onChoose, autres = []) {
    super(app);
    this.names = names;
    this.autres = autres.filter((n) => !names.includes(n));
    this.onChoose = onChoose;
    this.setPlaceholder(`${title} : examen à ajouter (Entrée sur un texte libre pour l’ajouter tel quel)`);
  }

  getSuggestions(query) {
    const q = normalize(query.trim());
    const list = this.names.filter((name) => normalize(name).includes(q));
    if (q) list.push(...this.autres.filter((name) => normalize(name).includes(q)));
    if (q && !list.some((name) => typeof name === "string" && normalize(name) === q)) list.push({ free: query.trim() });
    return list;
  }

  renderSuggestion(item, el) {
    el.setText(typeof item === "string" ? item : `Ajouter « ${item.free} »`);
  }

  onChooseSuggestion(item) {
    this.onChoose(typeof item === "string" ? item : item.free);
  }
}

class ExamSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("p", {
      text: "Examens proposés par le bouton + selon l’émoji de la ligne, un par ligne. L’examen choisi s’ajoute dans la colonne Examen (créée au premier ajout), sur une nouvelle ligne de la catégorie.",
    });
    for (const [emoji, label] of EXAM_EMOJIS) {
      new Setting(containerEl).setName(`${emoji} ${label}`).addTextArea((area) => {
        area.setValue(this.plugin.examsFor(label).join("\n"));
        area.inputEl.rows = 6;
        area.inputEl.style.width = "100%";
        area.onChange(async (value) => {
          this.plugin.settings.exams[label] = value.split("\n").map((s) => s.trim()).filter(Boolean);
          await this.plugin.saveData(this.plugin.settings);
        });
      });
    }
  }
}

// Remplace seulement la partie qui change : setValue réécrit toute la note
// et ramène l'écran en haut à chaque frappe dans un tableau.
function replaceKeepingView(editor, source, updated) {
  let start = 0;
  while (start < source.length && start < updated.length && source[start] === updated[start]) start++;
  let endOld = source.length, endNew = updated.length;
  while (endOld > start && endNew > start && source[endOld - 1] === updated[endNew - 1]) { endOld--; endNew--; }
  const insert = updated.slice(start, endNew);
  const cm = editor.cm;
  if (cm) {
    const top = cm.scrollDOM.scrollTop;
    cm.dispatch({ changes: { from: start, to: endOld, insert }, scrollIntoView: false });
    requestAnimationFrame(() => {
      if (cm.scrollDOM.scrollTop !== top) cm.scrollDOM.scrollTop = top;
    });
    return;
  }
  const scroll = editor.getScrollInfo();
  editor.replaceRange(insert, editor.offsetToPos(start), editor.offsetToPos(endOld));
  editor.scrollTo(scroll.left, scroll.top);
}

module.exports = class ExamEmojiPickerPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({ exams: {} }, await this.loadData());
    this.addSettingTab(new ExamSettingTab(this.app, this));
    this.setupAddButtons();
    // + de la barre de catégories (filtres.js)
    this.registerDomEvent(window, "outils-hospit-ajouter-examen", (e) => {
      const { el, emoji } = e.detail || {};
      const view = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
        .find((v) => v instanceof MarkdownView && v.containerEl.contains(el));
      if (view && view.file) this.ajouterDepuisBarre(view, emoji || "");
    });

    this.registerEvent(
      this.app.workspace.on("editor-change", (editor, markdownView) => {
        if (!markdownView) return;

        const source = editor.getValue();
        const updated = addPickersToExamRows(source);
        if (updated === source) return;

        replaceKeepingView(editor, source, updated);
      })
    );

    this.registerDomEvent(document, "click", (event) => {
      const button = event.target.closest?.(
        "button.exam-emoji-inline-picker[data-exam-emoji-picker]"
      );
      if (!button) return;

      event.preventDefault();
      event.stopPropagation();

      const view = this.app.workspace
        .getLeavesOfType("markdown")
        .map((leaf) => leaf.view)
        .find(
          (candidate) =>
            candidate instanceof MarkdownView && candidate.containerEl.contains(button)
        ) || this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view) {
        new Notice("Ouvrez la note en mode lecture ou aperçu.");
        return;
      }

      // Compter seulement dans la vue visible (lecture ou édition) : l'autre vue, cachée, contient aussi des boutons
      const scope =
        button.closest(".markdown-reading-view, .markdown-preview-view, .markdown-source-view") || view.containerEl;
      const targetIndex = Array.from(
        scope.querySelectorAll(
          "button.exam-emoji-inline-picker[data-exam-emoji-picker]"
        )
      ).indexOf(button);
      if (targetIndex < 0) {
        new Notice("Le bouton d’examen est introuvable dans cette vue.");
        return;
      }

      new ExamEmojiModal(this.app, async (emoji) => {
        const introuvable = () => new Notice("Le bouton d’examen est introuvable dans cette note.");
        // Mode lecture : par le fichier. L'éditeur caché du mode lecture garde l'ancien texte après une modification
        // venue d'ailleurs (Sync, pastille) et n'enregistre pas ce qu'on y écrit
        if (view.getMode() !== "source") {
          let ok = false;
          await this.app.vault.process(view.file, (text) => {
            ok = targetIndex < (text.match(EXAM_BUTTON_PATTERN_GLOBAL) || []).length;
            return ok ? replaceExamButtonAt(text, targetIndex, emoji) : text;
          });
          if (!ok) introuvable();
          return;
        }
        const source = view.editor.getValue();
        const updated = replaceExamButtonAt(source, targetIndex, emoji);
        if (updated === source) return void introuvable();

        replaceKeepingView(view.editor, source, updated);
      }).open();
    });

    this.addCommand({
      id: "open-exam-emoji-picker",
      name: "Choisir un émoji d’examen",
      editorCallback: (editor) => {
        new ExamEmojiModal(this.app, (emoji) => {
          editor.replaceSelection(emoji);
          editor.focus();
        }).open();
      },
    });
  }

  onunload() {
    document.querySelectorAll(".exam-add-button").forEach((b) => b.remove());
  }

  examsFor(label) {
    if (label && this.settings.exams[label]) return this.settings.exams[label];
    if (label) return DEFAULT_EXAMS[label] || [];
    // Ligne sans émoji : tous les examens, sans doublon
    return [...new Set(EXAM_EMOJIS.flatMap(([, l]) => this.examsFor(l)))];
  }

  ajouterDepuisBarre(view, emoji) {
    const label = labelOfEmoji(emoji);
    const choisir = (name) => {
      const groupe = GROUPES.find((g) => g.re.test(name));
      if (groupe) return void this.ecrireExamens(view, groupe.noms, groupe.emoji);
      if (label && this.examsFor(label).includes(name)) return void this.ecrireExamens(view, [name], emoji);
      const cat = EXAM_EMOJIS.find(([, l]) => this.examsFor(l).includes(name));
      if (cat) return void this.ecrireExamens(view, [name], cat[0]);
      // Examen hors liste : dans la catégorie affichée ; sans catégorie, on la demande
      if (emoji) return void this.ecrireExamens(view, [name], emoji);
      new ExamEmojiModal(this.app, (e) => this.ecrireExamens(view, [name], e)).open();
    };
    const title = label ? `${stripVariation(emoji)} ${label}` : "Tous les examens";
    new ExamNameModal(this.app, this.examsFor(label), title, choisir, this.examsFor(null)).open();
  }

  async ecrireExamens(view, noms, emoji) {
    // La barre donne l'émoji sans son sélecteur de variante (« ☣ ») : forme complète écrite dans la note
    emoji = (EXAM_EMOJIS.find(([e]) => stripVariation(e) === stripVariation(emoji)) || [emoji])[0];
    let r = null;
    if (view.getMode() === "source" && view.editor.cm) {
      const cm = view.editor.cm;
      r = ajouterExamens(cm.state.doc.toString().split("\n"), noms, emoji);
      if (r && r.ajoutes) {
        const top = cm.scrollDOM.scrollTop;
        cm.dispatch({ changes: { from: cm.state.doc.line(r.start + 1).from, to: cm.state.doc.line(r.end).to, insert: r.tableLines.join("\n") } });
        requestAnimationFrame(() => {
          if (cm.scrollDOM.scrollTop !== top) cm.scrollDOM.scrollTop = top;
        });
      }
    } else {
      await this.app.vault.process(view.file, (data) => {
        const nl = data.includes("\r\n") ? "\r\n" : "\n";
        const lines = data.split(/\r?\n/);
        r = ajouterExamens(lines, noms, emoji);
        if (!r || !r.ajoutes) return data;
        lines.splice(r.start, r.end - r.start, ...r.tableLines);
        return lines.join(nl);
      });
    }
    if (!r) return void new Notice("Tableau des examens introuvable dans la note.");
    if (!r.ajoutes) return void new Notice("Déjà dans le tableau.");
    montrerCategorie(view, emoji);
  }

  // ---------- Bouton + : ajoute un nom d'examen dans la deuxième colonne de la ligne ----------

  setupAddButtons() {
    // Le + n'est pas écrit dans la note : il est ajouté à l'affichage, à côté de chaque bouton émoji
    // Mode lecture : on garde le bloc affiché pour retrouver plus tard sa position dans la note
    this.sectionOf = new WeakMap();
    const attach = (root, section) => {
      for (const picker of root.querySelectorAll("button.exam-emoji-inline-picker[data-exam-emoji-picker]")) {
        const next = picker.nextElementSibling;
        if (next && next.classList.contains("exam-add-button")) continue;
        const add = createEl("button", {
          cls: "exam-add-button",
          text: "+",
          attr: { type: "button", "aria-label": "Ajouter un examen", title: "Ajouter un examen" },
        });
        picker.after(add);
        if (section) this.sectionOf.set(add, section);
      }
    };
    this.registerMarkdownPostProcessor((el, ctx) => attach(el, { el, ctx }));
    // Tableaux déjà affichés quand le plugin se charge (activation, mise à jour) : ils ne repassent pas par le post-traitement
    this.app.workspace.onLayoutReady(() => attach(document.body, null));

    // Le tableau de l'aperçu en direct capte les clics pour éditer la case : on les arrête dès la fenêtre
    const intercept = (event) => {
      const add = event.target instanceof Element && event.target.closest("button.exam-add-button");
      if (!add) return;
      event.stopImmediatePropagation();
      if (event.type !== "touchstart") event.preventDefault();
      if (event.type === "click") this.onAddClick(add);
    };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "touchstart"]) {
      this.registerDomEvent(window, type, intercept, { capture: true });
    }
  }

  onAddClick(add) {
    const picker = add.previousElementSibling;
    const emoji = emojiOf(picker);
    const label = labelOfEmoji(emoji);
    const target = this.locateRow(add, picker);
    if (!target) {
      new Notice("Ligne d’examen introuvable dans la note.");
      return;
    }
    const title = label ? `${stripVariation(emoji)} ${label}` : "Tous les examens";
    // Examen d'une autre catégorie (Hémocultures choisies depuis le + de 🧪, ou depuis la ligne vide) : rangé dans
    // sa propre catégorie, créée au besoin ; il partait sinon dans la catégorie de la ligne cliquée
    const choisir = (name) => {
      const groupe = GROUPES.find((g) => g.re.test(name));
      if (groupe) {
        const ici = stripVariation(emoji) === groupe.emoji;
        this.insertExam(target, groupe.noms, ici ? null : groupe.emoji);
        if (!ici) new Notice(`Bilan lipidique ajouté dans ${groupe.emoji} Biochimie`);
        return;
      }
      let cible = null;
      if (!(label && this.examsFor(label).includes(name))) {
        const cat = EXAM_EMOJIS.find(([, l]) => this.examsFor(l).includes(name));
        if (cat) cible = cat[0];
      }
      this.insertExam(target, name, cible);
      if (cible) new Notice(`${name} ajouté dans ${stripVariation(cible)} ${labelOfEmoji(cible)}`);
    };
    new ExamNameModal(this.app, this.examsFor(label), title, choisir, this.examsFor(null)).open();
  }

  // Ligne de la note qui correspond au bouton cliqué
  locateRow(add, picker) {
    const views = this.app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view);
    const view = views.find((v) => v instanceof MarkdownView && v.containerEl.contains(add));
    if (!view || !view.file) return null;
    const lines = view.editor.getValue().split("\n");
    // Contrôle : la ligne trouvée porte bien le même émoji que le bouton cliqué
    const isExamRow = (n) => {
      if (n < 0 || n >= lines.length) return false;
      const found = lines[n].match(EXAM_BUTTON_PATTERN);
      return !!found && stripVariation(found[1]) === stripVariation(emojiOf(picker));
    };

    // Aperçu en direct : position du tableau dans l'éditeur, puis numéro de la ligne dans le tableau
    const widget = add.closest(".cm-table-widget");
    const cm = view.editor.cm;
    const row = add.closest("tr");
    if (widget && cm && row) {
      try {
        const start = cm.state.doc.lineAt(cm.posAtDOM(widget)).number - 1;
        const line = row.rowIndex === 0 ? start : start + 1 + row.rowIndex;
        if (isExamRow(line)) return { view, line, live: true };
      } catch (e) {
        // on passe à la méthode suivante
      }
    }

    // Mode lecture : position du bloc affiché dans la note, puis numéro de la ligne dans le tableau
    const section = this.sectionOf.get(add);
    const info = section && section.ctx.getSectionInfo(section.el);
    if (info && row) {
      let start = info.lineStart;
      while (start <= info.lineEnd && !/^\s*(?:>\s*)*\|/.test(lines[start] || "")) start++;
      const line = row.rowIndex === 0 ? start : start + 1 + row.rowIndex;
      if (start <= info.lineEnd && isExamRow(line)) return { view, line, live: false };
    }

    // Sinon : le n-ième bouton émoji affiché est le n-ième bouton écrit dans la note (dans la vue visible seulement)
    const scope = add.closest(".markdown-reading-view, .markdown-preview-view, .markdown-source-view") || view.containerEl;
    const shown = Array.from(scope.querySelectorAll("button.exam-emoji-inline-picker[data-exam-emoji-picker]"));
    const index = shown.indexOf(picker);
    if (index >= 0) {
      let count = -1;
      for (let n = 0; n < lines.length; n++) {
        const found = lines[n].match(EXAM_BUTTON_PATTERN_GLOBAL);
        if (!found) continue;
        if (count + found.length >= index) {
          // Seulement si la ligne porte le même émoji : sinon l'examen partait dans une autre catégorie
          if (isExamRow(n)) return { view, line: n, live: false };
          break;
        }
        count += found.length;
      }
    }
    // En dernier recours : la seule ligne de la note qui porte cet émoji
    const memes = lines.map((l, n) => n).filter(isExamRow);
    return memes.length === 1 ? { view, line: memes[0], live: false } : null;
  }

  async insertExam(target, name, cible = null) {
    const { view, line } = target;
    if (view.getMode() === "source" && view.editor.cm) {
      const cm = view.editor.cm;
      const lines = cm.state.doc.toString().split("\n");
      const result = addExams(lines, line, name, cible);
      if (!result) return;
      // Seul le tableau est réécrit, sans déplacer l'écran ni le curseur
      const top = cm.scrollDOM.scrollTop;
      cm.dispatch({
        changes: {
          from: cm.state.doc.line(result.start + 1).from,
          to: cm.state.doc.line(result.end).to,
          insert: result.tableLines.join("\n"),
        },
      });
      requestAnimationFrame(() => {
        if (cm.scrollDOM.scrollTop !== top) cm.scrollDOM.scrollTop = top;
      });
      return void montrerCategorie(view, result.emoji);
    }
    // Mode lecture : l'éditeur caché n'enregistre pas, on écrit dans le fichier
    const preview = view.previewMode;
    const scroll = preview && preview.getScroll ? preview.getScroll() : null;
    let emoji = "";
    await this.app.vault.process(view.file, (data) => {
      const crlf = data.includes("\r\n");
      const lines = data.replace(/\r\n/g, "\n").split("\n");
      const result = addExams(lines, line, name, cible);
      if (!result) return data;
      emoji = result.emoji;
      lines.splice(result.start, result.end - result.start, ...result.tableLines);
      const out = lines.join("\n");
      return crlf ? out.replace(/\n/g, "\r\n") : out;
    });
    if (scroll != null) for (const delay of [0, 100, 300]) setTimeout(() => preview.applyScroll(scroll), delay);
    montrerCategorie(view, emoji);
  }
};

// Filtre des catégories (filtres.js) placé sur celle de l'examen ajouté
function montrerCategorie(view, emoji) {
  if (emoji && view.file) window.dispatchEvent(new CustomEvent("outils-hospit-examen-ajoute", { detail: { path: view.file.path, emoji } }));
}

// ---------- Colonne « Examen » : une ligne par examen, l'émoji de la catégorie fusionné sur ses lignes (« ^ ») ----------

const LABEL_HEADER = "Examen";
const TABLE_LINE = /^\s*(?:>\s*)*\|/;

function splitRow(line) {
  const m = line.match(/^(\s*(?:>\s*)*)\|([\s\S]*)$/);
  if (!m) return null;
  let rest = m[2];
  let trail = "";
  const t = rest.match(/(?<!\\)\|\s*$/);
  if (t) {
    trail = rest.slice(t.index);
    rest = rest.slice(0, t.index);
  }
  return { prefix: m[1], cells: rest.split(/(?<!\\)\|/).map((c) => c.trim()), trail: trail || "|" };
}

const joinRow = (row) => row.prefix + "| " + row.cells.join(" | ") + " " + row.trail.trimEnd();

// Ajoute l'examen sous la catégorie de la ligne `rowLine` ; crée la colonne Examen si elle n'existe pas.
// Renvoie les nouvelles lignes du tableau et sa position (start inclus, end exclu) dans la note.
// emojiCible : examen d'une autre catégorie, rangé sous la ligne qui porte cet émoji ; sans elle, la première ligne
// vide (bouton sans émoji, sans examen) reçoit l'émoji, sinon une ligne est ajoutée en bas du tableau
function addExamToTable(lines, rowLine, name, emojiCible = null) {
  if (!TABLE_LINE.test(lines[rowLine] || "")) return null;
  let start = rowLine;
  while (start > 0 && TABLE_LINE.test(lines[start - 1])) start--;
  let end = rowLine + 1;
  while (end < lines.length && TABLE_LINE.test(lines[end])) end++;
  const rows = lines.slice(start, end).map(splitRow);
  if (rows.length < 3 || rows.some((r) => !r)) return null;
  let row = rowLine - start;
  if (row < 2) return null;

  // Colonne Examen en deuxième position, créée au premier ajout
  if (rows[0].cells[1] !== LABEL_HEADER) {
    rows.forEach((r, k) => r.cells.splice(1, 0, k === 0 ? LABEL_HEADER : k === 1 ? "---" : ""));
  }
  const width = rows[0].cells.length;
  for (const r of rows) while (r.cells.length < width) r.cells.push(r === rows[1] ? "---" : "");

  if (emojiCible) {
    const bouton = (r) => r.cells[0].match(EXAM_BUTTON_PATTERN);
    const html = `<button class="exam-emoji-inline-picker" data-exam-emoji-picker>${emojiCible}</button>`;
    let k = rows.findIndex((r, i) => i >= 2 && bouton(r) && stripVariation(bouton(r)[1]) === stripVariation(emojiCible));
    if (k < 0) {
      k = rows.findIndex((r, i) => i >= 2 && bouton(r) && !stripVariation(bouton(r)[1]) && r.cells.slice(1).every((c) => !c));
      if (k >= 0) {
        // Ligne vide employée : une autre est remise en bas, pour créer plus tard une catégorie à la main
        const vide = { prefix: rows[k].prefix, cells: [...rows[k].cells], trail: rows[k].trail };
        rows[k].cells[0] = rows[k].cells[0].replace(EXAM_BUTTON_PATTERN, html);
        rows.push(vide);
      } else {
        const added = { prefix: rows[rows.length - 1].prefix, cells: Array(width).fill(""), trail: "|" };
        added.cells[0] = html;
        rows.push(added);
        k = rows.length - 1;
      }
    }
    row = k;
  }

  // Lignes de la catégorie : la ligne de l'émoji puis celles fusionnées avec elle (« ^ »)
  let last = row;
  while (last + 1 < rows.length && rows[last + 1].cells[0] === "^") last++;
  let target = -1;
  for (let k = row; k <= last; k++) {
    if (!rows[k].cells[1]) {
      target = k;
      break;
    }
  }
  // Libellé précédé de l'émoji de la catégorie (« 🧂 Na »), pour le reconnaître sur chaque ligne
  const found = rows[row].cells[0].match(EXAM_BUTTON_PATTERN);
  const emoji = found ? found[1].trim() : "";
  const label = emoji ? `${emoji} ${name}` : name;
  if (target >= 0) {
    rows[target].cells[1] = label;
  } else {
    const added = { prefix: rows[row].prefix, cells: Array(width).fill(""), trail: "|" };
    added.cells[0] = "^";
    added.cells[1] = label;
    rows.splice(last + 1, 0, added);
  }
  return { start, end, tableLines: rows.map(joinRow), emoji };
}

// ---------- Tableau sans colonne d'émojis : « | Examen | 04/12 | », la catégorie est l'émoji écrit devant le nom ----------

const emojiDebut = (s) => ((s || "").match(/^[\s*_~=]*(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/u) || [, ""])[1];

// Retire l'ancienne première colonne (bouton émoji, « ^ ») et les lignes entièrement vides. Une ligne sans émoji devant
// son nom reçoit celui de sa catégorie, que seule la colonne retirée disait
function retirerColonne(rows) {
  if ((rows[0].cells[0] || "").replace(EXAM_BUTTON_PATTERN, "").trim() || rows[0].cells[1] !== LABEL_HEADER) return rows;
  let cat = "";
  const out = [];
  rows.forEach((r, k) => {
    const [tete, ...cells] = r.cells;
    const bouton = tete.match(EXAM_BUTTON_PATTERN);
    if (bouton) cat = bouton[1].trim();
    if (k > 1) {
      if (cells.every((c) => !c)) return;
      if (cells[0] && !emojiDebut(cells[0]) && cat) cells[0] = cat + " " + cells[0];
    }
    out.push({ ...r, cells });
  });
  return out;
}

function ajouterExamens(lines, noms, emoji) {
  const start = lines.findIndex((l, i) => TABLE_LINE.test(l) && (splitRow(l) || { cells: [] }).cells.slice(0, 2).includes(LABEL_HEADER) && TABLE_LINE.test(lines[i + 1] || ""));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && TABLE_LINE.test(lines[end])) end++;
  const rows = retirerColonne(lines.slice(start, end).map(splitRow)).filter((r, k) => k < 2 || r.cells.some((c) => c));
  const nu = (s) => normalize((s || "").replace(/\p{Extended_Pictographic}|\uFE0F|\([^)]*\)/gu, "")).trim();
  const col = rows[0].cells.indexOf(LABEL_HEADER);
  let ajoutes = 0;
  for (const nom of noms) {
    if (rows.some((r, k) => k > 1 && nu(r.cells[col]) === nu(nom))) continue;
    // Après la dernière ligne de la catégorie (une ligne sans émoji suit celle du dessus), sinon en bas
    let cat = "";
    let apres = -1;
    rows.forEach((r, k) => {
      if (k < 2) return;
      cat = emojiDebut(r.cells[col]) || cat;
      if (stripVariation(cat) === stripVariation(emoji)) apres = k;
    });
    const cells = Array(rows[0].cells.length).fill("");
    cells[col] = emoji + " " + nom;
    rows.splice(apres < 0 ? rows.length : apres + 1, 0, { prefix: rows[0].prefix, cells, trail: "|" });
    ajoutes++;
  }
  return { start, end, tableLines: rows.map(joinRow), ajoutes };
}

// Un examen, ou plusieurs à la suite (bilan lipidique) ; dans ce cas, ceux déjà présents dans le tableau ne sont pas répétés
function addExams(lines, rowLine, noms, emojiCible) {
  if (!Array.isArray(noms)) return addExamToTable(lines, rowLine, noms, emojiCible);
  const nu = (s) => normalize((s || "").replace(/\p{Extended_Pictographic}|\uFE0F|\([^)]*\)/gu, "")).trim();
  let ls = lines;
  let res = null;
  let fin = 0;
  for (const nom of noms) {
    let a = rowLine, b = rowLine;
    while (a > 0 && TABLE_LINE.test(ls[a - 1])) a--;
    while (b < ls.length && TABLE_LINE.test(ls[b])) b++;
    if (ls.slice(a, b).some((l) => nu((splitRow(l) || { cells: [] }).cells[1]) === nu(nom))) continue;
    const r = addExamToTable(ls, rowLine, nom, emojiCible);
    if (!r) return null;
    if (!res) fin = r.end; // fin du tableau dans la note d'origine
    ls = [...ls.slice(0, r.start), ...r.tableLines, ...ls.slice(r.end)];
    res = r;
  }
  return res && { ...res, end: fin };
}

function addPickersToExamRows(source) {
  const lines = source.split("\n");
  let inExamTable = false;
  let sansColonne = false; // tableau dont la première colonne est « Examen » : pas de bouton émoji
  let changed = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const normalized = line
      .replace(/^#+\s*/, "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

    if (line.trimStart().startsWith("#")) {
      inExamTable = normalized.includes("examens complementaires");
      continue;
    }

    if (!inExamTable) continue;
    if (!line.trim().startsWith("|")) {
      if (line.trim() !== "") inExamTable = false;
      continue;
    }

    // Ignore the header separator and rows that already have a picker.
    if (/^\s*\|\s*:?-{3,}/.test(line) || line.includes("data-exam-emoji-picker")) {
      continue;
    }

    // Ligne d'en-tête (suivie du séparateur) : pas de bouton, il n'y servait à rien (case en haut à gauche)
    if (/^\s*\|\s*:?-{3,}/.test(lines[index + 1] || "")) {
      sansColonne = /^\s*\|\s*Examen\s*\|/.test(line);
      continue;
    }
    if (sansColonne) continue;

    // Add the picker only when the first cell of a new row is empty.
    const updatedLine = line.replace(/^(\s*\|)\s*(?=\|)/, `$1 ${EXAM_BUTTON_HTML} `);
    if (updatedLine !== line) {
      lines[index] = updatedLine;
      changed = true;
    }
  }

  return changed ? lines.join("\n") : source;
}

function replaceExamButtonAt(source, targetIndex, emoji) {
  let currentIndex = 0;
  let replaced = false;
  EXAM_BUTTON_PATTERN_GLOBAL.lastIndex = 0;

  const updated = source.replace(EXAM_BUTTON_PATTERN_GLOBAL, (match) => {
    const index = currentIndex;
    currentIndex += 1;
    if (index !== targetIndex) return match;

    replaced = true;
    return `<button class="exam-emoji-inline-picker" data-exam-emoji-picker>${emoji}</button>`;
  });

  return replaced ? updated : source;
}

module.exports._internals = { ajouterExamens, retirerColonne, splitRow, joinRow, addPickersToExamRows, addExams, addExamToTable, labelOfEmoji, emojiOf, ExamNameModal };
