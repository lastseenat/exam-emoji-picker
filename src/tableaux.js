const { MarkdownView, Menu, Notice, Plugin, setIcon, getIcon } = require("obsidian");

// ---------- Analyse des tableaux (sans dépendance à Obsidian, testable sous Node) ----------

// Préfixe de citation ou de callout (« > », « >> ») devant une ligne de tableau
function splitPrefix(line) {
  const m = line.match(/^(\s*(?:>\s*)*)([\s\S]*)$/);
  return { key: m[1].replace(/\s/g, ""), body: m[2] };
}

const isSeparator = (body) => /^\|(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/.test(body.trim());

function splitCells(body) {
  let s = body.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim());
}

// Case entièrement barrée : il ne reste rien de visible une fois le texte barré retiré
const STRIKE = /~~[\s\S]+?~~|<(s|del|strike)>[\s\S]*?<\/\1>/gi;
function isStruckCell(cell) {
  if (!cell) return false;
  let found = false;
  const rest = cell.replace(STRIKE, () => {
    found = true;
    return "";
  });
  // (la pastille 🔴 d'une ligne importante, hors du barré, ne compte pas)
  return found && rest.replace(/<span class="pastille"><\/span>|<br\s*\/?>|&nbsp;|🔴|[*_=\s]/gi, "") === "";
}

// Une ligne est barrée quand sa première case remplie l'est (le nom du médicament, l'antécédent)
const isStruckRow = (cells) => isStruckCell(cells.find((c) => c !== "") || "");
// Ligne fusionnée avec celle du dessus (« ^ » de Sheets Extended) : elle la suit partout
const isContinuation = (cells) => cells.some((c) => c === "^");
// Ligne titre fusionnée sur toute la largeur (« | **Titre** | < | < | ») : sépare deux blocs triés à part
const isTitleRow = (cells) => cells.length > 1 && cells[0] !== "" && cells.slice(1).every((c) => c === "<");

// Tableaux du texte : ligne d'en-tête, séparateur, puis lignes de données, hors blocs de code
function findTables(lines) {
  const tables = [];
  let fence = null;
  let fenceKey = "";
  for (let i = 0; i < lines.length; i++) {
    const { key, body } = splitPrefix(lines[i]);
    const fm = body.match(/^(`{3,}|~{3,})/);
    if (fence) {
      if (fm && key === fenceKey && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null;
      continue;
    }
    if (fm) {
      fence = fm[1];
      fenceKey = key;
      continue;
    }
    if (!body.startsWith("|") || i + 1 >= lines.length) continue;
    const next = splitPrefix(lines[i + 1]);
    if (next.key !== key || !isSeparator(next.body)) continue;
    let end = i + 2;
    while (end < lines.length) {
      const p = splitPrefix(lines[end]);
      if (p.key !== key || !p.body.startsWith("|")) break;
      end++;
    }
    tables.push({ start: i, end, header: lines[i] });
    i = end - 1;
  }
  return tables;
}

// Tableaux de traitement : médicaments rangés par l'émoji de classe placé devant leur nom,
// dans le même ordre que les parties des antécédents ; autre émoji ensuite, puis sans émoji
const ORDRE_CLASSES = ["🦀", "🫀", "🧠", "💩", "🦴", "🫁", "🫙", "🎭", "🍬", "🍰", "🩸", "☣"]; // ☣️ antibiotiques (comparé sans le sélecteur de variante)
const CHIRURGICAL = "🔪"; // antécédents chirurgicaux toujours en dernier
const EMOJI_DEBUT = /^[\s*_~=]*(\p{Extended_Pictographic})/u;
function rangClasse(cells) {
  const first = (cells.find((c) => c !== "") || "").replace(/<span class="pastille"><\/span>\s*/g, "");
  const m = first.replace(STRIKE, (x) => x.replace(/~~|<\/?(s|del|strike)>/gi, "")).match(EMOJI_DEBUT);
  if (!m) return cells.some((c) => c !== "") ? 600 : 2000; // ligne vide tout en bas
  if (m[1] === CHIRURGICAL) return 1000;
  const k = ORDRE_CLASSES.indexOf(m[1]);
  return k < 0 ? 500 : k;
}
// Tableau des antécédents sans lignes de parties (« | **Antécédents** | < | ») : trié de la même façon
const isTraitementTable = (lines, t) => /Traitement|\*\*\s*Antécédents\s*\*\*/i.test(t.header);

// Lignes barrées en haut, les autres en dessous, chacune dans son ordre d'origine.
// Avec rank (tableaux de traitement) : d'abord par émoji de classe, puis dans chaque classe les barrées en haut,
// à égalité dans l'ordre d'origine
function sortDataRows(rows, rank = null) {
  const out = [];
  let groups = [];
  const flush = () => {
    if (rank) {
      const sorted = groups.map((g, k) => [g, k]).sort((a, b) => a[0].rank - b[0].rank || b[0].struck - a[0].struck || a[1] - b[1]);
      for (const [g] of sorted) out.push(...g.lines);
    } else {
      for (const g of groups.filter((g) => g.struck)) out.push(...g.lines);
      for (const g of groups.filter((g) => !g.struck)) out.push(...g.lines);
    }
    groups = [];
  };
  for (const line of rows) {
    const cells = splitCells(splitPrefix(line).body);
    if (isTitleRow(cells)) {
      flush();
      out.push(line);
    } else if (isContinuation(cells)) {
      if (groups.length) groups[groups.length - 1].lines.push(line);
      else out.push(line); // collée à l'en-tête ou à une ligne titre : reste en place
    } else {
      groups.push({ lines: [line], struck: isStruckRow(cells), rank: rank ? rank(cells) : 0 });
    }
  }
  flush();
  return out;
}

const dataRows = (lines, t) => lines.slice(t.start + 2, t.end);

const rankFor = (lines, t) => (isTraitementTable(lines, t) ? rangClasse : null);

// Tableau des examens : jamais trié (une ligne barrée quitterait sa catégorie)
const isExamens = (t) => /\|\s*Examen\s*\|/.test(t.header);

// Tableaux dont le bouton de tri est à droite du titre de la note (titres.js), pas dans leur en-tête
const triAuTitre = (t) => MODULES.titres._test.UNIQUE.test(t.header);

function needsSort(lines, t) {
  if (isExamens(t)) return false;
  const rows = dataRows(lines, t);
  return sortDataRows(rows, rankFor(lines, t)).some((l, k) => l !== rows[k]);
}

// Trie les tableaux retenus par `pick` (tous par défaut) ; renvoie le texte et le nombre de tableaux modifiés
function sortTables(text, pick = () => true) {
  const lines = text.split("\n");
  let changed = 0;
  findTables(lines).forEach((t, index) => {
    if (!pick(t, index) || isExamens(t)) return;
    const rows = dataRows(lines, t);
    const sorted = sortDataRows(rows, rankFor(lines, t));
    if (sorted.every((l, k) => l === rows[k])) return;
    lines.splice(t.start + 2, rows.length, ...sorted);
    changed++;
  });
  return { text: lines.join("\n"), changed };
}

// ---------- Fusion de cases (syntaxe Sheets Extended : « < » avec la case de gauche, « ^ » avec celle du dessus) ----------

// Ligne découpée en morceaux bruts entre les « | », espaces compris, pour garder l'alignement du texte
function splitRaw(line) {
  const m = line.match(/^(\s*(?:>\s*)*)\|([\s\S]*)$/);
  if (!m) return null;
  let rest = m[2];
  let trail = "";
  const t = rest.match(/(?<!\\)\|\s*$/);
  if (t) {
    trail = rest.slice(t.index);
    rest = rest.slice(0, t.index);
  }
  return { prefix: m[1], segs: rest.split(/(?<!\\)\|/), trail };
}

const joinRaw = ({ prefix, segs, trail }) => prefix + "|" + segs.join("|") + trail;

function setSeg(seg, text) {
  const s = " " + text + " ";
  return s.length < (seg || "").length ? s + " ".repeat(seg.length - s.length) : s;
}

const MERGE_MARK = (v) => v === "<" || v === "^";

// Rectangle de cases (r = 0 pour l'en-tête, puis 1, 2… pour les lignes de données), mode "merge" ou "unmerge"
function mergeRect(lines, t, rect, mode) {
  const { r1, r2, c1, c2 } = rect;
  const lineOf = (r) => (r === 0 ? t.start : t.start + 1 + r);
  if (lineOf(r2) >= t.end) return { error: "Tableau modifié entretemps, refaites la sélection." };
  const rows = [];
  for (let r = r1; r <= r2; r++) {
    const raw = splitRaw(lines[lineOf(r)]);
    if (!raw) return { error: "Ligne de tableau illisible." };
    while (raw.segs.length <= c2) raw.segs.push(" ");
    rows.push(raw);
  }
  const value = (r, c) => rows[r - r1].segs[c].trim();
  const set = (r, c, text) => {
    rows[r - r1].segs[c] = setSeg(rows[r - r1].segs[c], text);
  };

  if (mode === "merge") {
    if (r1 === r2 && c1 === c2) return { error: "Sélectionnez au moins deux cases." };
    if (r1 === 0 && r2 > 0) return { error: "Sheets Extended ne fusionne pas l'en-tête avec les lignes du dessous." };
    // Rien n'est perdu : les contenus des cases fusionnées passent dans la première, séparés par un retour à la ligne
    const contents = [];
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const v = value(r, c);
        if (v && !MERGE_MARK(v)) contents.push(v);
      }
    }
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        set(r, c, r === r1 && c === c1 ? contents.join("<br>") : c === c1 ? "^" : "<");
      }
    }
  } else {
    let found = false;
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        if (MERGE_MARK(value(r, c))) {
          set(r, c, "");
          found = true;
        }
      }
    }
    if (!found) return { error: "Aucune case fusionnée dans la sélection." };
  }

  const out = lines.slice();
  rows.forEach((raw, k) => {
    out[lineOf(r1 + k)] = joinRaw(raw);
  });
  return { lines: out };
}

// ---------- Plugin ----------


const ICON =
  ["arrow-up-narrow-wide", "list-start", "arrow-up"].find((id) => !getIcon || getIcon(id)) || "arrow-up";
const LABEL = "Trier les lignes (par émoji, barrées en haut)";
const pickIcon = (ids) => ids.find((id) => !getIcon || getIcon(id)) || ids[ids.length - 1];
const MERGE_ICON = pickIcon(["table-cells-merge", "combine", "merge"]);
const SPLIT_ICON = pickIcon(["table-cells-split", "split", "scissors"]);
const BUTTON_CLS = "struck-rows-first-button";

// Texte affiché d'une case (espaces retirés) et place de la sélection de la souris dans ce texte ; null si elle est ailleurs
function selectionVisible(el) {
  const sel = el.ownerDocument.defaultView.getSelection();
  if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return null;
  const doc = el.ownerDocument;
  let texte = "";
  let ancre = 0;
  let tete = 0;
  const tw = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.parentElement.closest("button, .jour-semaine, .pastille, .pastille-fantome, .table-row-drag-handle, .table-col-drag-handle")) continue;
    // Nombre de caractères de ce morceau placés avant un bout de la sélection
    const avant = (noeud, pos) => {
      let k = 0;
      if (noeud === n) k = pos;
      else {
        const r = doc.createRange();
        r.setStart(noeud, pos);
        if (r.comparePoint(n, 0) < 0) k = n.data.length;
      }
      return n.data.slice(0, k).replace(/\s/g, "").length;
    };
    ancre += avant(sel.anchorNode, sel.anchorOffset);
    tete += avant(sel.focusNode, sel.focusOffset);
    texte += n.data.replace(/\s/g, "");
  }
  return { texte, ancre, tete, vide: sel.isCollapsed };
}
// La même sélection dans le texte écrit de la case (balises et marques de mise en forme ignorées) ; null si les deux
// textes ne se correspondent pas (émoji en image, lien…)
function placeDansSource(choix, source) {
  if (choix.vide) return null;
  const masque = source.replace(/<[^>]*>|~~|\*\*|==|__/g, (m) => " ".repeat(m.length));
  const places = [];
  for (let i = 0; i < masque.length; i++) if (!/\s/.test(masque[i])) places.push(i);
  if (!places.length || places.map((i) => masque[i]).join("") !== choix.texte) return null;
  const [a, b] = [choix.ancre, choix.tete].sort((x, y) => x - y);
  if (a >= b) return null;
  const debut = places[a];
  const fin = places[b - 1] + 1;
  return choix.ancre < choix.tete ? { ancre: debut, tete: fin } : { ancre: fin, tete: debut };
}

// Case d'un tableau d'Obsidian (rows : lignes de { el }) au point (x, y) : celle qui est affichée à cet endroit (en-tête
// figé et cases fusionnées compris), sinon la plus proche parmi les cases visibles. null si aucune n'est visible
function caseProche(rows, x, y) {
  const cases = rows.flatMap((r) => [...r]).filter((c) => c.el && c.el.offsetParent);
  if (!cases.length) return null;
  const sous = cases[0].el.ownerDocument.elementFromPoint(x, y);
  const td = sous && sous.closest("td, th");
  const directe = td && cases.find((c) => c.el === td);
  if (directe) return directe;
  const ecart = (v, a, b) => (v < a ? a - v : v > b ? v - b : 0);
  let mieux = null;
  for (const c of cases) {
    const r = c.el.getBoundingClientRect();
    const dy = ecart(y, r.top, r.bottom);
    const dx = ecart(x, r.left, r.right);
    if (!mieux || dy < mieux.dy || (dy === mieux.dy && dx < mieux.dx)) mieux = { c, dx, dy };
  }
  return mieux.c;
}

module.exports = class StruckRowsFirstPlugin extends Plugin {
  async onload() {
    this.constructor.instance = this; // appelé par les boutons des titres (titres.js)
    this.actionEls = [];
    this.viewsWithAction = new WeakSet();

    // Bouton dans la barre de titre de chaque note : trie tous les tableaux
    const addActions = () => {
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || this.viewsWithAction.has(view)) continue;
        this.viewsWithAction.add(view);
        this.actionEls.push(
          view.addAction(ICON, `${LABEL} dans les tableaux`, () => this.sortInView(view))
        );
      }
    };
    this.app.workspace.onLayoutReady(addActions);
    this.registerEvent(this.app.workspace.on("layout-change", addActions));

    this.addCommand({
      id: "sort-all-tables",
      name: "Remonter les lignes barrées dans les tableaux de la note",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !view.file) return false;
        if (!checking) this.sortInView(view);
        return true;
      },
    });

    // Clic droit dans un tableau en mode source : trie ce tableau seulement
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        const cursor = editor.getCursor().line;
        const lines = editor.getValue().split("\n");
        const table = findTables(lines).find((t) => cursor >= t.start && cursor < t.end);
        if (!table || !needsSort(lines, table)) return;
        menu.addItem((item) =>
          item
            .setTitle(`${LABEL} de ce tableau`)
            .setIcon(ICON)
            .onClick(() => {
              const pick = (t) => t.start === table.start && t.header === table.header;
              this.report(this.applyToEditor(editor, (text) => sortTables(text, pick).text));
            })
        );
      })
    );

    // Mode lecture : appel par bloc. Aperçu en direct : appel par case du tableau, on repasse alors sur les tableaux affichés
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (el.classList.contains("table-cell-wrapper")) this.scheduleLiveScan();
      else this.addReadingButtons(el, ctx);
    }, 100);

    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "touchstart"]) {
      this.registerDomEvent(window, type, (event) => this.interceptClick(event), { capture: true });
    }

    // Avant qu'Obsidian traite le clic : voir corrigerCaseProche
    this.registerDomEvent(window, "pointerdown", (event) => this.corrigerCaseProche(event), { capture: true });

    // Clic droit sur une sélection de cases : Fusionner / Défusionner, ajoutés au menu d'Obsidian.
    // Après Obsidian (phase de remontée) : s'il voit le menu déjà créé, il n'y met plus ses propres entrées
    this.registerDomEvent(document, "contextmenu", (event) => this.onTableContextMenu(event));

    // Aperçu en direct : un tableau peut changer sans que ses cases soient redessinées
    this.registerEvent(this.app.workspace.on("editor-change", () => this.scheduleLiveScan(400)));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.scheduleLiveScan()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.scheduleLiveScan()));

    // Notes déjà affichées à l'activation : le mode lecture garde ses tableaux en cache, on les redessine
    this.app.workspace.onLayoutReady(() => {
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        leaf.view.previewMode?.rerender(true);
      }
      this.scheduleLiveScan();
    });
  }

  onunload() {
    clearTimeout(this.scanTimer);
    for (const el of this.actionEls) el.remove();
    document.querySelectorAll(`.${BUTTON_CLS}`).forEach((b) => b.remove());
  }

  // Petit bouton dans la première case d'en-tête du tableau
  makeButton(cell, live, onClick) {
    const button = createEl("button", {
      cls: ["clickable-icon", BUTTON_CLS, live ? "is-live" : "is-reading"],
      attr: { type: "button", "aria-label": LABEL, title: LABEL },
    });
    setIcon(button, ICON);
    button.struckRowsAction = onClick; // déclenché par interceptClick
    cell.prepend(button);
    return button;
  }

  // Le tableau de l'aperçu en direct capte les clics avant le bouton et ouvre l'édition de la case :
  // on les arrête dès la fenêtre, avant tout autre gestionnaire
  interceptClick(event) {
    const button = event.target instanceof Element && event.target.closest(`.${BUTTON_CLS}`);
    if (!button) return;
    event.stopImmediatePropagation();
    if (event.type !== "touchstart") event.preventDefault();
    if (event.type === "click" && button.struckRowsAction) button.struckRowsAction();
  }

  // ---------- Aperçu en direct ----------

  scheduleLiveScan(delay = 50) {
    clearTimeout(this.scanTimer);
    this.scanTimer = setTimeout(() => this.scanLiveTables(), delay);
  }

  // Tableau du texte qui correspond au tableau affiché
  tableOfWidget(cm, widget, tables) {
    let pos;
    try {
      pos = cm.posAtDOM(widget);
    } catch (e) {
      return null;
    }
    const line = cm.state.doc.lineAt(pos).number - 1;
    return tables.find((t) => line >= t.start && line < t.end) || tables.find((t) => t.start === line + 1) || null;
  }

  scanLiveTables() {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || view.getMode() !== "source") continue;
      const cm = view.editor && view.editor.cm;
      if (!cm || !cm.contentDOM) continue;
      const widgets = cm.contentDOM.querySelectorAll(".cm-table-widget");
      if (!widgets.length) continue;
      const lines = view.editor.getValue().split("\n");
      const tables = findTables(lines);

      widgets.forEach((widget) => {
        const tableEl = widget.querySelector("table");
        const cell = tableEl && tableEl.rows[0] && tableEl.rows[0].cells[0];
        if (!cell) return;
        const existing = cell.querySelector(`:scope > .${BUTTON_CLS}`);
        const table = this.tableOfWidget(cm, widget, tables);
        if (!table || triAuTitre(table) || !needsSort(lines, table)) {
          if (existing) existing.remove();
          return;
        }
        if (existing) return;
        this.makeButton(cell, true, () => {
          const now = findTables(view.editor.getValue().split("\n"));
          const target = this.tableOfWidget(cm, widget, now);
          if (!target) return;
          this.report(this.applyToEditor(view.editor, (text) => sortTables(text, (t) => t.start === target.start).text));
          this.scheduleLiveScan();
        });
      });
    }
  }

  // ---------- Sélection de texte à la souris ----------

  // Obsidian cherche la case sous la souris en s'arrêtant à la première ligne masquée (traitement arrêté, catégorie
  // d'examens filtrée) et retombe sur l'en-tête : sélectionner du texte prenait toute la colonne. Sa recherche est
  // remplacée, pour tous les tableaux, au premier clic dans l'un d'eux.
  corrigerCaseProche(event) {
    if (this.caseProcheCorrigee) return;
    const el = event.target instanceof Element && event.target.closest(".cm-table-widget");
    const tuile = el && (el.cmTile || el.cmView);
    const proto = tuile && tuile.widget && Object.getPrototypeOf(tuile.widget);
    if (!proto || !Object.prototype.hasOwnProperty.call(proto, "getClosestCell")) return;
    const origine = proto.getClosestCell;
    const remplacant = function (x, y) {
      return caseProche(this.rows, x, y) || origine.call(this, x, y);
    };
    proto.getClosestCell = remplacant;
    this.caseProcheCorrigee = true;
    this.register(() => {
      if (proto.getClosestCell === remplacant) proto.getClosestCell = origine;
    });

    // Ligne ajoutée avec le + d'Obsidian : le tableau est redessiné, puis la note défile jusqu'à la nouvelle case. Les
    // traitements arrêtés étaient encore visibles à cet instant et la repoussaient plus bas : masqués dès le redessin
    const dessin = proto.render;
    if (typeof dessin === "function") {
      const dessinMasque = function (...args) {
        const r = dessin.apply(this, args);
        if (this.tableEl) MODULES.filtres._test.marquerArretes(this.tableEl);
        return r;
      };
      proto.render = dessinMasque;
      this.register(() => {
        if (proto.render === dessinMasque) proto.render = dessin;
      });
    }

    // Au relâchement, la case passe en édition et Obsidian y replace la sélection d'après la position à l'écran. Dans un
    // tableau qui défile dans son cadre, la case vient de bouger et de changer de largeur : un autre texte était pris.
    // La case est remise à sa place, et la sélection retrouvée par son texte (par la position si le texte diffère)
    const focus = proto.setCellFocus;
    if (typeof focus !== "function") return;
    const focusCale = function (ligne, col, choisir) {
      const c = this.rows[ligne] && this.rows[ligne][col];
      if (!choisir || !c || !c.el || !c.el.isConnected || c.el.querySelector(".cm-editor")) return focus.call(this, ligne, col, choisir);
      const avant = c.el.getBoundingClientRect();
      const choix = selectionVisible(c.el);
      return focus.call(this, ligne, col, (cm) => {
        const td = cm.dom.closest("td, th");
        const table = td && td.closest("table");
        if (table && table.isConnected) {
          const r = td.getBoundingClientRect();
          if (Math.abs(r.top - avant.top) > 1) table.scrollTop += r.top - avant.top;
          if (Math.abs(r.left - avant.left) > 1) table.scrollLeft += r.left - avant.left;
        }
        const parPosition = choisir(cm);
        const parTexte = choix && placeDansSource(choix, cm.state.doc.toString());
        return parTexte ? parPosition.constructor.single(parTexte.ancre, parTexte.tete) : parPosition;
      });
    };
    proto.setCellFocus = focusCale;
    this.register(() => {
      if (proto.setCellFocus === focusCale) proto.setCellFocus = focus;
    });
  }

  // ---------- Fusion de cases ----------

  onTableContextMenu(event) {
    if (!Menu.forEvent) return;
    const target = event.target instanceof Element ? event.target : null;
    const cellEl = target && target.closest("td, th");
    const widget = cellEl && cellEl.closest(".cm-table-widget");
    if (!widget) return;
    const selected = Array.from(widget.querySelectorAll("td.is-selected, th.is-selected"));
    if (selected.length < 2 || !selected.includes(cellEl)) return;
    const view = this.app.workspace
      .getLeavesOfType("markdown")
      .map((l) => l.view)
      .find((v) => v instanceof MarkdownView && v.editor && v.editor.cm && v.editor.cm.contentDOM.contains(widget));
    if (!view) return;

    const rowIdx = selected.map((c) => c.parentElement.rowIndex);
    const colIdx = selected.map((c) => c.cellIndex);
    const rect = {
      r1: Math.min(...rowIdx),
      r2: Math.max(...rowIdx),
      c1: Math.min(...colIdx),
      c2: Math.max(...colIdx),
    };
    const lines = view.editor.getValue().split("\n");
    const table = this.tableOfWidget(view.editor.cm, widget, findTables(lines));
    if (!table) return;

    const menu = Menu.forEvent(event);
    menu.addItem((item) =>
      item
        .setSection("table")
        .setIcon(MERGE_ICON)
        .setTitle("Fusionner les cellules")
        .onClick(() => this.applyRect(view, table, rect, "merge"))
    );
    if (!mergeRect(lines, table, rect, "unmerge").error) {
      menu.addItem((item) =>
        item
          .setSection("table")
          .setIcon(SPLIT_ICON)
          .setTitle("Défusionner les cellules")
          .onClick(() => this.applyRect(view, table, rect, "unmerge"))
      );
    }
  }

  applyRect(view, table, rect, mode) {
    let error = null;
    this.applyToEditor(view.editor, (text) => {
      const lines = text.split("\n");
      // Même tableau qu'à l'ouverture du menu : même ligne de départ et même en-tête
      const t = findTables(lines).find((x) => x.start === table.start && x.header === table.header);
      if (!t) {
        error = "Tableau modifié entretemps, refaites la sélection.";
        return text;
      }
      const r = mergeRect(lines, t, rect, mode);
      if (r.error) {
        error = r.error;
        return text;
      }
      return r.lines.join("\n");
    });
    if (error) new Notice(error);
  }

  // ---------- Mode lecture ----------

  addReadingButtons(el, ctx) {
    const tableEls = Array.from(el.querySelectorAll("table"));
    if (!tableEls.length) return;
    const info = ctx.getSectionInfo(el);
    if (!info) return;
    const lines = info.text.split("\n");
    const inSection = (t) => t.start >= info.lineStart && t.start <= info.lineEnd;
    const tables = findTables(lines).filter(inSection);
    if (tables.length !== tableEls.length) return; // note intégrée ou structure inattendue

    tables.forEach((table, k) => {
      if (triAuTitre(table) || !needsSort(lines, table)) return;
      const row = tableEls[k].rows[0];
      const cell = row && row.cells[0];
      if (!cell || cell.querySelector(`.${BUTTON_CLS}`)) return;
      this.makeButton(cell, false, () => {
        // Position du tableau relue au moment du clic, la note a pu bouger depuis l'affichage
        const now = ctx.getSectionInfo(el) || info;
        const pick = (t) => t.header === table.header && t.start >= now.lineStart && t.start <= now.lineEnd;
        this.sortInFile(ctx.sourcePath, el, pick);
      });
    });
  }

  // ---------- Écriture ----------

  sortInView(view) {
    return this.runSort(view, view.file);
  }

  async sortInFile(path, el, pick) {
    const views = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view);
    const view =
      views.find((v) => v instanceof MarkdownView && v.containerEl.contains(el) && v.file && v.file.path === path) ||
      views.find((v) => v instanceof MarkdownView && v.file && v.file.path === path);
    const file = (view && view.file) || this.app.vault.getAbstractFileByPath(path);
    if (file) await this.runSort(view, file, pick);
  }

  // Mode édition : par l'éditeur, annulable avec Ctrl+Z. Mode lecture : l'éditeur caché n'enregistre pas, on passe par le fichier
  async runSort(view, file, pick) {
    if (view && view.getMode() === "source") {
      this.report(this.applyToEditor(view.editor, (text) => sortTables(text, pick).text));
      return;
    }
    if (!file) return;
    // Mode lecture : la note est redessinée après l'écriture, on garde la position de lecture
    const preview = view && view.previewMode;
    const scroll = preview && preview.getScroll ? preview.getScroll() : null;
    let count = 0;
    await this.app.vault.process(file, (text) => {
      const crlf = text.includes("\r\n");
      const r = sortTables(text.replace(/\r\n/g, "\n"), pick);
      count = r.changed;
      if (!r.changed) return text;
      return crlf ? r.text.replace(/\n/g, "\r\n") : r.text;
    });
    if (count && scroll != null) {
      for (const delay of [0, 100, 300]) setTimeout(() => preview.applyScroll(scroll), delay);
    }
    this.report(count);
  }

  // Remplace seulement les lignes qui ont bougé, en une étape annulable (Ctrl+Z)
  applyToEditor(editor, transform) {
    const oldLines = editor.getValue().split("\n");
    const newLines = transform(oldLines.join("\n")).split("\n");
    if (newLines.length !== oldLines.length) return 0;
    let a = 0;
    while (a < oldLines.length && oldLines[a] === newLines[a]) a++;
    if (a === oldLines.length) return 0;
    let b = oldLines.length - 1;
    while (b > a && oldLines[b] === newLines[b]) b--;
    const insert = newLines.slice(a, b + 1).join("\n");
    const cm = editor.cm;
    if (cm && cm.dispatch && cm.scrollDOM) {
      // Directement dans CodeMirror : replaceRange ramène l'écran sur le curseur, souvent en haut de la note
      const top = cm.scrollDOM.scrollTop;
      cm.dispatch({ changes: { from: cm.state.doc.line(a + 1).from, to: cm.state.doc.line(b + 1).to, insert } });
      // Le tableau garde sa hauteur : on remet exactement la même position
      const restore = () => {
        if (cm.scrollDOM.scrollTop !== top) cm.scrollDOM.scrollTop = top;
      };
      requestAnimationFrame(() => {
        restore();
        requestAnimationFrame(restore);
      });
    } else {
      const scroll = editor.getScrollInfo();
      editor.replaceRange(insert, { line: a, ch: 0 }, { line: b, ch: oldLines[b].length });
      editor.scrollTo(scroll.left, scroll.top);
    }
    // Nombre de tableaux touchés, pour le message
    return findTables(newLines).filter((t) => t.end > a && t.start <= b).length;
  }

  report(count) {
    new Notice(
      count
        ? `Lignes triées dans ${count} tableau${count > 1 ? "x" : ""}.`
        : "Tableaux déjà triés."
    );
  }
};

module.exports._internals = { rangClasse, findTables, sortTables, sortDataRows, needsSort, isStruckCell, splitCells, mergeRect, splitRaw };
