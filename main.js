// Outils hospit : fichier généré par build.cjs à partir de src/, ne pas le modifier directement

// ===== Boutons Copier : à côté des titres et de chaque jour d'hospitalisation (mode lecture) (src/copier.js) =====
const module_copier = (function () {
  const module = { exports: {} };
const { MarkdownView, Notice, Plugin, TFile, setIcon } = require("obsidian");

// ---------- Texte à copier (même règles que le bloc « À copier » du modèle hospit) ----------

const clean = (s) =>
  s
    .replace(/==|\*\*|__|~~/g, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a)
    .trim();
// Texte simple : sans <br> ni italique
const flat = (s) =>
  clean(s.replace(/<br\s*\/?>/gi, ", "))
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .replace(/^,\s*|,\s*$/g, "")
    .trim();
// Minuscule au premier mot, sauf sigle (PR, CHU, IDE…)
const lowerFirst = (s) =>
  /^\p{Lu}\p{Ll}/u.test(s) && !/^(Dr|Pr|Mme|Mr)\b/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
// 1re case d'antécédent : ce qui suit un <br> (la date) passe entre parenthèses
function atcdName(s) {
  const [main, ...more] = s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").split(/<br\s*\/?>/i).map(flat).filter(Boolean); // sans l'émoji de la partie
  // Date déjà écrite entre parenthèses « (06/2023) » : pas de parenthèses doublées
  const dates = more.map((x) => lowerFirst(x.replace(/^\((.*)\)$/, "$1").trim()));
  return more.length ? `${main} (${dates.join(", ")})` : main || "";
}
const BULLET = /^\s*[-*+]\s+(\[[ xX]\]\s+)?/;
const HEADING = /^#{1,6}\s/;
const isTable = (l) => /^\s*\|/.test(l);
const isSep = (l) => /^\s*\|[\s|:-]+\|\s*$/.test(l);
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|");
const isTitle = (c) => c.length > 1 && c.slice(1).every((x) => x.trim() === "<" || x.trim() === "^");

// Lignes situées sous le titre de la ligne `start`, jusqu'au titre suivant
function sectionAt(lines, start) {
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (HEADING.test(lines[i].trim())) break;
    out.push(lines[i]);
  }
  return out;
}

// Antécédents : titre en majuscules, puis « - case 1 : case 2, case 3 »
function antecedents(ls) {
  const out = [];
  let prevTable = false;
  // Tableau sans parties (« | **Antécédents** | < | ») : lignes regroupées par l'émoji placé devant, copiées comme avant
  // sous le nom de leur partie ; émoji sans partie (👁️) ou pas d'émoji : « Autres »
  let parties = null;
  const vider = () => {
    if (!parties) return;
    MODULES.filtres._test.PARTIES.forEach(([, nom], k) => {
      if (!parties[k]) return;
      if (out.length) out.push("");
      out.push(nom.toUpperCase(), ...parties[k]);
    });
    parties = null;
  };
  for (const l of ls) {
    const table = isTable(l);
    const first = table && !prevTable;
    prevTable = table;
    if (!l.trim() || isSep(l)) continue;
    if (!table) {
      vider();
      const t = flat(l.replace(BULLET, ""));
      if (t) out.push("- " + t);
      continue;
    }
    const c = cells(l);
    if (isTitle(c)) {
      vider();
      if (/^Antécédents$/i.test(flat(c[0]))) { parties = {}; continue; }
      if (out.length) out.push(""); // ligne vide avant chaque titre sauf le premier
      out.push(flat(c[0]).replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").trim().toUpperCase()); // titre sans émoji
      continue;
    }
    if (first) continue; // en-tête d'un ancien tableau (ATCD | Détails)
    const a = atcdName(c[0]);
    // un seul « : » par ligne : les suivants deviennent des virgules
    const r = lowerFirst(c.slice(1).map(flat).filter(Boolean).join(", ")).replace(/\s*:\s*/g, ", ");
    if (!a && !r) continue;
    const ligne = "- " + (a && r ? `${a} : ${r}` : a || r);
    if (!parties) { out.push(ligne); continue; }
    const P = MODULES.filtres._test.PARTIES;
    const emo = (flat(c[0].replace(/<[^>]*>/g, "")).match(/^\p{Extended_Pictographic}/u) || [""])[0];
    let k = emo ? P.findIndex(([e]) => e.replace(/\uFE0F/g, "") === emo) : -1;
    if (k < 0) k = P.findIndex(([, nom]) => nom === "Autres");
    (parties[k] = parties[k] || []).push(ligne);
  }
  vider();
  return out.some((l) => l.startsWith("- ")) ? out.join("\n") : "";
}

// Histoire de la maladie : une ligne par puce principale, sans gras ;
// ses sous-puces (et sous-sous-puces) à la suite, en phrases : « - Mercredi 25/11 : Chute. Cs SAU : souffle, 38.5. ECG en cours. »
function histoire(ls) {
  const close = (s) => (/[.!?…]$/.test(s) ? s : s + ".");
  const out = [];
  const avecSuite = new Set(); // lignes qui ont reçu des sous-puces : terminées par un point
  for (const raw of ls) {
    const l = raw.replace(/==|\*\*|__|~~/g, "").trimEnd();
    const t = l.trim();
    if (!t || t === "-") continue;
    if (!/^\s/.test(l) || !out.length) {
      out.push(t);
      continue;
    }
    const s = upperFirst(t.replace(BULLET, "").trim());
    if (!s) continue;
    const k = out.length - 1;
    // Après « Mercredi 25/11 : » la première phrase suit directement ; sinon la phrase précédente est close par un point
    out[k] = /:$/.test(out[k]) ? out[k] + " " + s : close(out[k]) + " " + s;
    avecSuite.add(k);
  }
  return out.map((l, k) => (avecSuite.has(k) ? close(l) : l)).join("\n");
}

// Traitement habituel : nom du médicament, et « : posologie » si la 2e colonne est remplie
function traitementHabituel(ls) {
  const rows = ls.filter((l) => isTable(l) || !l.trim());
  const start = rows.findIndex((l) => isTable(l) && /habituel/i.test(l));
  const names = [];
  for (let i = start < 0 ? 0 : start + 1; i < rows.length; i++) {
    const l = rows[i];
    if (!isTable(l)) {
      if (start >= 0) break;
      continue;
    }
    if (isSep(l)) continue;
    // Tableau unique « Traitement » (pas de tableau « habituel ») : seulement les médicaments non barrés
    if (start < 0 && /~~/.test(cells(l)[0] || "")) continue;
    const c = cells(l).map(clean);
    if (isTitle(c) || c[0] === "Nom" || (/^Traitement$/i.test(c[0]) && /^Posologie$/i.test(c[1] || ""))) continue;
    c[0] = c[0].replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").trim(); // émoji de classe devant le médicament : pas copié
    if (c[0]) names.push(c[1] ? `${c[0]} : ${c[1]}` : c[0]);
  }
  return names.join("\n");
}

// Mode de vie : tel quel, puces gardées (sous-puces de l'Autonomie en retrait), sans gras.
// Intitulés non renseignés retirés ; un intitulé dont seules des sous-puces sont remplies (« Autonomie : ») est gardé
function modeDeVie(ls) {
  const items = [];
  for (const l of ls) {
    const m = l.match(/^(\s*)[-*+]\s+(.*)$/);
    if (!m) {
      if (l.trim()) items.push({ level: 0, text: clean(l), texte: true });
      continue;
    }
    const level = m[1].replace(/\t/g, "    ").length >= 2 ? 1 : 0;
    const text = clean(m[2]).replace(/^([^:]*:\s*)(.*)$/, (x, a, b) => a + lowerFirst(b)).trim();
    if (text && text !== "-") items.push({ level, text });
  }
  const vide = (t) => /:\s*$/.test(t);
  return items
    .filter((it, k) => {
      if (!vide(it.text)) return true;
      if (it.level) return false;
      // Intitulé vide : gardé seulement s'il a une sous-puce remplie
      for (let j = k + 1; j < items.length && items[j].level > 0; j++) if (!vide(items[j].text)) return true;
      return false;
    })
    .map((it) => (it.texte ? "" : it.level ? "  - " : "- ") + it.text)
    .join("\n");
}

// Un jour d'hospitalisation (puce principale à la ligne `start`) : ses sous-puces, une par ligne, sans gras.
// Sans sous-puce : le texte après la date.
function jour(lines, start) {
  const m = lines[start].match(/^[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/);
  const t = m ? m[1] : lines[start];
  const b = t.match(/^\*\*(.+?)\*\*\s*:?\s*(.*)$/);
  const i = t.indexOf(":");
  const head = clean(b ? b[2] : i >= 0 ? t.slice(i + 1) : "");
  const sub = [];
  for (let k = start + 1; k < lines.length; k++) {
    const l = lines[k];
    if (!l.trim()) continue;
    if (!/^\s/.test(l)) break; // puce principale suivante, titre ou texte non indenté
    const s = clean(l.replace(BULLET, ""));
    if (s) sub.push(s);
  }
  // majuscule au début, ligne vide avant chaque « Au niveau … » / « Sur le plan … »
  const parts = sub.length ? sub : [head].filter(Boolean);
  return upperFirst(parts.map((p, n) => (n && /^(au niveau|sur le plan)/i.test(p) ? "\n" + p : p)).join("\n"));
}

// Examen clinique d'entrée : même texte que le générateur « Observation classique » (Général → Neurologique)
function examenEntree(srcLines) {
  const h = srcLines.findIndex(l => /^#{1,6}\s/.test(l.trim()) && /Examen clinique d'entrée/i.test(l));
  if (h < 0) return "";
  let e = srcLines.findIndex((l, i) => i > h && /^#{1,5}\s/.test(l.trim()));
  if (e < 0) e = srcLines.length;
  const content = srcLines.join("\n");
  const allTasks = [];
  const fields = {};
  let sub = "";
  for (let i = h + 1; i < e; i++) {
    const l = srcLines[i];
    const hh = l.match(/^#{1,6}\s+(.*)$/);
    if (hh) sub = hh[1].trim();
    const m = l.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
    if (m) allTasks.push({ text: m[2], completed: m[1] !== " ", line: i, section: { subpath: sub } });
    const f = l.match(/^(\w+)::\s*(.*)$/);
    if (f) fields[f[1].toLowerCase()] = f[2].trim();
  }
  const page = { constantes: fields.constantes || null };

  function getField(name) {
    const lines = content.split("\n");
    const startRegex = new RegExp(`^${name}::[ \\t]*(.*)$`, "i");

    let found = false;
    let out = [];

    for (const raw of lines) {
      const line = raw.trim();

      if (!found) {
        const match = raw.match(startRegex);
        if (match) {
          found = true;
          if (match[1]?.trim()) out.push(match[1].trim());
        }
        continue;
      }

      if (
        line.startsWith("```") ||
        line === "---" ||
        /^#{1,6}\s+/.test(line) ||
        /^\*\*.+\*\*/.test(line) ||
        /^\s*[-*]\s+\[[ xX]\]/.test(raw) ||
        /^[A-Za-zÀ-ÿ0-9_-]+::?(?!\S*\/\/)/.test(line) && /^(atcd|allergies|traitements|histoiremaladie|constantes|poids|autres|conclusion)\s*:/i.test(line)
      ) {
        break;
      }

      out.push(raw);
    }

    return out.join("\n").trim();
  }

  function normKey(s) {
    return String(s || "")
      .toLocaleLowerCase("fr-FR")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[.\s]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function dedupLine(line) {
    const m = String(line).match(/^([^:]{1,40}) : (.*)$/);
    if (!m) return line;
    const seen = new Set();
    const items = m[2].split(/,\s+/).filter(x => {
      const k = normKey(x);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return `${m[1]} : ${items.join(", ")}`;
  }

  function sectionTasks(sectionName) {
    return allTasks.filter(t => String(t.section?.subpath || "") === sectionName);
  }

  function starts(tasks, label) {
    return tasks.find(t => String(t.text).trim().startsWith(label));
  }

  function exact(tasks, label) {
    return tasks.find(t => String(t.text).trim() === label);
  }

  function precision(task, field) {
    if (task?.[field]) return String(task[field]).trim();
    const nextLine = content.split("\n")[Number(task?.line) + 1] || "";
    return nextLine.replace(/^\s*-\s*Détail\s*:\s*/i, "").trim();
  }

  let lines = [];

  /* =========================
     ÉTAT GÉNÉRAL
  ========================= */

  (() => {
    const tasks = allTasks;
    const bon = starts(tasks, "Bon état général");
    const altere = starts(tasks, "Altération de l'état général");

    let out = [];

    if (bon?.completed) out.push("bon état général");

    if (altere?.completed) {
      const p = precision(altere, "precision_etat_general");
      out.push(p || "altération de l'état général");
    }

    if (out.length) lines.push("Général : " + out.join(", "));
  })();

  /* =========================
     CONSTANTES
  ========================= */

  (() => {
    const rawConst = page.constantes;
    const poidsTaille = getField("poids").trim();
    const commaCount = (poidsTaille.match(/,/g) || []).length;
    const lastCommaIndex = poidsTaille.lastIndexOf(",");
    const separatorIndex =
      commaCount >= 2 || /,\s+/.test(poidsTaille) || (commaCount === 1 && poidsTaille.includes("."))
        ? lastCommaIndex
        : -1;
    const poidsRaw =
      separatorIndex === -1
        ? poidsTaille
        : poidsTaille.slice(0, separatorIndex).trim();
    const tailleRaw =
      separatorIndex === -1
        ? ""
        : poidsTaille.slice(separatorIndex + 1).trim();
    const poids = poidsRaw
      .replace(/\s*kg\s*$/i, "")
      .trim();
    const taille = tailleRaw
      .replace(/\s*cm\s*$/i, "")
      .trim();

    const vals = rawConst
      ? String(rawConst).split(",").map(x => x.trim())
      : [];
    const [ta, fc, sat, temp] = vals;

    let out = [];

    if (ta && ta !== "0") out.push("TA " + ta + " mmHg");
    if (fc && fc !== "0") out.push("FC " + fc + "/min");
    if (sat && sat !== "0") out.push("Sat " + sat);
    if (temp && temp !== "0") out.push("T " + temp + " °C");
    if (poids && !/^0(?:[,.]0+)?$/.test(poids)) out.push("poids " + poids + " kg");
    if (taille && !/^0(?:[,.]0+)?$/.test(taille)) out.push("taille " + taille + " cm");

    if (out.length) lines.push("Constantes : " + out.join(", "));
  })();

  /* =========================
     AUSCULTATION CARDIAQUE
  ========================= */

  (() => {
    const tasks = sectionTasks("Auscultation cardiaque");

    const normal = starts(tasks, "Normal");
    const irregulier = starts(tasks, "Rythme irrégulier");
    const douleurThoracique = starts(tasks, "Douleur thoracique");
    const souffle = starts(tasks, "Souffle");
    const dyspnee = starts(tasks, "Dyspnée");
    const omi = starts(tasks, "OMI");

    const normalChecked = !!normal?.completed;
    const irregulierChecked = !!irregulier?.completed;
    const douleurThoraciqueChecked = !!douleurThoracique?.completed;
    const souffleChecked = !!souffle?.completed;
    const dyspneeChecked = !!dyspnee?.completed;
    const omiChecked = !!omi?.completed;

    const baseCardio =
      normalChecked ||
      irregulierChecked ||
      douleurThoraciqueChecked ||
      souffleChecked ||
      dyspneeChecked ||
      omiChecked;

    let out = [];

    if (!baseCardio) return;

    if (irregulierChecked) out.push("BDC irréguliers");
    else out.push("BDC réguliers");

    if (douleurThoraciqueChecked) {
      const p = precision(douleurThoracique, "precision_douleur_thoracique");
      out.push(p ? `douleur ${p}` : "douleur thoracique");
    } else {
      out.push("pas de douleur thoracique");
    }

    if (souffleChecked) {
      const p = precision(souffle, "precision_souffle");
      out.push(p ? "souffle " + p : "souffle");
    } else {
      out.push("sans souffle");
    }

    if (omiChecked) {
      const p = precision(omi, "precision_omi");
      out.push(p ? `OMI ${p}` : "OMI");
    } else {
      out.push("absence d'OMI");
    }

    if (dyspneeChecked) {
      const p = precision(dyspnee, "precision_dyspnee_cardio");
      out.push(p || "dyspnée");
    }

    lines.push("Cardio : " + out.join(", "));
  })();

  /* =========================
     RESPIRATOIRE
  ========================= */

  (() => {
    const tasksCardio = sectionTasks("Auscultation cardiaque");
    const tasks = sectionTasks("Examen respiratoire");

    const normal = starts(tasks, "Normal");
    const mvDiminue = starts(tasks, "Diminution du murmure vésiculaire");
    const crepitants = starts(tasks, "Râles crépitants");
    const sibilants = starts(tasks, "Sibilants");
    const dyspneeCardio = starts(tasksCardio, "Dyspnée");
    const dyspneeRespi = starts(tasks, "Dyspnée");
    const toux = starts(tasks, "Toux");

    const normalChecked = !!normal?.completed;
    const mvDiminueChecked = !!mvDiminue?.completed;
    const crepitantsChecked = !!crepitants?.completed;
    const sibilantsChecked = !!sibilants?.completed;
    const cardioDyspnee = !!dyspneeCardio?.completed;
    const respiDyspnee = !!dyspneeRespi?.completed;
    const touxChecked = !!toux?.completed;

    const baseRespi =
      normalChecked ||
      mvDiminueChecked ||
      crepitantsChecked ||
      sibilantsChecked ||
      cardioDyspnee ||
      respiDyspnee ||
      touxChecked;

    if (!baseRespi) return;

    let out = [];

    if (normalChecked && !mvDiminueChecked) {
      out.push("murmure vésiculaire normal");
    }

    if (mvDiminueChecked) {
      const p = precision(mvDiminue, "precision_mv");
      out.push(p ? `diminution du murmure vésiculaire ${p}` : "diminution du murmure vésiculaire");
    }

    if (crepitantsChecked) {
      const p = precision(crepitants, "precision_crepitants");
      out.push(p ? `râles crépitants ${p}` : "râles crépitants");
    }

    if (sibilantsChecked) {
      const p = precision(sibilants, "precision_sibilants");
      out.push(p ? `sibilants ${p}` : "sibilants");
    }

    if (!crepitantsChecked && !sibilantsChecked && (normalChecked || mvDiminueChecked)) {
      out.push("absence de bruits surajoutés");
    }

    if (touxChecked) {
      const p = precision(toux, "precision_toux");
      out.push(p ? `toux ${p}` : "toux");
    } else {
      out.push("absence de toux");
    }

    if (!cardioDyspnee && !respiDyspnee) {
      out.push("absence de dyspnée");
    } else {
      let vals = [];

      if (cardioDyspnee) {
        const p = precision(dyspneeCardio, "precision_dyspnee_cardio");
        vals.push(p || "dyspnée");
      }

      if (respiDyspnee) {
        const p = precision(dyspneeRespi, "precision_dyspnee_respi");
        const val = p || "dyspnée";
        if (!vals.includes(val)) vals.push(val);
      }

      out.push(vals.join(", "));
    }

    lines.push("Respiratoire : " + out.join(", "));
  })();

  /* =========================
     ABDOMEN
  ========================= */

  (() => {
    const tasks = sectionTasks("Abdomen");

    const normal = starts(tasks, "Normal");
    const souple = starts(tasks, "Souple");
    const sansDefense = starts(tasks, "Sans défense");
    const sansMasse = starts(tasks, "Sans masse palpée");

    const defense = starts(tasks, "Défense");
    const douleur = starts(tasks, "Douleur");
    const masse = starts(tasks, "Masse");
    const transit = starts(tasks, "Trouble du transit");

    const normalChecked = !!normal?.completed;
    const soupleChecked = !!souple?.completed;
    const sansDefenseChecked = !!sansDefense?.completed;
    const sansMasseChecked = !!sansMasse?.completed;

    const defenseChecked = !!defense?.completed;
    const douleurChecked = !!douleur?.completed;
    const masseChecked = !!masse?.completed;
    const transitChecked = !!transit?.completed;

    const anyAnomaly = douleurChecked || defenseChecked || masseChecked || transitChecked;

    if (!normalChecked && !anyAnomaly && !soupleChecked && !sansDefenseChecked && !sansMasseChecked) return;

    let out = [];

    if (normalChecked) {
      if (!douleurChecked) out.push("indolore");
      if (!transitChecked) out.push("pas de trouble du transit");
    }

    if (soupleChecked && !defenseChecked) out.unshift("abdomen souple");
    if (sansDefenseChecked && !defenseChecked) out.push("absence de défense");
    if (sansMasseChecked && !masseChecked) out.push("absence de masse palpée");

    if (douleurChecked) {
      const p = precision(douleur, "precision_douleur_abdo");
      out.push(p || "douleur abdominale");
    }

    if (defenseChecked) out.push("défense");

    if (masseChecked) {
      const p = precision(masse, "precision_masse_abdo");
      out.push(p || "masse abdominale");
    }

    if (transitChecked) {
      const p = precision(transit, "precision_transit");
      out.push(p || "trouble du transit");
    }

    if (!normalChecked && anyAnomaly) {
      if (!douleurChecked) out.push("indolore");
      if (!defenseChecked && !sansDefenseChecked) out.push("absence de défense");
      if (!masseChecked && !sansMasseChecked) out.push("absence de masse palpée");
      if (!transitChecked) out.push("pas de trouble du transit");
      if (!soupleChecked && !defenseChecked) out.unshift("abdomen souple");
    }

    if (defenseChecked) {
      out = out.filter(x => x !== "abdomen souple" && x !== "absence de défense");
    }

    out = [...new Set(out)];

    if (out.length) lines.push("Abdomen : " + out.join(", "));
  })();

  /* =========================
     URINAIRE
  ========================= */

  (() => {
    const tasks = sectionTasks("Urinaire");

    const normal = starts(tasks, "Normal");
    const sfu = starts(tasks, "Signes fonctionnels urinaires");
    const dfl = starts(tasks, "Douleur fosse lombaire");

    const normalChecked = !!normal?.completed;
    const sfuChecked = !!sfu?.completed;
    const dflChecked = !!dfl?.completed;

    if (!normalChecked && !sfuChecked && !dflChecked) return;

    if (normalChecked) {
      lines.push("Urinaire : absence de signes fonctionnels urinaires, absence de douleur en fosse lombaire");
      return;
    }

    let out = [];

    if (sfuChecked) {
      const p = precision(sfu, "precision_sfu");
      out.push(p || "signes fonctionnels urinaires");
    } else {
      out.push("absence de signes fonctionnels urinaires");
    }

    if (dflChecked) {
      const p = precision(dfl, "precision_dfl");
      out.push(p ? `douleur fosse lombaire ${p}` : "douleur fosse lombaire");
    } else {
      out.push("absence de douleur en fosse lombaire");
    }

    lines.push("Urinaire : " + out.join(", "));
  })();

  /* =========================
     ORL
  ========================= */

  (() => {
    const tasks = sectionTasks("ORL");

    const normal = starts(tasks, "Normal");
    const thyroNormale = starts(tasks, "Thyroïde normale");
    const conjNormales = starts(tasks, "Conjonctives normales");
    const tympansNormaux = starts(tasks, "Tympans normaux");

    const rhinite = starts(tasks, "Rhinite");
    const sinus = starts(tasks, "Douleurs sinusiennes");
    const adp = starts(tasks, "Adénopathies cervicales");
    const thyroide = starts(tasks, "Anomalie thyroïdienne");
    const oculaire = starts(tasks, "Oculaire");
    const buccal = starts(tasks, "Buccal");
    const oreilles = starts(tasks, "Oreilles");

    const normalChecked = !!normal?.completed;
    const rhiniteChecked = !!rhinite?.completed;
    const sinusChecked = !!sinus?.completed;
    const adpChecked = !!adp?.completed;
    const thyroChecked = !!thyroide?.completed;
    const oculaireChecked = !!oculaire?.completed;
    const buccalChecked = !!buccal?.completed;
    const oreillesChecked = !!oreilles?.completed;

    const anyAnomaly =
      rhiniteChecked ||
      sinusChecked ||
      adpChecked ||
      thyroChecked ||
      oculaireChecked ||
      buccalChecked ||
      oreillesChecked;

    if (!normalChecked && !anyAnomaly && !thyroNormale?.completed && !conjNormales?.completed && !tympansNormaux?.completed) return;

    let out = [];

    if (rhiniteChecked) {
      const p = precision(rhinite, "precision_rhinite");
      out.push(p ? `rhinite ${p}` : "rhinite");
    }

    if (sinusChecked) {
      const p = precision(sinus, "precision_sinus");
      out.push(p ? `douleur sinus ${p}` : "douleur sinusienne");
    }

    if (adpChecked) {
      const p = precision(adp, "precision_adp_cervicales");
      out.push(p || "adénopathies cervicales");
    }

    if (thyroChecked) {
      const p = precision(thyroide, "precision_thyroide");
      out.push(p || "anomalie thyroïdienne");
    }

    if (oculaireChecked) {
      const p = precision(oculaire, "precision_oculaire");
      out.push(p || "anomalie oculaire");
    }

    if (buccalChecked) {
      const p = precision(buccal, "precision_buccal");
      out.push(p || "anomalie buccale");
    }

    if (oreillesChecked) {
      const p = precision(oreilles, "precision_oreilles");
      out.push(p || "anomalie des oreilles");
    }

    if (normalChecked || anyAnomaly) {
      if (!rhiniteChecked) out.push("pas de rhinite");
      if (!sinusChecked) out.push("pas de douleurs sinusiennes");
      if (!adpChecked) out.push("pas d'adénopathies cervicales");
      if (!buccalChecked) out.push("examen buccal normal");
    }

    if (thyroNormale?.completed && !thyroChecked) {
      out.push("pas d'anomalie à la palpation thyroïdienne");
    }

    if (conjNormales?.completed && !oculaireChecked) {
      out.push("conjonctives normales");
    }

    if (tympansNormaux?.completed && !oreillesChecked) {
      out.push("tympans normaux");
    }

    out = [...new Set(out)];

    if (out.length) lines.push("ORL : " + out.join(", "));
  })();

  /* =========================
     NEUROLOGIQUE
  ========================= */

  (() => {
    const tasks = sectionTasks("Neurologique");

    const normal = exact(tasks, "Normal");

    const pcNormales = exact(tasks, "Paires crâniennes intactes");
    const pupillesNormales = exact(tasks, "Pupilles normales");
    const cutaneNormal = exact(tasks, "Examen cutané normal");

    const conscience = starts(tasks, "Conscience");
    const pc = starts(tasks, "Paires crâniennes");
    const raideur = exact(tasks, "Raideur nucale");
    const cephalees = starts(tasks, "Céphalées");
    const nausees = exact(tasks, "Nausées");
    const vomissements = exact(tasks, "Vomissements");
    const pupilles = starts(tasks, "Pupilles");
    const cutane = starts(tasks, "Examen cutané");
    const deficit = starts(tasks, "Déficit sensitivo-moteur");

    const normalChecked = !!normal?.completed;

    const conscienceChecked = !!conscience?.completed;
    const pcChecked = !!pc?.completed && String(pc.text).trim() !== "Paires crâniennes intactes";
    const raideurChecked = !!raideur?.completed;
    const cephaleesChecked = !!cephalees?.completed;
    const nauseesChecked = !!nausees?.completed;
    const vomissementsChecked = !!vomissements?.completed;
    const pupillesChecked = !!pupilles?.completed && String(pupilles.text).trim() !== "Pupilles normales";
    const cutaneChecked = !!cutane?.completed && String(cutane.text).trim() !== "Examen cutané normal";
    const deficitChecked = !!deficit?.completed;

    let out = [];

    if (conscienceChecked) {
      const p = precision(conscience, "precision_conscience");
      out.push(p || "trouble de conscience");
    }

    if (pcChecked) {
      const p = precision(pc, "precision_pc");
      out.push(p || "anomalie des paires crâniennes");
    }

    if (raideurChecked) out.push("raideur nucale");

    if (cephaleesChecked) {
      const p = precision(cephalees, "precision_cephalees");
      out.push(p ? `céphalée ${p}` : "céphalées");
    }

    if (nauseesChecked && vomissementsChecked) {
      out.push("nausées et vomissements");
    } else if (nauseesChecked) {
      out.push("nausées sans vomissements");
    } else if (vomissementsChecked) {
      out.push("vomissements");
    }

    if (pupillesChecked) {
      const p = precision(pupilles, "precision_pupilles");
      out.push(p || "anomalie pupillaire");
    }

    if (cutaneChecked) {
      const p = precision(cutane, "precision_cutane");
      out.push(p || "anomalie cutanée");
    }

    if (deficitChecked) {
      const p = precision(deficit, "precision_deficit");
      out.push(p || "déficit neurologique");
    }

    const anyAnomaly = out.length > 0;

    if (!normalChecked && !anyAnomaly && !pcNormales?.completed && !pupillesNormales?.completed && !cutaneNormal?.completed) return;

    if (normalChecked || anyAnomaly) {
      if (!conscienceChecked) out.push("conscience normale");
      if (!cephaleesChecked) out.push("absence de céphalées");
      if (!nauseesChecked && !vomissementsChecked) out.push("absence de nausées ou de vomissements");
    }

    if (pcNormales?.completed && !pcChecked) out.push("paires crâniennes intactes");
    if (pupillesNormales?.completed && !pupillesChecked) out.push("pupilles normales");
    if (cutaneNormal?.completed && !cutaneChecked) out.push("examen cutané normal");

    out = [...new Set(out)];

    if (out.length) lines.push("Neurologique : " + out.join(", "));
  })();

  return lines.map(dedupLine).join("\n").trim();
}

// ---------- Examen clinique d'entrée : Valider (texte à copier) / Retour (cases à cocher) ----------
// Valider remplace les cases par le texte généré ; la version à cocher reste dans la note, dans un encadré replié
// sous le texte, que Retour remet en place. Rien n'est gardé hors de la note : le retour marche sur tous les PC.

// Encadré caché à l'affichage (voir copier.css) : on ne voit que le texte validé et le bouton Retour
const ENCADRE = "> [!examen-a-cocher]- Examen à cocher";
// L'ancien encadré [!abstract] (premières notes validées) est reconnu aussi
const isEncadre = (l) => /^>\s*\[!(examen-a-cocher|abstract)\][-+]?\s*Examen à cocher\s*$/.test(l.trim());

// Bornes de la section : du titre jusqu'au titre suivant de niveau 1 à 5 (les ###### sont des sous-parties de l'examen)
function bornesExamen(ls) {
  const h = ls.findIndex((l) => /^#{1,6}\s/.test(l.trim()) && /Examen clinique d'entrée/i.test(l));
  if (h < 0) return null;
  let e = ls.findIndex((l, i) => i > h && /^#{1,5}\s/.test(l.trim()));
  if (e < 0) e = ls.length;
  return { h, e };
}

// État de la section : « valide » si l'encadré de la version à cocher est là
function etatExamen(ls) {
  const b = bornesExamen(ls);
  if (!b) return null;
  return ls.slice(b.h + 1, b.e).some(isEncadre) ? "valide" : "a-cocher";
}

// Texte validé (au-dessus de l'encadré), pour le bouton Copier une fois l'examen validé
function texteValide(ls) {
  const b = bornesExamen(ls);
  if (!b) return "";
  const out = [];
  for (let i = b.h + 1; i < b.e && !isEncadre(ls[i]); i++) if (ls[i].trim()) out.push(ls[i].trim());
  return out.join("\n");
}

// Nouveau texte de la note, ou une chaîne d'erreur précédée de « ! »
function validerExamen(text) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const b = bornesExamen(ls);
  if (!b) return "!Titre « Examen clinique d'entrée » introuvable";
  if (etatExamen(ls) === "valide") return "!Examen déjà validé";
  const genere = examenEntree(ls);
  if (!genere) return "!Rien de coché dans l'examen clinique d'entrée";
  const section = ls.slice(b.h + 1, b.e);
  while (section.length && !section[section.length - 1].trim()) section.pop();
  while (section.length && !section[0].trim()) section.shift();
  const encadre = [ENCADRE, ...section.map((l) => (l ? "> " + l : ">"))];
  ls.splice(b.h + 1, b.e - b.h - 1, "", ...genere.split("\n"), "", ...encadre, "");
  return ls.join(nl);
}

function retourExamen(text, force = false) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const b = bornesExamen(ls);
  if (!b) return "!Titre « Examen clinique d'entrée » introuvable";
  const d = ls.findIndex((l, i) => i > b.h && i < b.e && isEncadre(l));
  if (d < 0) return "!Pas de version à cocher dans la note";
  const orig = [];
  let f = d + 1;
  for (; f < b.e && /^>/.test(ls[f]); f++) orig.push(ls[f].replace(/^> ?/, ""));
  // Texte validé qui ne correspond plus aux cases (corrigé à la main) : on demande avant de l'effacer (« ? » = question)
  const norm = (arr) => arr.map((l) => l.trim()).filter(Boolean).join("\n");
  const genere = examenEntree([ls[b.h], ...orig]);
  if (!force && norm(ls.slice(b.h + 1, d)) !== norm(genere.split("\n")))
    return "?Le texte validé ne correspond plus aux cases cochées (corrigé à la main ?).\n\nRevenir quand même aux cases à cocher ? Le texte validé sera remplacé.";
  // Ce qui a été écrit sous l'encadré est gardé, après les cases
  const suite = ls.slice(f, b.e);
  while (suite.length && !suite[0].trim()) suite.shift();
  while (suite.length && !suite[suite.length - 1].trim()) suite.pop();
  ls.splice(b.h + 1, b.e - b.h - 1, "", ...orig, "", ...(suite.length ? [...suite, ""] : []));
  return ls.join(nl);
}

const KINDS = [
  { re: /Antécédents/i, build: antecedents },
  { re: /Mode de vie/i, build: modeDeVie },
  { re: /HDM|Histoire de la maladie/i, build: histoire },
  { re: /Traitement/i, build: traitementHabituel },
  { re: /Examen clinique d'entrée/i, build: (ls) => (etatExamen(ls) === "valide" ? texteValide(ls) : examenEntree(ls)), wholeNote: true, examen: true },
];

// ---------- Plugin ----------

module.exports = class CopyButtonsPlugin extends Plugin {
  onload() {
    // Mode modification (pas de bouton sur les titres) : mêmes actions par la palette de commandes
    this.addCommand({
      id: "valider-examen-entree",
      name: "Valider l'examen clinique d'entrée (texte à copier)",
      checkCallback: (checking) => this.commandeExamen(checking, validerExamen),
    });
    this.addCommand({
      id: "retour-examen-entree",
      name: "Revenir à l'examen clinique d'entrée à cocher",
      checkCallback: (checking) => this.commandeExamen(checking, retourExamen),
    });

    this.registerMarkdownPostProcessor((el, ctx) => {
      const info = ctx.getSectionInfo(el);
      if (!info) return;
      const lines = info.text.split(/\r?\n/);

      // Titres
      const h = el.querySelector("h1, h2, h3, h4, h5, h6");
      if (h) {
        const line = lines[info.lineStart] || "";
        const kind = KINDS.find((k) => HEADING.test(line.trim()) && k.re.test(line));
        if (kind) {
          this.addButton(h, h.firstChild, ctx.sourcePath, (ls) => {
            const idx = findLine(ls, line, info.lineStart);
            return idx < 0 ? "" : kind.wholeNote ? kind.build(ls) : kind.build(sectionAt(ls, idx));
          });
          if (kind.examen) this.addValiderButton(h, ctx.sourcePath, etatExamen(lines));
        }
      }

      // Jours d'hospitalisation : puces principales d'une liste située sous le titre Hospitalisation
      const ul = el.querySelector(":scope > ul, :scope > ol");
      if (!ul) return;
      let headingLine = "";
      for (let i = Math.min(info.lineStart, lines.length - 1); i >= 0; i--) {
        if (HEADING.test((lines[i] || "").trim())) {
          headingLine = lines[i];
          break;
        }
      }
      if (!/Hospitalisation/i.test(headingLine)) return;

      const topLines = [];
      for (let i = info.lineStart; i <= info.lineEnd; i++) {
        if (/^[-*+]\s/.test(lines[i])) topLines.push(i);
      }
      const items = Array.from(ul.children).filter((c) => c.tagName === "LI");
      items.forEach((li, n) => {
        const lineNo = topLines[n];
        if (lineNo === undefined) return;
        const original = lines[lineNo];
        // En premier dans la puce : l icône flotte à droite de sa première ligne
        this.addButton(li, li.firstChild, ctx.sourcePath, (ls) => {
          const idx = findLine(ls, original, lineNo);
          return idx < 0 ? "" : jour(ls, idx);
        });
      });
    });
  }

  commandeExamen(checking, fn) {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file) return false;
    if (!checking) this.modifierNote(view.file.path, fn);
    return true;
  }

  // Bouton Valider (cases → texte) ou Retour (texte → cases) à côté du bouton Copier du titre
  addValiderButton(h, sourcePath, etat) {
    if (!etat || h.querySelector(":scope > .examen-valider-btn")) return;
    const btn = createEl("button", { cls: "copy-buttons-btn examen-valider-btn clickable-icon", attr: { type: "button" } });
    const montrer = (valide) => {
      setIcon(btn, valide ? "undo-2" : "check-check");
      btn.setAttr("aria-label", valide ? "Retour : remettre les cases à cocher" : "Valider : remplacer les cases par le texte à copier");
    };
    montrer(etat === "valide");
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      // État lu au moment du clic, sur le texte même qui sera modifié : le titre n'est pas toujours redessiné après coup
      let valide = false;
      const basculer = (t, force) => {
        valide = etatExamen(t.split(/\r?\n/)) === "valide";
        return valide ? retourExamen(t, force) : validerExamen(t);
      };
      if (await this.modifierNote(sourcePath, basculer)) montrer(!valide);
    });
    h.insertBefore(btn, h.firstChild);
  }

  // Applique fn (texte, force → texte, « !erreur » ou « ?question ») à la note : par l'éditeur en mode modification
  // (Ctrl+Z possible), sinon par le fichier. Une question est posée à l'utilisateur ; sur oui, fn est rappelée avec force
  async modifierNote(path, fn) {
    const appliquer = (t) => {
      const r = fn(t, false);
      if (!r.startsWith("?")) return r;
      return window.confirm(r.slice(1)) ? fn(t, true) : "!";
    };
    const view = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
      .find((v) => v instanceof MarkdownView && v.file && v.file.path === path && v.getMode() === "source");
    if (view && view.editor) {
      const old = view.editor.getValue();
      const neu = appliquer(old);
      if (neu.startsWith("!")) {
        if (neu.length > 1) new Notice(neu.slice(1));
        return false;
      }
      const cm = view.editor.cm;
      if (cm && cm.dispatch) {
        let a = 0;
        while (a < old.length && old[a] === neu[a]) a++;
        let b = 0;
        while (b < old.length - a && b < neu.length - a && old[old.length - 1 - b] === neu[neu.length - 1 - b]) b++;
        const top = cm.scrollDOM.scrollTop;
        cm.dispatch({ changes: { from: a, to: old.length - b, insert: neu.slice(a, neu.length - b) }, scrollIntoView: false });
        requestAnimationFrame(() => (cm.scrollDOM.scrollTop = top));
      } else view.editor.setValue(neu);
      return true;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return false;
    let echec = false, msg = "";
    await this.app.vault.process(file, (t) => {
      const r = appliquer(t);
      if (r.startsWith("!")) {
        echec = true;
        msg = r.slice(1);
        return t;
      }
      return r;
    });
    if (msg) new Notice(msg);
    return !echec;
  }

  addButton(parent, before, sourcePath, build) {
    const btn = createEl("button", { cls: "copy-buttons-btn clickable-icon", attr: { "aria-label": "Copier", type: "button" } });
    setIcon(btn, "copy");
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Relire la note au clic : le texte copié est toujours celui du moment
      const file = this.app.vault.getAbstractFileByPath(sourcePath);
      if (!(file instanceof TFile)) return;
      // Pastilles d'importance (« - [!] », « 🔴 ») retirées : elles ne vont pas dans le texte copié
      const ls = (await this.app.vault.read(file)).split(/\r?\n/)
        .map((l) => l.replace(/^(\s*(?:>\s*)*[-*+]\s+)\[!\]\s+/, "$1").replace(/\s*🔴/g, "").replace(/<span class="pastille"><\/span>\s*/g, ""));
      const text = build(ls);
      if (!text) {
        new Notice("Rien à copier");
        return;
      }
      await copy(text);
      flash(btn);
    });
    if (before) parent.insertBefore(btn, before);
    else parent.appendChild(btn);
  }
};

// La ligne a pu bouger depuis l'affichage : la reprendre au même endroit, sinon la chercher
function findLine(ls, original, hint) {
  if (ls[hint] === original) return hint;
  let best = -1;
  ls.forEach((l, i) => {
    if (l === original && (best < 0 || Math.abs(i - hint) < Math.abs(best - hint))) best = i;
  });
  return best;
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

// Icône coche pendant 1,5 s après la copie
function flash(btn) {
  setIcon(btn, "check");
  btn.addClass("is-copied");
  setTimeout(() => {
    setIcon(btn, "copy");
    btn.removeClass("is-copied");
  }, 1500);
}

module.exports._test = { validerExamen, retourExamen, texteValide, etatExamen, antecedents, traitementHabituel, modeDeVie, jour, sectionAt, examenEntree, histoire };

  return module.exports;
})();

// ===== Examens complémentaires : émoji de catégorie, bouton + et colonne Examen (src/examens.js) =====
const module_examens = (function () {
  const module = { exports: {} };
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
];

// Examens proposés par le bouton +, selon l'émoji de la ligne (modifiables dans les réglages du plugin).
// L'unité entre parenthèses seulement quand elle est précisée dans les notes ; la valeur se tape seule dans la case du jour
const DEFAULT_EXAMS = {
  Biochimie: [
    "CRP", "PCT", "Albumine", "Protéines", "BNP (ng/L)", "NT-proBNP", "Troponine", "Ferritine", "Fer (mg/L)", "CST (%)",
    "Transferrine", "B12 (pmol/L)", "B9 (ng/ml)", "TSH", "ASAT", "ALAT", "GGT", "PAL", "Bilirubine", "Lipase", "LDH", "CPK",
    "Haptoglobine", "Glycémie", "HbA1c", "Calcium", "Phosphore", "Urée", "Acide urique", "Vitamine D", "EPS", "PSA", "EAL (anomalie lipidique)",
    "Cholestérol total", "HDL", "LDL", "Cholestérol non-HDL", "Triglycérides",
    "IgG (g/L)", "IgA", "IgM", "CLL K (mg/L)", "CLL L (mg/L)",
  ],
  Ionogramme: ["Na", "K", "Créatinine", "DFG", "Urée", "Mg", "Calcium", "Phosphore", "Chlore", "Bicarbonates"],
  Hématologie: [
    "Hb", "GB", "PNN", "Lymphocytes", "Monocytes", "Éosinophiles", "Plaquettes", "VGM", "Réticulocytes",
    "TP", "TCA", "Fibrinogène", "D-dimères", "Frottis",
  ],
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
          title: `${(index + 1) % 10} — ${label}`,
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

  return module.exports;
})();

// ===== Tableaux : lignes barrées en haut, fusion de cases au clic droit (src/tableaux.js) =====
const module_tableaux = (function () {
  const module = { exports: {} };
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

  return module.exports;
})();

// ===== Tableau des examens : boutons de catégorie, dates et colonne Examen fixes (src/filtres.js) =====
const module_filtres = (function () {
  const module = { exports: {} };
const { MarkdownView, Menu, Notice, Plugin, TFile, setIcon } = require("obsidian");

// Tableau des examens : boutons de catégorie au-dessus (🧂, 🧪, 🩸…), un clic n'affiche que cette catégorie (la première par défaut).
// Les dates (ligne d'en-tête) et la colonne Examen restent visibles pendant le défilement (voir filtres.css).
// Rien n'est écrit dans la note : le filtre ne vit que dans l'affichage, mémorisé par note le temps de la session.

const EMOJI = /^\s*(\p{Extended_Pictographic}️?)/u;
const DONE = "examFiltreFait";
const MESURE = "examFiltreMesure"; // hauteur et décalage mesurés sur le tableau affiché

// Caractères invisibles laissés dans les cases : Sheets Extended 1.x met « ​ » dans chaque case vide
const INVISIBLES = /[​⁠﻿]/g;
// Texte d'un élément, émojis compris : Obsidian 1.15 avec Sheets Extended 2.x affiche en mode modification les émojis
// comme des images (alt = l'émoji), absentes de textContent
const texteDe = (el) => {
  if (!el) return "";
  if (el.nodeType === 3) return el.data;
  if (el.nodeType !== 1) return "";
  if (el.tagName === "IMG") return el.getAttribute("alt") || "";
  let t = "";
  for (const n of el.childNodes) t += texteDe(n);
  return t;
};
const textOf = (cell) => texteDe(cell).replace(INVISIBLES, "").trim();
// Ligne d'en-tête : celle du thead, sinon la première ligne qui a des cases (Sheets Extended 1.x met des lignes vides en tête)
const enteteDe = (table) => table.querySelector("thead tr") || [...table.rows].find((r) => r.cells.length) || null;
// Lignes du corps : toutes les lignes hors en-tête, qu'elles soient dans un tbody ou non (Sheets Extended 2.x)
const corpsDe = (table) => {
  const head = enteteDe(table);
  return [...table.rows].filter((r) => r !== head && !(r.parentElement && r.parentElement.tagName === "THEAD"));
};

function isExamTable(table) {
  const head = enteteDe(table);
  return !!head && [...head.children].some((c) => textOf(c) === "Examen");
}

// Catégorie de chaque ligne : premier émoji trouvé dans ses cases, sinon celle de la ligne précédente (cases fusionnées).
function categorize(table) {
  const rows = corpsDe(table);
  let current = "";
  return rows.map((tr) => {
    // Ligne avec son propre bouton émoji : elle prend la catégorie du bouton. Bouton vide sur une ligne entièrement vide :
    // nouveau bloc sans catégorie (ces lignes étaient rangées à tort dans la dernière catégorie, ☣️ par exemple) ;
    // bouton vide sur une ligne remplie (« Hémocultures ») : elle garde la catégorie du dessus
    const own = tr.querySelector("button.exam-emoji-inline-picker");
    if (own) {
      const emo = (texteDe(own).match(EMOJI) || [, ""])[1].replace(/️/g, "");
      const vide = [...tr.children].every((c) => c.contains(own) || !textOf(c));
      if (emo || vide) current = emo;
    }
    for (const cell of tr.children) {
      const m = textOf(cell).match(EMOJI);
      if (m) {
        current = m[1].replace(/️/g, "");
        break;
      }
    }
    return { tr, cat: current };
  });
}

// Masque les colonnes de dates vides pour la catégorie affichée (ex. une colonne qui n'a qu'une coproculture
// disparaît quand on affiche le ionogramme). En mode modification, une colonne vide dans toutes les catégories
// (colonne du jour tout juste ajoutée par +) reste visible pour permettre la saisie.
function masquerColonnesVides(table, rows, vide) {
  const head = enteteDe(table);
  if (!head) return;
  const headCells = [...head.children];
  const examIdx = headCells.findIndex((c) => textOf(c) === "Examen");
  if (examIdx < 0) return;
  const full = headCells.length;
  const isSource = !!table.closest(".markdown-source-view");
  const cellAt = (tr, col) => {
    const cells = [...tr.children];
    const missing = full - cells.reduce((n, c) => n + (Number(c.getAttribute("colspan")) || 1), 0);
    let cIdx = Math.max(0, missing);
    for (const c of cells) {
      const span = Number(c.getAttribute("colspan")) || 1;
      if (col >= cIdx && col < cIdx + span) return c;
      cIdx += span;
    }
    return null;
  };
  const hasVisible = new Array(full).fill(false);
  const hasAny = new Array(full).fill(false);
  for (const r of rows) {
    if (r === vide) continue;
    const vis = r.tr.style.display !== "none";
    for (let col = examIdx + 1; col < full; col++) {
      const c = cellAt(r.tr, col);
      const txt = c ? textOf(c) : "";
      if (txt && txt !== "^" && txt !== "<") {
        hasAny[col] = true;
        if (vis) hasVisible[col] = true;
      }
    }
  }
  const hide = new Array(full).fill(false);
  for (let col = examIdx + 1; col < full; col++) {
    hide[col] = !hasVisible[col] && (!isSource || hasAny[col]);
  }
  if (hide.slice(examIdx + 1).every(Boolean)) hide.fill(false);
  headCells.forEach((c, col) => {
    if (col > examIdx) c.style.display = hide[col] ? "none" : "";
  });
  for (const r of rows) {
    for (let col = examIdx + 1; col < full; col++) {
      const c = cellAt(r.tr, col);
      if (c) c.style.display = hide[col] ? "none" : "";
    }
  }
  // Garder le bouton + sur la dernière colonne date visible
  const plusBtn = head.querySelector(".exam-ajout-colonne");
  if (plusBtn) {
    let lastVis = headCells[full - 1];
    for (let col = full - 1; col > examIdx; col--) {
      if (!hide[col]) { lastVis = headCells[col]; break; }
    }
    if (lastVis && plusBtn.parentElement !== lastVis) lastVis.append(plusBtn);
  }
}

// Marque la case Examen de chaque ligne (et la case émoji fusionnée) pour qu'elles restent collées à gauche.
function markLabelCells(table) {
  const head = enteteDe(table);
  const headCells = [...head.children];
  const examIdx = headCells.findIndex((c) => textOf(c) === "Examen");
  headCells.forEach((c, i) => c.classList.toggle("exam-filtre-fixe", i <= examIdx));
  headCells.forEach((c, i) => c.classList.toggle("exam-filtre-label", i === examIdx));
  const full = headCells.length;
  for (const tr of corpsDe(table)) {
    const cells = [...tr.children];
    const missing = full - cells.reduce((n, c) => n + (Number(c.getAttribute("colspan")) || 1), 0);
    const idx = examIdx - Math.max(0, missing);
    cells.forEach((c, i) => {
      c.classList.toggle("exam-filtre-fixe", i <= idx);
      c.classList.toggle("exam-filtre-label", i === idx);
    });
  }
  // Décalage de la colonne Examen = largeur de la colonne émoji
  const first = headCells[0];
  const left = examIdx > 0 && first ? first.getBoundingClientRect().width : 0;
  table.style.setProperty("--exam-filtre-gauche", left + "px");
  elargirLabels(table);
}

// Mode modification : la colonne Examen ne comptait pas l'émoji affiché en image (PC du travail) et le nom débordait
// sur les dates. On mesure le texte et les images de chaque nom affiché, et on élargit la colonne d'autant (jamais réduite)
function elargirLabels(table) {
  if (!table.closest(".markdown-source-view")) return;
  const cells = [...table.querySelectorAll(".exam-filtre-label")].filter((c) => c.offsetParent);
  const tete = cells.find((c) => c.tagName === "TH") || cells[0];
  if (!tete) return;
  let besoin = 0;
  for (const c of cells) {
    const interieur = c.querySelector(".table-cell-wrapper") || c;
    const st = getComputedStyle(interieur);
    const marges = (parseFloat(st.paddingLeft) || 0) + (parseFloat(st.paddingRight) || 0);
    let gauche = Infinity, droite = 0;
    const tw = document.createTreeWalker(c, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n.nodeType === 1 && n.tagName !== "IMG") continue;
      let r;
      if (n.nodeType === 3) {
        if (!n.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        r = range.getBoundingClientRect();
      } else r = n.getBoundingClientRect();
      if (r.width) {
        gauche = Math.min(gauche, r.left);
        droite = Math.max(droite, r.right);
      }
    }
    // Largeur du nom lui-même + marges intérieures : ne dépend pas de l'alignement (en-tête centré)
    if (droite) besoin = Math.max(besoin, droite - gauche + marges);
  }
  if (besoin > tete.getBoundingClientRect().width + 1) tete.style.minWidth = Math.ceil(besoin) + "px";
}

// ---------- Boutons Copier dans les tableaux ----------
// Tableau des jours (1re colonne « Date ») : un bouton par date, qui copie « Sur le plan cardiaque : … », puis « CAT : … ».
// Tableau des examens : un bouton par date d'en-tête, qui copie la biologie du jour, une ligne par catégorie (🧂 seul sur sa ligne).

const NO_EMOJI = /[\p{Extended_Pictographic}️]/gu;
const mdCells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
const isMdSep = (l) => /^\s*\|[\s|:-]+\|\s*$/.test(l);
const plain = (s, br = " ") =>
  (s || "")
    .replace(INVISIBLES, "")
    .replace(/<br\s*\/?>/gi, br)
    .replace(/~~[\s\S]*?~~/g, "")
    .replace(/==|\*\*|__/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a)
    .split(br === "\n" ? "\n" : /\n/)
    .map((x) => x.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join(br === "\n" ? "\n" : " ")
    .trim();
const label = (s) => plain(s).replace(NO_EMOJI, "").trim();
const dateOf = (s) => label(s).replace(/[*_]/g, "").replace(/\s+/g, " ").trim();
// Texte d'une case sans le jour de la semaine ajouté à l'affichage
const texteCase = (cell) => {
  const j = cell.querySelector(":scope > .jour-semaine");
  return j ? (cell.textContent || "").replace(j.textContent, "") : cell.textContent || "";
};
// Jour de la semaine d'une date « jj/mm » (année déduite : une date à plus de 2 mois dans le futur est de l'année d'avant)
const JOURS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
function jourSemaine(txt, aujourdhui = new Date()) {
  const m = (txt || "").match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return "";
  const j = +m[1], mo = +m[2] - 1;
  let an = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : aujourdhui.getFullYear();
  let d = new Date(an, mo, j);
  if (!m[3] && d - aujourdhui > 60 * 864e5) d = new Date(--an, mo, j);
  return d.getDate() === j && d.getMonth() === mo ? JOURS[d.getDay()] : "";
}
const isCat = (name) => /^(CAT|conduite à tenir)\b/i.test(name.replace(/[()]/g, " ").trim());
const lowerFirst = (s) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
// « Sur le plan … » : tournure par colonne quand le nom seul sonne mal ; sinon le nom, minuscule au premier mot (sigles gardés)
const PLAN = { ionogramme: "ionique", tabac: "du tabac", "général": "général" };

// Unités par défaut (normes du labo à venir). Une unité écrite dans le nom de l'examen, « NT-proBNP (ng/L) », passe avant.
const UNITS = {
  na: "mmol/L", k: "mmol/L", cl: "mmol/L", chlore: "mmol/L", bicarbonates: "mmol/L", hco3: "mmol/L", "rés. alcaline": "mmol/L",
  "créatinine": "µmol/L", dfg: "mL/min/1,73 m²", "urée": "mmol/L", mg: "mmol/L", "magnésium": "mmol/L",
  calcium: "mmol/L", "calcémie": "mmol/L", "calcium corrigé": "mmol/L", phosphore: "mmol/L", "phosphorémie": "mmol/L",
  crp: "mg/L", pct: "µg/L", "procalcitonine": "µg/L", bnp: "ng/L", "nt-probnp": "ng/L", troponine: "ng/L", "troponine us": "ng/L",
  "protéines": "g/L", "protidémie": "g/L", albumine: "g/L", "préalbumine": "g/L",
  asat: "UI/L", alat: "UI/L", ggt: "UI/L", pal: "UI/L", lipase: "UI/L", ldh: "UI/L", cpk: "UI/L",
  bilirubine: "µmol/L", "bilirubine totale": "µmol/L", "bilirubine libre": "µmol/L", "bilirubine conjuguée": "µmol/L",
  ferritine: "µg/L", fer: "µmol/L", transferrine: "g/L", cst: "%", haptoglobine: "g/L",
  b9: "ng/mL", "folates": "ng/mL", b12: "pmol/L", "vitamine d": "µg/L", "25-oh vitamine d": "µg/L",
  "glycémie": "g/L", hba1c: "%", "acide urique": "µmol/L", "uricémie": "µmol/L", lactates: "mmol/L",
  tsh: "mUI/L", t4: "pmol/L", "t4l": "pmol/L", psa: "ng/mL", igg: "g/L", iga: "g/L", igm: "g/L",
  "cll k": "mg/L", "cll l": "mg/L", "d-dimères": "ng/mL", "ddimères": "ng/mL", "cholestérol": "g/L", "cholestérol total": "g/L", "cholestérol non-hdl": "g/L", "triglycérides": "g/L", ldl: "g/L", hdl: "g/L",
  hb: "g/dL", "hémoglobine": "g/dL", vgm: "fL", tcmh: "pg", ccmh: "g/dL", ht: "%", "hématocrite": "%",
  gb: "G/L", leucocytes: "G/L", pnn: "G/L", "neutrophiles": "G/L", lymphocytes: "G/L", monocytes: "G/L",
  "éosinophiles": "G/L", "basophiles": "G/L", pne: "G/L", pnb: "G/L", "réticulocytes": "G/L", plaquettes: "G/L",
  tp: "%", fii: "%", fv: "%", fvii: "%", fx: "%", "fibrinogène": "g/L", inr: "", tca: "",
};
const unitOf = (name) => UNITS[name.toLowerCase().trim()] || "";
// La valeur commence par un nombre sans unité collée derrière : l'unité s'insère juste après le nombre (« 62 (2N) » → « 62 UI/L (2N) »)
function withUnit(v, unit) {
  if (!unit) return v;
  const m = v.match(/^([<>≤≥]?\s*\d+(?:[.,]\d+)?)(.*)$/s);
  if (!m || /^\s*(?:[%µ]|[A-Za-z]{1,4}\b|\/)/.test(m[2])) return v;
  return m[1] + " " + unit + m[2];
}

// En-tête du tableau des jours d'hospitalisation : « Date » puis les plans. « Date | Heure » est un relevé de constantes
const enteteJours = (cases) => cases.length > 0 && dateOf(cases[0]) === "Date" && !/^heures?$/i.test(dateOf(cases[1] || ""));

// rang : quand plusieurs lignes portent la même date (jour et soir), 0 pour la première, 1 pour la suivante…
// Plusieurs tableaux de jours dans la note : le premier qui a cette date
function dayText(ls, date, rang = 0) {
  for (let h = 0; h < ls.length; h++) {
    if (!/^\s*\|/.test(ls[h]) || !enteteJours(mdCells(ls[h]))) continue;
    const texte = texteDuJour(ls, h, date, rang);
    if (texte) return texte;
  }
  return "";
}
function texteDuJour(ls, h, date, rang) {
  const head = mdCells(ls[h]).map(label);
  let vues = 0;
  for (let i = h + 1; i < ls.length && /^\s*\|/.test(ls[i]); i++) {
    if (isMdSep(ls[i])) continue;
    const c = mdCells(ls[i]);
    if (!date || dateOf(c[0]) !== date) continue;
    if (vues++ < rang) continue;
    const parts = [];
    let cat = "";
    // Toutes les colonnes présentes, dans l'ordre, quel que soit leur nombre ; cases vides ou manquantes ignorées ; CAT toujours en dernier
    head.forEach((name, j) => {
      if (!j || !c[j]) return;
      if (isCat(name)) {
        // Un tiret par élément, à la ligne ; un élément seul reste sur la ligne de « CAT : »
        const items = plain(c[j], "\n").split(/\n|\s;\s/).map((x) => upperFirst(x.replace(/^[-•]\s+/, "").replace(/[\s.;,]+$/, "").trim())).filter(Boolean);
        if (items.length) cat = items.length > 1 ? "CAT :\n" + items.map((x) => "- " + x).join("\n") : "CAT : " + items[0] + ".";
      } else {
        const v = plain(c[j], "\n"); // retours à la ligne de la case gardés
        if (!v) return;
        // En-tête déjà rédigé « Sur le plan des vertiges » : on ne rajoute pas « Sur le plan »
        const n = name.replace(/^sur\s*le plan\s+/i, "");
        // Colonne « Autre » / « Autres » : son nom seul, « Sur le plan autre » ne veut rien dire
        if (/^autres?$/i.test(n.trim())) return void parts.push(upperFirst(n.trim()) + " : " + lowerFirst(v));
        parts.push(n ? "Sur le plan " + (PLAN[n.toLowerCase()] || lowerFirst(n)) + " : " + lowerFirst(v) : upperFirst(v));
      }
    });
    if (cat) parts.push(cat);
    return parts.join("\n\n");
  }
  return "";
}

function bioText(ls, colIdx) {
  const h = ls.findIndex((l) => /^\s*\|/.test(l) && mdCells(l).some((c) => plain(c) === "Examen"));
  if (h < 0) return "";
  const head = mdCells(ls[h]);
  const ex = head.findIndex((c) => plain(c) === "Examen");
  const groups = new Map();
  const emojiOf = (s) => ((s || "").match(/(\p{Extended_Pictographic})/u) || [, ""])[1];
  let cat = "";
  for (let i = h + 1; i < ls.length && /^\s*\|/.test(ls[i]); i++) {
    if (isMdSep(ls[i])) continue;
    const c = mdCells(ls[i]);
    const raw = plain(c[ex] || "");
    // Catégorie de la ligne : émoji du bouton de la 1re colonne, « ^ » = même catégorie que la ligne du dessus,
    // à défaut l'émoji écrit devant le nom de l'examen (« CRP » sans émoji reste avec 🧪 si sa ligne a le bouton 🧪)
    const before = c.slice(0, ex).join(" ");
    if (!before.trim().startsWith("^")) cat = emojiOf(plain(before)) || emojiOf(raw) || (raw ? cat : "");
    else if (!cat) cat = emojiOf(raw);
    const v = plain(c[colIdx] || "");
    if (!raw || !v || v === "^" || v === "<") continue;
    const emo = cat || emojiOf(raw);
    let name = raw.replace(NO_EMOJI, "").trim();
    let unit = "";
    const m = name.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    if (m) [name, unit] = [m[1], m[2]];
    if (!groups.has(emo)) groups.set(emo, []);
    groups.get(emo).push(`${name} ${withUnit(v, unit || unitOf(name))}`);
  }
  return [...groups.values()].map((g) => g.join(", ")).join("\n");
}

// Traitements (mêmes règles que l'ancien bloc « À copier ») :
// habituel = tableau « Traitement habituel » tel quel ; actuel = médicaments non barrés des deux tableaux.
function traitement(ls, actuel) {
  const h = ls.findIndex((l) => /^#{1,6}\s/.test(l.trim()) && /Traitement/i.test(l));
  if (h < 0) return "";
  const out = [];
  let inHabituel = false;
  for (let i = h + 1; i < ls.length && !/^#{1,6}\s/.test(ls[i].trim()); i++) {
    const l = ls[i];
    if (!/^\s*\|/.test(l)) { inHabituel = false; continue; }
    if (isMdSep(l)) continue;
    const raw = mdCells(l);
    const c0 = raw.map((x) => plain(x));
    if (c0.length > 1 && c0.slice(1).every((x) => x === "<" || x === "^")) { inHabituel = /habituel/i.test(c0[0]); continue; }
    if (c0[0] === "Nom" || (/^Traitement$/i.test(c0[0]) && /^Posologie$/i.test(c0[1] || ""))) continue;
    if (!actuel && !inHabituel) continue;
    const c = actuel
      ? raw.map((x) => plain(x.replace(/<br\s*\/?>/gi, ", ")).replace(/(,\s*)+(?=,)/g, "").replace(/^,\s*|,\s*$/g, ""))
      : raw.map((x) => plain(x.replace(/~~/g, ""), " "));
    c[0] = (c[0] || "").replace(NO_EMOJI, "").replace(/‍/g, "").trim(); // émoji de classe devant le médicament : pas copié
    if (c[0]) out.push(c[1] ? `${c[0]} : ${c[1]}` : c[0]);
  }
  return out.join("\n");
}

// ---------- Parties du tableau des antécédents ----------
// Bouton + dans la 1re case du tableau : menu des parties absentes, insérée à sa place dans cet ordre
// (oncologiques, cardiaques, neurologiques, digestifs, rhumatologiques, les autres spécialités, Autres, chirurgicaux en dernier).
const PARTIES = [
  ["🦀", "Oncologiques"], ["🫀", "Cardiaques"], ["🧠", "Neurologiques"], ["💩", "Digestifs"], ["🦴", "Rhumatologiques"],
  ["🫁", "Pneumologiques"], ["🫙", "Néphro-uro"], ["🎭", "Psychiatriques"],
  ["🍬", "Endocrinologiques"], ["🍰", "Dermatologiques"], ["🩸", "Hématologiques"], ["☣️", "Infectieux"], ["", "Autres"], ["🔪", "Chirurgicaux"],
];
const partieTitre = ([e, n]) => (e ? e + " " + n : n);
// Rang d'une ligne titre dans PARTIES, d'après son texte (« 🫀 Cardiaques » ou ancien « Antécédents cardiaques ») ; -1 si inconnue
function partieRang(line) {
  const t = label(line).toLowerCase().replace(/antécédents/g, "").replace(/[|<*]/g, " ").trim();
  if (/^médicaux/.test(t)) return PARTIES.findIndex(([, n]) => n === "Autres"); // ancien titre « Antécédents médicaux »
  return PARTIES.findIndex(([, n]) => t === n.toLowerCase() || t.split(/\s+/)[0] === n.toLowerCase());
}
const isTitleLine = (l) => {
  if (!/^\s*\|/.test(l) || isMdSep(l)) return false;
  const c = mdCells(l);
  return c.length > 1 && c.slice(1).every((x) => x === "<");
};
const isPartieTitre = (s) => /^Antécédents\b/i.test(s) || PARTIES.some(([, n]) => s.toLowerCase() === n.toLowerCase());

// Texte de la note avec la partie ajoutée, ou null
function ajouterPartie(text, rang) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const h = ls.findIndex((l) => /^#{1,6}\s/.test(l.trim()) && /Antécédents/i.test(l));
  if (h < 0) return null;
  let a = h + 1;
  while (a < ls.length && !/^\s*\|/.test(ls[a])) {
    if (/^#{1,6}\s/.test(ls[a].trim())) return null;
    a++;
  }
  let b = a;
  while (b < ls.length && /^\s*\|/.test(ls[b])) b++;
  if (b === a) return null;
  const titres = [];
  for (let i = a; i < b; i++) if (isTitleLine(ls[i])) titres.push({ i, r: partieRang(ls[i]) });
  if (titres.some((t) => t.r === rang)) return null;
  const cols = mdCells(ls[a]).length;
  const titre = "| **" + partieTitre(PARTIES[rang]) + "** |" + " < |".repeat(cols - 1);
  const vide = "|" + "  |".repeat(cols);
  const suivant = titres.find((t) => t.r > rang);
  if (!suivant) ls.splice(b, 0, titre, vide);
  else if (suivant.i === a) ls.splice(a, 2, titre, ls[a + 1], vide, ls[a]); // nouvelle 1re partie : elle prend l'en-tête
  else ls.splice(suivant.i, 0, titre, vide);
  return ls.join(nl);
}

// ---------- Copie d'une case du tableau des antécédents ----------
// Case de gauche : l'antécédent seul, sans émoji ni date. Case de droite : la date (écrite sous l'antécédent, après un <br>)
// puis le détail : « Depuis 2017. Dysfonction VG sévère »
const texteCopie = (s) =>
  plain(s.replace(/<br\s*\/?>/gi, ", ").replace(/~~|\*/g, "")).replace(NO_EMOJI, "").replace(/\u200d/g, "").replace(/\s+/g, " ").replace(/^[,\s]+|[,\s]+$/g, "");
function antecedentCase(ligne, droite) {
  const c = mdCells(ligne);
  const [nom, ...suite] = (c[0] || "").split(/<br\s*\/?>/i).map(texteCopie);
  if (!droite) return nom || "";
  const date = suite.filter(Boolean).map((d) => d.replace(/^\((.*)\)$/, "$1").trim()).join(", ");
  const detail = c.slice(1).map(texteCopie).filter(Boolean).join(", ");
  if (!date) return detail;
  const debut = date[0].toUpperCase() + date.slice(1);
  return detail ? debut + (/[.?!]$/.test(debut) ? " " : ". ") + detail : debut;
}
// Ligne de la note qui a le même texte que la ligne affichée (gauche, droite) ; à égalité, la plus proche de son rang
function ligneAntecedent(ls, rang, gauche, droite, comparable) {
  const h = ls.findIndex((l) => /^#{1,6}\s/.test(l.trim()) && /Antécédents/i.test(l));
  if (h < 0) return "";
  let best = null;
  let n = -2; // en-tête et séparateur ne comptent pas : la 1re ligne du corps a le rang 0
  for (let i = h + 1; i < ls.length && !/^#{1,6}\s/.test(ls[i].trim()); i++) {
    if (!/^\s*\|/.test(ls[i])) continue;
    const k = n++;
    if (isMdSep(ls[i]) || isTitleLine(ls[i])) continue;
    const c = mdCells(ls[i]);
    if (comparable(c[0]) !== gauche || comparable(c[1]) !== droite) continue;
    if (!best || Math.abs(k - rang) < Math.abs(best.k - rang)) best = { k, l: ls[i] };
  }
  return best ? best.l : "";
}
// Texte affiché d'une case, sans les boutons ajoutés par le module
function texteSansBoutons(cell) {
  if (!cell) return "";
  const c = cell.cloneNode(true);
  c.querySelectorAll("button, .pastille, .pastille-fantome, .table-row-drag-handle, .table-col-drag-handle").forEach((x) => x.remove());
  return c.textContent || "";
}

// Nouvelle colonne de date à droite du tableau des examens (en-tête « jj/mm » du jour), ou null
function ajouterColonne(text, date) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const h = ls.findIndex((l) => /^\s*\|/.test(l) && mdCells(l).some((c) => plain(c) === "Examen"));
  if (h < 0) return null;
  if (mdCells(ls[h]).some((c) => plain(c) === date)) return "!La colonne du " + date + " existe déjà";
  for (let i = h; i < ls.length && /^\s*\|/.test(ls[i]); i++) {
    const cell = i === h ? " " + date + " " : isMdSep(ls[i]) ? " --- " : "  ";
    ls[i] = /\|\s*$/.test(ls[i]) ? ls[i].replace(/\s*$/, "") + cell + "|" : ls[i] + " |" + cell + "|";
  }
  return ls.join(nl);
}

function copyButton(cell, build, app, path, fin = false) {
  if (cell.querySelector(":scope > .tableau-copier")) return;
  const btn = createEl("button", { cls: "tableau-copier clickable-icon", attr: { "aria-label": "Copier", type: "button" } });
  setIcon(btn, "copy");
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Texte de la note affichée autour du bouton (même pas encore enregistré) ; sinon le fichier.
    // Pas « le premier onglet de la note trouvé » : un autre onglet ou une autre fenêtre pouvait donner une version ancienne.
    // getViewData et pas l'éditeur : en mode lecture, l'éditeur caché garde l'ancien texte après une modification
    // venue d'ailleurs (autre PC par Sync, pastille), et la copie donnait une version périmée
    let src = null;
    app.workspace.iterateAllLeaves((leaf) => {
      const v = leaf.view;
      if (src === null && v && v.file && v.file.path === path && v.getViewData && v.containerEl.contains(btn)) src = v.getViewData();
    });
    if (src === null) {
      const file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      src = await app.vault.read(file);
    }
    // Pastilles d'importance (« - [!] », « 🔴 ») retirées : elles ne vont pas dans le texte copié
    const text = build(src.split(/\r?\n/).map((l) => l.replace(/^(\s*(?:>\s*)*[-*+]\s+)\[!\]\s+/, "$1").replace(/\s*🔴/g, "").replace(/<span class="pastille"><\/span>\s*/g, "")));
    if (!text) return void new Notice("Rien à copier");
    // Presse-papiers refusé (fenêtre sans le focus) : l'ancien contenu restait, sans message
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      const ta = document.body.createEl("textarea");
      ta.value = text;
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (!ok) return void new Notice("Copie impossible, réessayer");
    }
    setIcon(btn, "check");
    setTimeout(() => setIcon(btn, "copy"), 1500);
  });
  if (fin) cell.append(btn);
  else cell.prepend(btn);
}

// Boutons d'affichage dans l'en-tête d'un tableau : état commun à toutes les notes, gardé sur ce PC, porté par une
// classe du document (le tableau redessiné retrouve donc aussitôt le bon affichage)
const BASCULES = {
  copies: { cls: "atcd-copies-visibles", icones: ["copy", "copy-x"], noms: ["Afficher les boutons Copier", "Masquer les boutons Copier"] },
  arretes: { cls: "traitements-arretes-masques", icones: ["eye", "eye-off"], noms: ["Masquer les traitements arrêtés", "Afficher les traitements arrêtés"] },
};

// Lignes des traitements arrêtés (barrés) d'un tableau Traitement, masquées ou non par le bouton du titre
// Hauteur du texte et des boutons d'une case (en mode modification, le texte est dans .table-cell-wrapper)
function hauteurContenu(td) {
  const range = td.ownerDocument.createRange();
  let haut = Infinity, bas = -Infinity;
  for (const n of td.childNodes) {
    // Éléments posés par-dessus la case (poignées, pastille fantôme) : hors du texte
    if (n.nodeType === 1 && td.ownerDocument.defaultView.getComputedStyle(n).position === "absolute") continue;
    if (n.nodeType === 1 && n.matches(".table-cell-wrapper")) range.selectNodeContents(n);
    else range.selectNode(n);
    const r = range.getBoundingClientRect();
    if (!r.height) continue;
    haut = Math.min(haut, r.top);
    bas = Math.max(bas, r.bottom);
  }
  return bas > haut ? bas - haut : 0;
}

// Tableau des jours : quand le haut d'une case Date très haute passe sous l'en-tête (défilement du tableau ou de la
// note), la date descend avec la lecture, sans jamais dépasser le bas de sa case. Fait par une marge intérieure en
// haut de la case : rien n'est déplacé dans le tableau, et la hauteur de la ligne ne change pas.
function suivreDates(table, hautNote) {
  const th = table.querySelector("thead th") || table.querySelector("tr > th");
  if (!th) return;
  const limite = Math.max(th.getBoundingClientRect().bottom, hautNote + th.offsetHeight);
  for (const tr of corpsDe(table)) {
    const td = tr.children[0];
    if (!td || td.tagName !== "TD") continue;
    const avant = Number(td.dataset.dateDecale) || 0;
    const r = td.getBoundingClientRect();
    let dec = 0;
    if (r.top < limite && r.bottom > limite) {
      const marge = parseFloat(td.ownerDocument.defaultView.getComputedStyle(td).paddingTop) - avant;
      const libre = r.height - hauteurContenu(td) - 2 * marge - 2;
      dec = Math.round(Math.max(0, Math.min(limite - r.top, libre)));
      if (dec === avant) continue;
      td.style.paddingTop = dec ? marge + dec + "px" : "";
    } else {
      if (!avant) continue;
      td.style.paddingTop = "";
    }
    td.dataset.dateDecale = dec;
  }
}

function marquerArretes(table) {
  const head = enteteDe(table);
  const titre = head && head.children[0] ? label(head.children[0].textContent) : "";
  if (!/^Traitement( habituel| actuel)?$/i.test(titre)) return;
  for (const tr of corpsDe(table)) tr.classList.toggle("traitement-arrete", caseBarree(tr.children[0]));
}

// Première case entièrement barrée : tout son texte (émoji compris) est dans un passage barré
function caseBarree(cell) {
  if (!cell) return false;
  let barre = false;
  const tw = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.data.replace(INVISIBLES, "").trim() || n.parentElement.closest("button")) continue;
    if (!n.parentElement.closest("del, s, strike, .cm-strikethrough")) return false;
    barre = true;
  }
  return barre;
}

module.exports = class ExamFiltresPlugin extends Plugin {
  // Bouton d'affichage (voir BASCULES), posé à droite d'un titre par titres.js
  addBascule(cell, quoi) {
    const b = BASCULES[quoi];
    const cle = "outils-hospit-" + quoi;
    const actif = () => this.app.loadLocalStorage(cle) === "1";
    const montrer = (btn) => {
      btn.ownerDocument.body.classList.toggle(b.cls, actif());
      setIcon(btn, b.icones[actif() ? 1 : 0]);
      btn.setAttribute("aria-label", b.noms[actif() ? 1 : 0]);
    };
    if (cell.querySelector(":scope > .tableau-bascule")) return;
    const btn = createEl("button", { cls: "tableau-bascule clickable-icon", attr: { type: "button", "data-bascule": quoi } });
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.app.saveLocalStorage(cle, actif() ? null : "1");
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.view && leaf.view.containerEl) leaf.view.containerEl.querySelectorAll(`.tableau-bascule[data-bascule="${quoi}"]`).forEach(montrer);
      });
    });
    cell.append(btn);
    montrer(btn);
  }

  onload() {
    this.decharge = false; // passe à true au déchargement : les observateurs de tableaux s'arrêtent
    this.choix = new Map(); // chemin de la note -> catégorie choisie ("" = tout)
    // Examen ajouté par le bouton + (examens.js) : le filtre passe sur sa catégorie, sinon il restait sur une autre
    // et l'examen ajouté (ou la catégorie créée, ☣️ pour des hémocultures) n'apparaissait pas
    this.appliquers = new Map(); // tableau des examens -> { path, apply }
    this.registerDomEvent(window, "outils-hospit-examen-ajoute", (e) => {
      const { path, emoji } = e.detail || {};
      const cat = (emoji || "").replace(/️/g, "").trim();
      if (!path || !cat) return;
      this.choix.set(path, cat);
      const reappliquer = () => {
        for (const [table, a] of this.appliquers) {
          if (!table.isConnected) this.appliquers.delete(table);
          else if (a.path === path) a.apply();
        }
      };
      reappliquer();
      for (const delai of [100, 400]) setTimeout(reappliquer, delai); // tableau redessiné après l'écriture
    });
    // Tableau des jours : position de défilement par note, gardée pendant que la note est ouverte
    // (le tableau redessiné au clic dans une case ne repart pas en bas) ; oubliée à la réouverture : retour en bas
    this.posJours = new Map();
    // Positions oubliées à l'ouverture d'une autre note : en y revenant, le tableau des jours repart en bas
    this.noteOuverte = null;
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      if (!file || file.path === this.noteOuverte) return;
      this.noteOuverte = file.path;
      for (const k of [...this.posJours.keys()]) if (k.endsWith("|" + file.path)) this.posJours.delete(k);
    }));

    // Passage lecture <-> modification : le tableau devient visible sans que le DOM change
    this.mesures = new WeakMap();
    this.visibilite = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting && this.mesures.has(e.target)) this.mesures.get(e.target)();
    });
    this.register(() => this.visibilite.disconnect());

    this.registerMarkdownPostProcessor((el, ctx) => {
      setTimeout(() => this.scan(el, ctx.sourcePath), 0);
    });

    // Aperçu direct : les tableaux sont rendus par l'éditeur, on les surveille
    let pending = false;
    // Traité avant l'affichage (microtâche) : le tableau redessiné (case sélectionnée, changement de mode)
    // n'apparaît jamais une image avec toutes ses lignes, ce qui faisait sauter la note
    const observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        this.scanWorkspace();
      });
    });
    observer.observe(this.app.workspace.containerEl, { childList: true, subtree: true });
    this.register(() => observer.disconnect());
    this.app.workspace.onLayoutReady(() => this.scanWorkspace());

    // En-tête figé aussi quand c'est la note qui défile : l'en-tête n'est collant que dans le cadre du tableau,
    // il sortait de l'écran avec le haut du tableau. On le décale de la hauteur du tableau passée au-dessus de l'écran.
    let calcul = false;
    const suivreNote = () => {
      if (calcul) return;
      calcul = true;
      requestAnimationFrame(() => {
        calcul = false;
        for (const table of this.app.workspace.containerEl.querySelectorAll("table.tableau-jours, table.exam-filtrable, table.tableau-long")) {
          const cadre = table.closest(".cm-scroller, .markdown-preview-view");
          if (!cadre || !table.offsetParent) continue;
          const t = table.getBoundingClientRect();
          const haut = cadre.getBoundingClientRect().top;
          const entete = table.querySelector("thead") || table.querySelector("tr");
          const max = Math.max(0, table.clientHeight - (entete ? entete.offsetHeight : 0));
          const dec = Math.round(Math.min(Math.max(0, haut - t.top), max)) + "px";
          if (table.style.getPropertyValue("--entete-decalage") !== dec) table.style.setProperty("--entete-decalage", dec);
          if (table.classList.contains("tableau-jours")) suivreDates(table, haut);
          // Mode modification : la colonne Examen (et la case émoji) ne peut pas y être collante (le cadre qui défile
          // de gauche à droite est autour du tableau) ; elle est décalée du défilement horizontal, voir filtres.css
          // Décalage = ce qu'il faut pour amener la colonne au bord gauche visible du cadre qui défile (marge intérieure
          // comprise : le cadre d'Obsidian a 16 px de marge où les dates restaient visibles à gauche des émojis)
          if (table.classList.contains("exam-filtrable") && table.closest(".markdown-source-view")) {
            let cadreX = null;
            for (let el = table; el && !el.matches(".cm-scroller, .workspace-leaf"); el = el.parentElement) {
              if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") { cadreX = el; break; }
            }
            const fixe = table.querySelector(".exam-filtre-fixe");
            let x = 0;
            if (cadreX && fixe) {
              const avant = parseFloat(table.style.getPropertyValue("--exam-defile-x")) || 0;
              const origine = fixe.getBoundingClientRect().left - avant; // position de la colonne sans décalage
              x = Math.max(0, cadreX.getBoundingClientRect().left + cadreX.clientLeft - origine);
            }
            const v = Math.round(x) + "px";
            if (table.style.getPropertyValue("--exam-defile-x") !== v) table.style.setProperty("--exam-defile-x", v);
          }
        }
        // Boutons de catégorie au-dessus du tableau des examens : en mode modification c'est un cadre autour du tableau
        // (et des boutons) qui défile de gauche à droite, les boutons partaient avec les colonnes. On les décale
        // du défilement horizontal de ces cadres, jusqu'à la note elle-même (non comprise)
        for (const bar of this.app.workspace.containerEl.querySelectorAll(".exam-filtre-barre")) {
          let x = 0;
          for (let el = bar.parentElement; el && !el.matches(".cm-scroller, .markdown-preview-view, .workspace-leaf"); el = el.parentElement) x += el.scrollLeft;
          const v = x ? "translateX(" + Math.round(x) + "px)" : "";
          if (bar.style.transform !== v) bar.style.transform = v;
        }
      });
    };
    this.registerDomEvent(document, "scroll", suivreNote, { capture: true, passive: true });
    this.registerDomEvent(window, "resize", suivreNote);

    const rescan = () => requestAnimationFrame(() => this.scanWorkspace());
    this.registerEvent(this.app.workspace.on("layout-change", rescan));
    this.registerEvent(this.app.workspace.on("active-leaf-change", rescan));
  }

  onunload() {
    this.decharge = true;
    document.querySelectorAll(".exam-filtre-barre, .tableau-copier, .tableau-bascule").forEach((b) => b.remove());
    for (const b of Object.values(BASCULES)) document.body.classList.remove(b.cls);
    document.querySelectorAll(".traitement-arrete").forEach((r) => r.classList.remove("traitement-arrete"));
    document.querySelectorAll("td[data-date-decale]").forEach((td) => { td.style.paddingTop = ""; delete td.dataset.dateDecale; });
    document.querySelectorAll("table.tableau-jours").forEach((t) => t.classList.remove("tableau-jours"));
    document.querySelectorAll("table.exam-filtrable").forEach((t) => {
      t.classList.remove("exam-filtrable");
      delete t.dataset[DONE];
      delete t.dataset[MESURE];
      t.querySelectorAll("tr").forEach((tr) => (tr.style.display = ""));
      t.querySelectorAll("th, td").forEach((c) => (c.style.display = ""));
      t.style.height = "";
    });
  }

  scanWorkspace() {
    this.app.workspace.iterateAllLeaves((leaf) => {
      const path = leaf.view && leaf.view.file ? leaf.view.file.path : "";
      if (leaf.view && leaf.view.containerEl) this.scan(leaf.view.containerEl, path);
    });
  }

  scan(root, path) {
    for (const [quoi, b] of Object.entries(BASCULES)) root.ownerDocument.body.classList.toggle(b.cls, this.app.loadLocalStorage("outils-hospit-" + quoi) === "1");
    for (const table of root.querySelectorAll("table")) {
      if (path) this.addCopyButtons(table, path);
      this.marquerTableauLong(table);
      if (table.dataset[DONE]) {
        if (!table.previousElementSibling || !table.previousElementSibling.classList.contains("exam-filtre-barre")) {
          delete table.dataset[DONE]; // barre effacée par un nouveau rendu : on la remet
        } else {
          if (!table.dataset[MESURE] && this.mesures.has(table)) this.mesures.get(table)();
          continue;
        }
      }
      if (!isExamTable(table)) continue;
      this.enhance(table, path || "");
    }
  }

  // Autre tableau plus haut que les trois quarts de la note (note des normes, par exemple) : en-tête figé
  // pendant le défilement de la note, comme le tableau des jours (voir --entete-decalage)
  marquerTableauLong(table) {
    if (table.classList.contains("tableau-jours") || table.classList.contains("exam-filtrable")) return;
    const cadre = table.closest(".cm-scroller, .markdown-preview-view");
    if (!cadre || !table.offsetParent || !table.querySelector("thead")) return;
    const long = table.offsetHeight > cadre.clientHeight * 0.75;
    if (long !== table.classList.contains("tableau-long")) table.classList.toggle("tableau-long", long);
  }

  addCopyButtons(table, path) {
    const head = enteteDe(table);
    if (!head) return;
    const headCells = [...head.children];
    const jours = enteteJours(headCells.map((c) => c.textContent));
    if (!jours) table.classList.remove("tableau-jours");
    if (jours) {
      table.classList.add("tableau-jours");
      table.classList.remove("tableau-long"); // marqué « long » quand ses cases étaient encore vides (Sheets Extended 1.x)
      this.positionJours(table, path);
      // Un bouton par ligne, même encore vide : la date est relue au clic (lignes et colonnes ajoutées au fur et à mesure)
      for (const tr of corpsDe(table)) {
        const cell = tr.children[0];
        if (!cell) continue;
        // Date et rang relus au clic ; deux lignes du même jour : chacune copie la sienne (pas toujours la première)
        copyButton(cell, (ls) => {
          const date = dateOf(texteCase(cell));
          const lignes = tr.parentElement ? [...tr.parentElement.children] : [tr];
          const rang = lignes.slice(0, lignes.indexOf(tr)).filter((r) => r.children[0] && dateOf(texteCase(r.children[0])) === date).length;
          return dayText(ls, date, rang);
        }, this.app, path);
        // Jour de la semaine sous la date (affichage seulement, rien n'est écrit dans la note)
        const jour = jourSemaine(dateOf(texteCase(cell)));
        const ancien = cell.querySelector(":scope > .jour-semaine");
        if (ancien && ancien.textContent !== jour) ancien.remove();
        if (jour && !cell.querySelector(":scope > .jour-semaine")) cell.createDiv({ cls: "jour-semaine", text: jour });
      }
      return;
    }
    const titre = headCells.length ? label(headCells[0].textContent) : "";
    if (isPartieTitre(titre)) {
      // Tableau sans parties (« Antécédents » seul en titre) : rien à ajouter, l'émoji de chaque ligne suffit
      if (!/^Antécédents$/i.test(titre)) this.addPartieButton(headCells[0], path);
      this.addAntecedentButtons(table, path);
      return;
    }
    if (/^Traitement( habituel| actuel)?$/i.test(titre)) {
      const actuel = !/habituel/i.test(titre); // « Traitement » seul (tableau unique) : médicaments en cours, non barrés
      // Tableau unique : ses boutons sont à droite du titre (titres.js) ; anciens tableaux habituel / actuel : un Copier chacun
      if (!/^Traitement$/i.test(titre)) copyButton(headCells[0], (ls) => traitement(ls, actuel), this.app, path);
      marquerArretes(table);
      return;
    }
    const ex = headCells.findIndex((c) => textOf(c) === "Examen");
    if (ex < 0) return;
    this.addColonneButton(headCells[headCells.length - 1], path);
    headCells.forEach((cell, i) => {
      // Rang de la colonne relu au clic : une date insérée plus tard ne décale pas les boutons
      if (i > ex && textOf(cell)) copyButton(cell, (ls) => bioText(ls, [...cell.parentElement.children].indexOf(cell)), this.app, path);
    });
  }

  // + dans la dernière case de l'en-tête des examens : colonne du jour ajoutée à droite (mode modification seulement, voir filtres.css)
  // Tableau des jours affiché en bas (derniers jours) à l'ouverture de la note ; ensuite il garde la position choisie,
  // même redessiné (clic dans une case, passage lecture/modification), jusqu'à la réouverture de la note
  positionJours(table, path) {
    this.garderPosition(table, "jours|" + path, true);
  }

  // Défilement interne d'un tableau (jours, examens) gardé par note :
  // - nouveau tableau (autre mode, tableau recréé) : remis à la position gardée, sinon en bas (bas = true) ou en haut ;
  // - même tableau redessiné (case modifiée en mode modification) : sa hauteur retombe un instant et le défilement
  //   repartait à 0, enregistré comme nouvelle position ; on remet la position d'avant le redessin.
  garderPosition(table, key, bas) {
    if (table.dataset.posGardee) return;
    table.dataset.posGardee = "1";
    let redessin = false;
    // Clic dans une case (mode modification) : la colonne éditée s'élargit, les lignes au-dessus raccourcissent et tout
    // remontait ; l'éditeur peut aussi faire défiler vers le haut de la case. On garde la ligne cliquée au même endroit
    // de l'écran : sa position est notée au clic, puis rétablie dans les instants qui suivent.
    // (Obsidian peut remplacer le tableau au clic : le recalage vise le tableau de cette note affiché à ce moment.)
    table.dataset.cle = key;
    if (!this.ancres) this.ancres = new Map();
    const ancreActive = () => {
      const a = this.ancres.get(key);
      return a && performance.now() < a.fin ? a : null;
    };
    table.addEventListener("pointerdown", (e) => {
      const tr = e.target instanceof Element && e.target.closest("tr");
      // Barre de défilement (cible = le tableau lui-même) ou en-tête : rien à faire
      if (!tr || !table.contains(tr) || tr.closest("thead")) return;
      this.ancres.set(key, { idx: tr.rowIndex, top: tr.getBoundingClientRect().top - table.getBoundingClientRect().top, fin: performance.now() + 3000 });
      const recaler = () => {
        const a = ancreActive();
        if (!a) return;
        for (const t of this.app.workspace.containerEl.querySelectorAll("table")) {
          if (t.dataset.cle !== key || !t.isConnected || !t.offsetParent) continue;
          const r = t.rows[a.idx];
          if (!r) continue;
          // Position par rapport au tableau : un défilement de la note ne compte pas
          const d = r.getBoundingClientRect().top - t.getBoundingClientRect().top - a.top;
          if (Math.abs(d) <= 2) continue;
          // Tableau déjà en bas de son défilement : il ne pourrait pas descendre plus ; une marge temporaire en bas
          // (retirée à la molette) donne la place nécessaire
          const manque = t.scrollTop + d - (t.scrollHeight - t.clientHeight);
          if (manque > 0) t.style.paddingBottom = (parseFloat(t.style.paddingBottom) || 0) + Math.ceil(manque) + "px";
          t.scrollTop += d;
        }
      };
      requestAnimationFrame(() => {
        recaler();
        requestAnimationFrame(recaler);
      });
      // Le réarrangement des colonnes dure jusqu'à 2 s après le clic : on suit chaque changement de taille des lignes
      if (this.suiviLignes) this.suiviLignes.disconnect();
      this.suiviLignes = new ResizeObserver(() => recaler());
      for (const r of table.rows) this.suiviLignes.observe(r);
      const suivi = this.suiviLignes;
      setTimeout(() => suivi.disconnect(), 3000);
    }, { capture: true });
    table.addEventListener("wheel", () => {
      this.ancres.delete(key);
      if (table.style.paddingBottom) table.style.paddingBottom = "";
    }, { passive: true, capture: true });
    // Position gardée = distance au bas du tableau (tableau des jours, calé en bas) ou au haut (examens) :
    // en lecture et en modification les lignes n'ont pas la même hauteur, la distance au bas reste juste
    const lire = () => (bas ? table.scrollHeight - table.clientHeight - table.scrollTop : table.scrollTop);
    const appliquer = (v) => (table.scrollTop = bas ? table.scrollHeight - table.clientHeight - v : v);
    const visible = () => table.isConnected && !!table.offsetParent && table.clientHeight > 0;
    table.addEventListener("scroll", () => {
      // Tableau qu'on cache (passage lecture <-> modification) : il retombe à 0 sans que l'utilisateur ait défilé ;
      // ce 0 ne doit pas devenir la position du tableau de l'autre mode
      if (!visible()) return;
      if (!redessin) this.posJours.set(key, lire());
    }, { passive: true });
    const placer = () => {
      if (!visible()) return false;
      const pos = this.posJours.get(key);
      appliquer(pos === undefined ? 0 : pos);
      this.posJours.set(key, lire());
      return true;
    };
    const mo = new MutationObserver(() => {
      if (!table.isConnected) return void mo.disconnect();
      const pos = this.posJours.get(key);
      if (pos === undefined || !visible()) return;
      redessin = true;
      // Ligne cliquée à garder en place (ancre) : c'est elle qui décide de la position, pas le défilement d'avant
      if (!ancreActive() && Math.abs(lire() - pos) > 1) appliquer(pos);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          redessin = false;
          if (visible()) this.posJours.set(key, lire());
        });
      });
    });
    mo.observe(table, { childList: true, subtree: true, characterData: true });
    this.register(() => mo.disconnect());
    placer();
    // Tableau caché (autre mode, onglet en arrière-plan) : replacé à chaque réapparition, sur la position commune
    // aux deux modes (passage lecture -> modification : même endroit du tableau)
    if (!this.visiPos) {
      this.placeurs = new WeakMap();
      this.visiPos = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting && this.placeurs.has(e.target)) this.placeurs.get(e.target)();
      });
      this.register(() => this.visiPos.disconnect());
    }
    this.placeurs.set(table, placer);
    this.visiPos.observe(table);
  }

  addColonneButton(cell, path) {
    if (cell.querySelector(":scope > .exam-ajout-colonne")) return;
    const btn = createEl("button", { cls: "exam-ajout-colonne", text: "+", attr: { type: "button", "aria-label": "Ajouter une colonne (date du jour)" } });
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const d = new Date();
      const date = String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0");
      const view = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
        .find((v) => v instanceof MarkdownView && v.file && v.file.path === path && v.containerEl.contains(btn));
      await this.ecrire(view, path, (t) => ajouterColonne(t, date));
    });
    cell.append(btn);
  }

  // Écrit fn(texte) dans la note : par l'éditeur en mode modification (Ctrl+Z, sans saut d'écran), sinon par le fichier.
  // fn renvoie le nouveau texte, null (rien à faire) ou « !message »
  async ecrire(view, path, fn) {
    const dire = (r) => new Notice(r === null ? "Tableau introuvable" : r.slice(1));
    if (view && view.getMode() === "source" && view.editor) {
      const old = view.editor.getValue();
      const neu = fn(old);
      if (neu === null || neu.startsWith("!")) return void dire(neu);
      const cm = view.editor.cm;
      if (cm && cm.dispatch) {
        let a = 0;
        while (a < old.length && old[a] === neu[a]) a++;
        let b = 0;
        while (b < old.length - a && b < neu.length - a && old[old.length - 1 - b] === neu[neu.length - 1 - b]) b++;
        const top = cm.scrollDOM.scrollTop;
        cm.dispatch({ changes: { from: a, to: old.length - b, insert: neu.slice(a, neu.length - b) }, scrollIntoView: false });
        requestAnimationFrame(() => (cm.scrollDOM.scrollTop = top));
      } else view.editor.setValue(neu);
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    let r0 = "";
    await this.app.vault.process(file, (t) => {
      const r = fn(t);
      r0 = r;
      return r === null || r.startsWith("!") ? t : r;
    });
    if (r0 === null || r0.startsWith("!")) dire(r0);
  }

  // Antécédents : un bouton Copier par case remplie (à droite aussi quand seule la date, écrite à gauche, est à copier)
  addAntecedentButtons(table, path) {
    const { comparable } = MODULES.pastilles._test;
    const corps = corpsDe(table);
    for (const tr of corps) {
      const [g, d] = tr.children;
      if (!g || !d) continue;
      const titre = g.colSpan > 1 || textOf(d) === "<" || isPartieTitre(label(textOf(g)));
      const nom = !titre && !!textOf(g);
      const voulus = [[g, nom, false], [d, !titre && (!!textOf(d) || (nom && !!g.querySelector("br"))), true]];
      for (const [cell, voulu, droite] of voulus) {
        if (!voulu) {
          const b = cell.querySelector(":scope > .tableau-copier");
          if (b && !b.classList.contains("tableau-partie")) b.remove();
          continue;
        }
        // Ligne retrouvée au clic par son texte : des lignes ajoutées au-dessus ne décalent pas la copie
        copyButton(cell, (ls) => {
          const rang = corpsDe(table).indexOf(tr);
          const l = ligneAntecedent(ls, rang, comparable(texteSansBoutons(tr.children[0])), comparable(texteSansBoutons(tr.children[1])), comparable);
          return l && antecedentCase(l, droite);
        }, this.app, path);
        cell.querySelector(":scope > .tableau-copier").classList.add("atcd-copier");
      }
    }
  }

  addPartieButton(cell, path) {
    if (cell.querySelector(":scope > .tableau-partie")) return;
    const btn = createEl("button", { cls: "tableau-copier tableau-partie clickable-icon", attr: { "aria-label": "Ajouter une partie", type: "button" } });
    setIcon(btn, "plus");
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const view = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
        .find((v) => v instanceof MarkdownView && v.file && v.file.path === path && v.containerEl.contains(btn));
      const file = this.app.vault.getAbstractFileByPath(path);
      const src = view && view.getViewData ? view.getViewData() : file instanceof TFile ? await this.app.vault.read(file) : "";
      const presents = new Set(src.split(/\r?\n/).filter(isTitleLine).map(partieRang));
      const menu = new Menu();
      PARTIES.forEach((p, rang) => {
        if (presents.has(rang)) return;
        menu.addItem((it) => it.setTitle(partieTitre(p)).onClick(() => this.insererPartie(view, path, rang)));
      });
      menu.showAtMouseEvent(e);
    });
    cell.prepend(btn);
  }

  // Mode modification : par l'éditeur (annulable avec Ctrl+Z, sans saut d'écran) ; mode lecture : par le fichier
  async insererPartie(view, path, rang) {
    if (view && view.getMode() === "source" && view.editor) {
      const old = view.editor.getValue();
      const neu = ajouterPartie(old, rang);
      if (neu === null) return void new Notice("Partie déjà présente ou tableau introuvable");
      const cm = view.editor.cm;
      if (cm && cm.dispatch) {
        // Seules les lignes modifiées sont remplacées, en lignes entières : coupé au caractère près, le passage tombait
        // au milieu d'un émoji quand le titre ajouté et le suivant commencent par la même moitié (🧠 avant 🦴), et rien ne s'affichait
        let a = 0;
        while (a < old.length && old[a] === neu[a]) a++;
        a = old.lastIndexOf("\n", a - 1) + 1;
        let b = 0;
        while (b < old.length - a && old[old.length - 1 - b] === neu[neu.length - 1 - b]) b++;
        while (b > 0 && old[old.length - b] !== "\n") b--; // fin de passage sur une fin de ligne
        const top = cm.scrollDOM.scrollTop;
        cm.dispatch({ changes: { from: a, to: old.length - b, insert: neu.slice(a, neu.length - b) }, scrollIntoView: false });
        requestAnimationFrame(() => (cm.scrollDOM.scrollTop = top));
      } else view.editor.setValue(neu);
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    let ok = false;
    await this.app.vault.process(file, (t) => {
      const r = ajouterPartie(t, rang);
      ok = r !== null;
      return ok ? r : t;
    });
    if (!ok) new Notice("Partie déjà présente ou tableau introuvable");
  }

  enhance(table, path) {
    table.dataset[DONE] = "1";
    this.garderPosition(table, "examens|" + path, false);
    table.classList.add("exam-filtrable");
    table.classList.remove("tableau-long"); // marqué « long » quand ses cases étaient encore vides (Sheets Extended 1.x)

    const bar = createDiv({ cls: "exam-filtre-barre" });
    table.parentElement.insertBefore(bar, table);

    let signature = null; // catégories des lignes au dernier affichage des boutons
    const apply = () => {
      const rows = categorize(table);
      signature = rows.map((r) => r.cat).join("|");
      const cats = [...new Set(rows.map((r) => r.cat).filter(Boolean))];
      let chosen = this.choix.get(path) || "";
      if (!cats.includes(chosen)) chosen = cats[0] || "";
      bar.empty();
      for (const c of cats) {
        const b = bar.createEl("button", { cls: "exam-filtre-bouton", text: c, attr: { title: "N'afficher que " + c } });
        if (c === chosen) b.addClass("is-active");
        b.addEventListener("mousedown", (e) => e.preventDefault()); // ne pas déplacer le curseur de l'éditeur
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.choix.set(path, c);
          apply();
        });
      }
      // + (mode modification, voir filtres.css) : ajoute un examen dans la catégorie affichée, ou dans la sienne (examens.js)
      const plus = bar.createEl("button", { cls: "exam-filtre-bouton exam-filtre-plus", text: "+", attr: { type: "button", "aria-label": "Ajouter un examen" } });
      plus.addEventListener("mousedown", (e) => e.preventDefault());
      plus.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("outils-hospit-ajouter-examen", { detail: { el: bar, emoji: chosen } }));
      });
      // Première ligne vide (bouton émoji sans émoji) toujours affichée : c'est par elle qu'on crée une nouvelle catégorie
      // (☣️ pour des hémocultures) ; cachée avec les autres, aucune catégorie ne pouvait plus être ajoutée
      const vide = rows.find(({ tr, cat }) => {
        const b = !cat && tr.querySelector("button.exam-emoji-inline-picker");
        return b && !texteDe(b).trim();
      });
      for (const r of rows) r.tr.style.display = !chosen || r.cat === chosen || r === vide ? "" : "none";
      masquerColonnesVides(table, rows, vide);
      markLabelCells(table);
    };
    // Un tableau caché (l'autre mode de la note, onglet en arrière-plan) mesure 0 : on attend qu'il soit affiché
    const measure = () => {
      if (!table.isConnected || !table.offsetParent || !table.getClientRects().length) return;
      apply();
      table.dataset[MESURE] = "1";
      if (this.visibilite) this.visibilite.unobserve(table);
    };
    this.mesures.set(table, measure);
    this.appliquers.set(table, { path, apply });
    // Émojis en image : leur largeur n'est connue qu'une fois chargés, la colonne Examen est remesurée à ce moment
    table.addEventListener("load", () => elargirLabels(table), true);
    setTimeout(() => table.isConnected && elargirLabels(table), 800);
    apply();
    measure();
    if (!table.dataset[MESURE] && this.visibilite) this.visibilite.observe(table);
    this.suivreContenu(table, () => {
      const rows = categorize(table);
      if (rows.map((r) => r.cat).join("|") === signature) {
        const vide = rows.find(({ tr, cat }) => {
          const b = !cat && tr.querySelector("button.exam-emoji-inline-picker");
          return b && !texteDe(b).trim();
        });
        masquerColonnesVides(table, rows, vide);
        return;
      }
      apply();
      // Tableau caché : mesures refaites à sa prochaine apparition
      if (!table.offsetParent || !table.getClientRects().length) {
        delete table.dataset[MESURE];
        if (this.visibilite) this.visibilite.observe(table);
      }
    });
  }

  // Cases remplies après coup : Sheets Extended 1.x (PC du travail) reconstruit les tableaux du mode lecture et remplit
  // leurs cases en différé. Les boutons étaient calculés une fois, sur des cases encore vides : la barre restait vide
  // et tout le tableau s'affichait. On refait les boutons dès que les catégories des lignes changent.
  suivreContenu(table, maj) {
    let prevu = false;
    const obs = new MutationObserver(() => {
      if (this.decharge) return void obs.disconnect();
      if (prevu) return;
      prevu = true;
      requestAnimationFrame(() => {
        prevu = false;
        if (!this.decharge) maj();
      });
    });
    obs.observe(table, { childList: true, subtree: true, characterData: true });
  }
};

module.exports._test = { marquerArretes, copyButton, PARTIES, antecedentCase, ligneAntecedent, categorize, corpsDe, texteDe, jourSemaine, ajouterColonne, ajouterPartie, partieRang, dayText, bioText, traitement, withUnit, unitOf, dateOf };

  return module.exports;
})();

// ===== Bouton Replier tout en haut à droite des notes (src/replier.js) =====
const module_replier = (function () {
  const module = { exports: {} };
const { MarkdownView, Plugin, setIcon } = require("obsidian");

// Bouton en haut à droite de chaque note : replier tout / déplier tout (titres seulement, pas les puces).

const CLS = "outils-replier";

module.exports = class ReplierPlugin extends Plugin {
  onload() {
    const addAll = () =>
      this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
        if (leaf.view instanceof MarkdownView) this.addButton(leaf.view);
      });
    this.app.workspace.onLayoutReady(addAll);
    this.registerEvent(this.app.workspace.on("layout-change", addAll));
    this.registerEvent(this.app.workspace.on("active-leaf-change", addAll));
    this.garderPositionEntreModes();
  }

  // Passage lecture <-> modification : Obsidian perd la position sur les notes à gros tableaux
  // (de la ligne 27 en lecture à la ligne 3 en modification, constaté même sans ce plugin).
  // On retient la ligne affichée dans chaque mode, et après un changement de mode on y ramène la note.
  garderPositionEntreModes() {
    const etat = new WeakMap(); // vue -> { mode, ligne, retour }
    const vueDe = (el) =>
      this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
        .find((v) => v instanceof MarkdownView && v.containerEl.contains(el));
    const ramener = (v, s) => {
      s.retour = performance.now() + 900; // pendant ce temps, les défilements d'Obsidian ne remplacent pas la ligne retenue
      const mode = s.mode;
      const ligne = s.ligne;
      const appliquer = () => {
        if (performance.now() > s.retour || v.getMode() !== mode) return; // l'utilisateur a repris la main
        if (v.currentMode && v.currentMode.applyScroll) v.currentMode.applyScroll(ligne);
      };
      for (const t of [0, 60, 200, 450, 800]) setTimeout(appliquer, t);
    };
    // Molette, clavier ou clic de l'utilisateur : on arrête aussitôt de ramener la note
    const reprise = () => {
      for (const l of this.app.workspace.getLeavesOfType("markdown")) {
        const s = etat.get(l.view);
        if (s) s.retour = 0;
      }
    };
    for (const type of ["wheel", "keydown", "pointerdown"]) this.registerDomEvent(document, type, reprise, { capture: true, passive: true });
    const verifier = (v) => {
      if (!(v instanceof MarkdownView) || !v.currentMode || !v.currentMode.getScroll) return;
      const mode = v.getMode();
      const fichier = v.file ? v.file.path : "";
      const s = etat.get(v);
      // Première fois, ou autre note ouverte dans le même onglet : on repart de la position actuelle
      if (!s || s.fichier !== fichier) return void etat.set(v, { mode, fichier, ligne: v.currentMode.getScroll(), retour: 0 });
      if (s.mode !== mode) {
        // Changement de mode : on garde la ligne d'avant et on y ramène la note
        s.mode = mode;
        ramener(v, s);
        return;
      }
      if (performance.now() > s.retour) s.ligne = v.currentMode.getScroll();
    };
    let attente = false;
    this.registerDomEvent(document, "scroll", (e) => {
      if (attente || !(e.target instanceof Element)) return;
      attente = true;
      requestAnimationFrame(() => {
        attente = false;
        const v = vueDe(e.target);
        if (v) verifier(v);
      });
    }, { capture: true, passive: true });
    // Changement de mode sans défilement : repéré au changement de disposition
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      for (const l of this.app.workspace.getLeavesOfType("markdown")) verifier(l.view);
    }));
  }

  onunload() {
    document.querySelectorAll("." + CLS).forEach((b) => b.remove());
  }

  addButton(view) {
    if (view.containerEl.querySelector("." + CLS)) return;
    const btn = view.addAction("chevrons-down-up", "Replier tout", () => {
      const replie = !btn.hasClass("is-replie");
      this.toggle(view, replie);
      btn.toggleClass("is-replie", replie);
      setIcon(btn, replie ? "chevrons-up-down" : "chevrons-down-up");
      btn.setAttr("aria-label", replie ? "Déplier tout" : "Replier tout");
    });
    btn.addClass(CLS);
  }

  toggle(view, replie) {
    // État de repli de la note (le même pour les deux modes) : un repli par titre, calculé sur tout le texte,
    // y compris la fin de la note qu'Obsidian n'a pas encore analysée ou affichée
    const mode = view.currentMode;
    if (mode && mode.applyFoldInfo && view.editor) {
      const lines = view.getViewData().split("\n"); // pas l'éditeur : périmé en mode lecture après une modification venue d'ailleurs
      const info = { folds: replie ? headingFolds(lines) : [], lines: lines.length };
      mode.applyFoldInfo(info);
      if (this.app.foldManager && view.file) this.app.foldManager.save(view.file, info);
      return;
    }
    this.app.commands.executeCommandById(replie ? "editor:fold-all" : "editor:unfold-all");
  }
};

// Chaque titre replié jusqu'à la dernière ligne non vide avant le titre suivant de même niveau ou plus haut
function headingFolds(lines) {
  const heads = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && l.match(/^(#{1,6})\s/);
    if (m) heads.push({ line: i, level: m[1].length });
  });
  const folds = [];
  heads.forEach((h, k) => {
    const next = heads.slice(k + 1).find((x) => x.level <= h.level);
    let end = (next ? next.line : lines.length) - 1;
    while (end > h.line && !lines[end].trim()) end--;
    if (end > h.line) folds.push({ from: h.line, to: end });
  });
  return folds;
}

module.exports._test = { headingFolds };

  return module.exports;
})();

// ===== Pastilles rouges sur les lignes importantes (src/pastilles.js) =====
const module_pastilles = (function () {
  const module = { exports: {} };
const { MarkdownView, Notice, Plugin, TFile } = require("obsidian");

// Pastilles rouges pour mettre une ligne en valeur, sans rien taper :
// - une pastille grise, invisible tant qu'on ne survole pas la ligne, est posée d'avance à gauche de chaque puce et
//   de chaque ligne de tableau : le survol (marge de gauche comprise) l'affiche aussitôt, sans calcul ;
// - un clic l'allume en rouge, un clic sur la pastille rouge l'éteint ;
// - aussi par le clic droit (« Marquer important ») et par une commande (raccourci au choix dans les réglages).
// Dans la note : « - [!] texte » pour une puce (case spéciale d'Obsidian, affichée en pastille rouge),
// « <span class="pastille"></span> » au début de la première case pour une ligne de tableau (petite pastille rouge
// à gauche, rien d'autre). Les boutons Copier et le tri l'ignorent.

const MARQUE = '<span class="pastille"></span>';
const MARQUE_RE = /<span class="pastille"><\/span>\s*/g;
const PUCE = /^(\s*(?:>\s*)*[-*+]\s+)(\[(.)\]\s+)?/;

// Nouvelle ligne avec la pastille ajoutée ou retirée, ou null si la ligne ne s'y prête pas
function basculerLigne(line) {
  const m = line.match(PUCE);
  if (m) {
    if (m[2] && m[3] === "!") return m[1] + line.slice(m[0].length); // pastille retirée
    if (m[2]) return null; // vraie case à cocher : on n'y touche pas
    return m[1] + "[!] " + line.slice(m[0].length);
  }
  const t = line.match(/^(\s*(?:>\s*)*\|)([^|]*)(\|.*)$/);
  if (!t) return null;
  const cell = t[2];
  const contenu = cell.replace(MARQUE_RE, "").replace(/\s*🔴/g, "").trim();
  // Séparateur, case fusionnée, ligne titre, ligne d'examen (bouton émoji), case vide : pas de pastille
  if (/^:?-+:?$/.test(contenu) || contenu === "^" || contenu === "<" || /data-exam-emoji-picker/.test(cell)) return null;
  if (/^\s*\|\s*<\s*\|/.test(t[3]) || !contenu) return null;
  // Déjà marquée (balise, ou ancien 🔴) : on retire ; sinon on met la balise au début de la case
  if (cell.includes(MARQUE) || cell.includes("🔴")) {
    return t[1] + cell.replace(MARQUE_RE, "").replace(/\s*🔴/g, "") + t[3];
  }
  return t[1] + cell.replace(/^(\s*)/, "$1" + MARQUE) + t[3];
}

const estMarque = (line) => {
  const m = line.match(PUCE);
  if (m) return !!(m[2] && m[3] === "!");
  const t = line.match(/^\s*(?:>\s*)*\|([^|]*)\|/);
  return !!t && (t[1].includes(MARQUE) || t[1].includes("🔴"));
};

// ---------- Ligne de la note qui correspond à la ligne cliquée ----------
// Le rang de la ligne affichée ne suffit pas : sur un PC du travail, le clic marquait la ligne du dessous
// (rangée de plus dans le tableau affiché), et l'affichage immédiat cachait l'erreur jusqu'au tri suivant.
// La ligne choisie doit donc avoir le même texte que la ligne cliquée ; sinon on prend la ligne de même texte
// la plus proche, et à défaut on ne marque rien.

const LIGNE_TABLEAU = /^\s*(?:>\s*)*\|/;
const ENTITES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
// Lettres et chiffres seulement : la source (markdown, balises, liens) et l'affichage deviennent comparables
const comparable = (s) =>
  (s || "")
    .replace(MARQUE_RE, "")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/gi, (m, e) => ENTITES[e.toLowerCase()])
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

// Texte d'une ligne de la note : première case d'une ligne de tableau, texte d'une puce (sans « - » ni case)
function texteSource(line) {
  if (LIGNE_TABLEAU.test(line)) {
    const t = line.match(/^\s*(?:>\s*)*\|((?:\\\||[^|])*)/);
    return comparable(t ? t[1] : "");
  }
  const m = line.match(PUCE);
  return comparable(m ? line.slice(m[0].length) : line);
}

// Ligne de même texte que la ligne cliquée : le rang calculé s'il convient, sinon la plus proche de lui ; -1 si aucune
function trouverLigne(lines, candidat, voulu, tableau) {
  if (!voulu) return -1;
  const ok = (i) => {
    const l = lines[i];
    if (l === undefined || !(tableau ? LIGNE_TABLEAU.test(l) : PUCE.test(l))) return false;
    return texteSource(l) === voulu;
  };
  if (ok(candidat)) return candidat;
  let best = -1;
  for (let i = 0; i < lines.length; i++) {
    if (ok(i) && (best < 0 || Math.abs(i - candidat) < Math.abs(best - candidat))) best = i;
  }
  return best;
}

// Texte affiché de la ligne cliquée (première case d'une ligne de tableau, texte propre d'une puce)
function texteAffiche(el) {
  const src = el.tagName === "TR" ? el.cells[0] : el;
  if (!src) return "";
  const c = src.cloneNode(true);
  const retirer = ".pastille-fantome, .pastille, button, input, .jour-semaine, .table-row-drag-handle, .table-col-drag-handle, .list-collapse-indicator, .collapse-indicator";
  c.querySelectorAll(el.tagName === "TR" ? retirer : retirer + ", ul, ol").forEach((x) => x.remove());
  return comparable(c.textContent);
}

const nouvelleFantome = () => createSpan({ cls: "pastille-fantome", attr: { "aria-label": "Marquer important" } });

module.exports = class PastillesPlugin extends Plugin {
  onload() {
    // Mode lecture : bloc affiché -> son contexte, pour relire sa place dans la note au moment du clic
    // (des lignes ajoutées plus haut décalent la note sans que le bloc soit redessiné)
    this.sections = new WeakMap();
    this.registerMarkdownPostProcessor((el, ctx) => {
      this.sections.set(el, ctx);
    });

    // Pastilles grises posées d'avance (puces du mode lecture, lignes de tableau des deux modes)
    let attente = false;
    const poser = () => {
      attente = false;
      for (const li of this.app.workspace.containerEl.querySelectorAll(".markdown-reading-view li")) {
        if (li.closest("table") || (li.dataset.task && li.dataset.task !== "!")) continue;
        if (li.dataset.task === "!") continue; // la case rouge sert déjà de pastille
        if (!li.querySelector(":scope > .pastille-fantome")) li.prepend(nouvelleFantome());
      }
      for (const tr of this.app.workspace.containerEl.querySelectorAll(".workspace-leaf-content[data-type='markdown'] table tbody tr")) {
        const c = tr.cells[0];
        if (!c) continue;
        if (!this.ligneTableauPossible(tr)) {
          // Ligne devenue impossible (tableau reconnu comme tableau des examens une fois ses cases remplies) : pastille grise retirée
          const f = c.querySelector(":scope > .pastille-fantome");
          if (f) f.remove();
          continue;
        }
        if (c.querySelector(".pastille")) {
          const f = c.querySelector(":scope > .pastille-fantome");
          if (f) f.remove();
        } else if (!c.querySelector(":scope > .pastille-fantome")) c.prepend(nouvelleFantome());
      }
    };
    const obs = new MutationObserver(() => {
      if (attente) return;
      attente = true;
      requestAnimationFrame(poser);
    });
    obs.observe(this.app.workspace.containerEl, { childList: true, subtree: true });
    this.register(() => obs.disconnect());
    this.app.workspace.onLayoutReady(poser);
    this.register(() => document.querySelectorAll(".pastille-fantome").forEach((f) => f.remove()));

    // Mode modification, puces : l'éditeur gère lui-même ses lignes, on y affiche une pastille flottante
    this.flottante = document.body.createDiv({ cls: "pastille-fantome pastille-flottante" });
    this.register(() => this.flottante.remove());
    let cible = null;
    let cacher = null;
    let suivi = null;
    const placer = (ligne) => {
      if (ligne === cible && this.flottante.style.display === "block") return;
      cible = ligne;
      const puce = ligne.querySelector(".list-bullet") || ligne;
      const r = puce.getBoundingClientRect();
      const h = ligne.getBoundingClientRect();
      this.flottante.style.top = h.top + Math.min(h.height, 26) / 2 - 5 + "px";
      this.flottante.style.left = r.left - 18 + "px";
      this.flottante.style.display = "block";
    };
    this.registerDomEvent(document, "mousemove", (e) => {
      suivi = e;
      if (this.suiviPrevu) return;
      this.suiviPrevu = true;
      requestAnimationFrame(() => {
        this.suiviPrevu = false;
        const ev = suivi;
        if (!ev || ev.target === this.flottante) return void clearTimeout(cacher);
        const ligne = this.ligneEditeurSous(ev);
        if (ligne) {
          clearTimeout(cacher);
          return void placer(ligne);
        }
        clearTimeout(cacher);
        cacher = setTimeout(() => {
          this.flottante.style.display = "none";
          cible = null;
        }, 300);
      });
    }, { passive: true });

    // Clics : pastille grise (allume), pastille rouge (éteint), case rouge d'une puce « [!] » (éteint).
    // Interceptés dès la fenêtre : sinon le tableau du mode modification passe en édition de la case.
    const surClic = (e) => {
      if (!(e.target instanceof Element)) return;
      let el = null;
      if (e.target === this.flottante) el = cible;
      else if (e.target.closest(".pastille-fantome, .pastille")) el = e.target.closest("li, tr, .cm-line");
      else {
        const box = e.target.closest("input.task-list-item-checkbox");
        if (box) el = box.closest('li[data-task="!"], .HyperMD-task-line[data-task="!"]');
      }
      if (!el) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "click") this.basculerElement(el);
    };
    for (const type of ["pointerdown", "mousedown", "click"]) this.registerDomEvent(window, type, surClic, { capture: true });

    // Commande (raccourci au choix dans Réglages > Raccourcis) et clic droit, sur la ligne du curseur
    this.addCommand({
      id: "pastille",
      name: "Marquer / démarquer la ligne comme importante",
      editorCallback: (editor) => this.basculerEditeur(editor, editor.getCursor().line),
    });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor) => {
      const n = editor.getCursor().line;
      const l = editor.getLine(n);
      if (basculerLigne(l) === null) return;
      menu.addItem((it) => it.setTitle(estMarque(l) ? "Retirer la pastille" : "Marquer important").setIcon("circle-dot")
        .onClick(() => this.basculerEditeur(editor, n)));
    }));
  }

  // Ligne de tableau qui peut recevoir une pastille : pas l'en-tête, pas une ligne titre fusionnée,
  // pas une ligne du tableau des examens, pas une ligne dont la première case est fusionnée avec celle du dessus
  ligneTableauPossible(tr) {
    if (tr.closest("thead") || tr.querySelector(".exam-emoji-inline-picker") || tr.closest("table.exam-filtrable")) return false;
    const c = tr.cells[0];
    if (!c || c.colSpan > 1) return false;
    const txt = (c.textContent || "").replace(/[​⁠﻿]/g, "").trim(); // « ​ » : case vide de Sheets Extended 1.x
    if (!txt || txt === "^" || txt === "<" || c.style.display === "none") return false;
    // Première colonne fusionnée sur plusieurs lignes (« ^ ») : les lignes couvertes n'ont pas leur propre première case
    const rows = tr.closest("table").rows;
    for (let i = tr.rowIndex - 1; i >= 0; i--) {
      const c0 = rows[i].cells[0];
      if (c0 && c0.rowSpan > 1 && i + c0.rowSpan > tr.rowIndex) return false;
    }
    return true;
  }

  // Puce du mode modification sous la souris (marge de gauche comprise), ou null
  ligneEditeurSous(e) {
    const t = e.target;
    if (!(t instanceof Element) || !t.closest(".markdown-source-view")) return null;
    const ok = (el) => el && !el.classList.contains("HyperMD-task-line") ? el : null;
    const direct = t.closest(".cm-line.HyperMD-list-line");
    if (direct) return ok(direct);
    if (!t.closest(".cm-scroller")) return null;
    // Souris dans la marge de gauche : on cherche la ligne un peu plus à droite, à la même hauteur
    for (const dx of [20, 45, 70]) {
      const sous = document.elementFromPoint(e.clientX + dx, e.clientY);
      const l = sous && sous.closest(".cm-line.HyperMD-list-line");
      if (l) return ok(l);
    }
    return null;
  }

  // Place de la ligne cliquée dans la note : { view, path, candidat (rang calculé), voulu (texte affiché, à vérifier),
  // tableau }, ou { exact } pour une ligne de l'éditeur, dont la position est donnée par l'éditeur lui-même
  localiser(el) {
    const view = this.app.workspace.getLeavesOfType("markdown").map((l) => l.view)
      .find((v) => v instanceof MarkdownView && v.containerEl.contains(el));
    if (!view || !view.file) return null;
    const tableau = el.tagName === "TR";
    // Rang parmi les lignes de données (corps du tableau) : une rangée d'en-tête en plus ne décale rien
    const rangDonnee = () => (el.parentElement && el.parentElement.tagName === "TBODY" ? [...el.parentElement.rows].indexOf(el) : el.rowIndex - 1);
    try {
      // Mode modification
      const cm = view.editor && view.editor.cm;
      if (cm && el.closest(".cm-editor")) {
        const lines = cm.state.doc.toString().split("\n");
        if (!tableau) return { view, path: view.file.path, exact: cm.state.doc.lineAt(cm.posAtDOM(el)).number - 1 };
        const widget = el.closest(".cm-table-widget");
        if (!widget) return null;
        let h = cm.state.doc.lineAt(cm.posAtDOM(widget)).number - 1;
        if (!LIGNE_TABLEAU.test(lines[h] || "") && LIGNE_TABLEAU.test(lines[h + 1] || "")) h++; // ligne d'avant le tableau
        while (h > 0 && LIGNE_TABLEAU.test(lines[h - 1])) h--; // jusqu'à l'en-tête
        return { view, path: view.file.path, candidat: h + 2 + rangDonnee(), voulu: texteAffiche(el), tableau };
      }
      // Mode lecture : bloc affiché qui contient la ligne, et sa place dans la note relue maintenant
      let sec = el;
      while (sec && !this.sections.has(sec)) sec = sec.parentElement;
      if (!sec) return null;
      const ctx = this.sections.get(sec);
      const info = ctx.getSectionInfo(sec);
      if (!info) return null;
      const lines = info.text.split(/\r?\n/);
      let candidat = -1;
      if (tableau) {
        for (let i = info.lineStart; i <= info.lineEnd; i++) if (LIGNE_TABLEAU.test(lines[i] || "")) { candidat = i + 2 + rangDonnee(); break; }
      } else {
        const puces = [];
        for (let i = info.lineStart; i <= info.lineEnd; i++) if (PUCE.test(lines[i] || "")) puces.push(i);
        const k = [...sec.querySelectorAll("li")].indexOf(el);
        if (k >= 0 && puces[k] !== undefined) candidat = puces[k];
      }
      return { view, path: ctx.sourcePath, candidat, voulu: texteAffiche(el), tableau, lines };
    } catch (e) {
      console.error("Outils hospit, pastilles", e);
      return null;
    }
  }

  // Ligne à basculer dans ce texte de la note, ou -1
  ligneDans(pos, lines) {
    if (pos.exact !== undefined) return pos.exact;
    return trouverLigne(lines, pos.candidat, pos.voulu, pos.tableau);
  }

  // Mode lecture : affichage immédiat, sans attendre qu'Obsidian redessine la note (la ligne a déjà été vérifiée)
  afficher(el, allumer) {
    if (el.tagName === "TR") {
      const c = el.cells[0];
      if (!c) return;
      c.querySelectorAll(":scope > .pastille-fantome").forEach((f) => f.remove());
      c.querySelectorAll(".pastille").forEach((p) => p.remove());
      c.prepend(allumer ? createSpan({ cls: "pastille" }) : nouvelleFantome());
    } else {
      el.classList.toggle("pastille-on", allumer);
      el.classList.toggle("pastille-off", !allumer);
    }
  }

  async basculerElement(el) {
    this.flottante.style.display = "none";
    const pos = this.localiser(el);
    const introuvable = () => new Notice("Ligne introuvable dans la note : rien n'a été marqué");
    if (!pos) return void introuvable();
    // Mode modification : par l'éditeur (immédiat, annulable) ; l'éditeur redessine lui-même la ligne
    if (pos.view.getMode() === "source" && pos.view.editor && el.closest(".cm-editor")) {
      const n = this.ligneDans(pos, pos.view.editor.getValue().split("\n"));
      if (n < 0) return void introuvable();
      return void this.basculerEditeur(pos.view.editor, n);
    }
    // Mode lecture : par le fichier (l'éditeur caché du mode lecture n'enregistre pas ses changements)
    const n = this.ligneDans(pos, pos.lines);
    if (n < 0) return void introuvable();
    this.afficher(el, !estMarque(pos.lines[n]));
    const file = this.app.vault.getAbstractFileByPath(pos.path);
    if (!(file instanceof TFile)) return;
    let ok = false;
    await this.app.vault.process(file, (text) => {
      const nl = text.includes("\r\n") ? "\r\n" : "\n";
      const ls = text.split(/\r?\n/);
      // Ligne recherchée de nouveau dans le fichier tel qu'il est au moment d'écrire
      const k = this.ligneDans({ ...pos, candidat: n }, ls);
      const neu = k < 0 ? null : basculerLigne(ls[k]);
      if (neu === null) return text;
      ls[k] = neu;
      ok = true;
      return ls.join(nl);
    });
    if (!ok) {
      new Notice("Pas de pastille possible sur cette ligne");
      if (pos.view.previewMode) pos.view.previewMode.rerender(true); // efface l'affichage immédiat
    }
  }

  basculerEditeur(editor, n) {
    const l = editor.getLine(n);
    const neu = l === undefined ? null : basculerLigne(l);
    if (neu === null) return void new Notice("Pas de pastille possible sur cette ligne");
    const cm = editor.cm;
    if (cm && cm.dispatch) {
      const line = cm.state.doc.line(n + 1);
      const top = cm.scrollDOM.scrollTop;
      cm.dispatch({ changes: { from: line.from, to: line.to, insert: neu }, scrollIntoView: false });
      requestAnimationFrame(() => (cm.scrollDOM.scrollTop = top));
    } else editor.setLine(n, neu);
  }
};

module.exports._test = { basculerLigne, estMarque, comparable, texteSource, trouverLigne };

  return module.exports;
})();

// ===== Tableau des examens : valeurs basses en bleu, hautes en rouge (src/couleurs.js) =====
const module_couleurs = (function () {
  const module = { exports: {} };
const { Plugin, TFile } = require("obsidian");

// Tableau des examens : valeurs sous la norme en bleu, au-dessus en rouge (affichage seulement : rien n'est écrit
// dans les notes, les copies ne changent pas).
// Les normes viennent de la note « Générateur/Normes biologiques » (modifiable, relue à chaque changement) ;
// sans cette note, celles de NORMES_DEFAUT ci-dessous.
// Homme ou femme : lu dans la Synthèse de la note (« homme », « femme »). Inconnu : on ne colore que ce qui est
// anormal pour les deux sexes.

const CHEMIN_NORMES = "Générateur/Normes biologiques.md";

const NORMES_DEFAUT = `Normes utilisées par le plugin Outils hospit pour colorer le tableau des examens : en bleu sous le minimum, en rouge au-dessus du maximum. Adultes, valeurs usuelles : à adapter aux normes de votre laboratoire, le plugin relit cette note à chaque modification.

- Case vide : pas de limite de ce côté.
- Plusieurs noms pour une même analyse : séparés par « / ».
- Colonnes « femme » : utilisées quand la Synthèse de la note dit « femme » ; colonnes Min et Max quand elle dit « homme ». Sans l'un ou l'autre, seules les valeurs anormales pour les deux sexes sont colorées.
- Unité : une valeur notée avec une autre unité dans le tableau des examens, « Fer (mg/L) » par exemple, n'est pas colorée.

| Analyse | Min | Max | Min femme | Max femme | Unité |
| --- | --- | --- | --- | --- | --- |
| Hb / Hémoglobine | 13 | 17 | 12 | 16 | g/dL |
| GB / Leucocytes | 4 | 10 |  |  | G/L |
| PNN / Neutrophiles | 1.5 | 7 |  |  | G/L |
| Lymphocytes | 1 | 4 |  |  | G/L |
| Monocytes | 0.2 | 1 |  |  | G/L |
| Éosinophiles / PNE | | 0.5 |  |  | G/L |
| Basophiles / PNB | | 0.1 |  |  | G/L |
| Plaquettes | 150 | 400 |  |  | G/L |
| VGM | 80 | 100 |  |  | fL |
| TCMH | 27 | 32 |  |  | pg |
| CCMH | 32 | 36 |  |  | g/dL |
| Réticulocytes | 20 | 120 |  |  | G/L |
| Hématocrite / Ht | 40 | 52 | 37 | 47 | % |
| TP | 70 | |  |  | % |
| FII / FV / FVII / FX | 70 | |  |  | % |
| TCA | | 1.2 |  |  |  |
| Fibrinogène | 2 | 4 |  |  | g/L |
| D-dimères | | 500 |  |  | ng/mL |
| Na | 135 | 145 |  |  | mmol/L |
| K | 3.5 | 5 |  |  | mmol/L |
| Cl / Chlore | 98 | 107 |  |  | mmol/L |
| Bicarbonates / HCO3 / Réserve alcaline | 22 | 29 |  |  | mmol/L |
| Créatinine | 60 | 110 | 45 | 90 | µmol/L |
| Urée | 2.5 | 7.5 |  |  | mmol/L |
| DFG | 60 | |  |  | mL/min/1,73 m² |
| Calcium / Calcémie / Calcium corrigé | 2.2 | 2.6 |  |  | mmol/L |
| Phosphore | 0.8 | 1.45 |  |  | mmol/L |
| Mg / Magnésium | 0.7 | 1.05 |  |  | mmol/L |
| Osmolarité / Osmolalité | 280 | 300 |  |  | mOsm/kg |
| Glycémie | 0.7 | 1.1 |  |  | g/L |
| HbA1c | | 6 |  |  | % |
| CRP | | 5 |  |  | mg/L |
| PCT / Procalcitonine | | 0.5 |  |  | µg/L |
| ASAT | | 40 |  |  | UI/L |
| ALAT | | 45 |  | 35 | UI/L |
| GGT | | 60 |  | 40 | UI/L |
| PAL | 40 | 130 |  |  | UI/L |
| Bilirubine / Bilirubine totale | | 21 |  |  | µmol/L |
| Lipase | | 60 |  |  | UI/L |
| LDH | | 250 |  |  | UI/L |
| CPK | | 190 |  | 170 | UI/L |
| Albumine | 35 | 50 |  |  | g/L |
| Protéines / Protidémie | 60 | 80 |  |  | g/L |
| Préalbumine | 0.2 | 0.4 |  |  | g/L |
| Ferritine | 30 | 300 | 15 | 150 | µg/L |
| Fer | 10 | 30 |  |  | µmol/L |
| Transferrine | 2 | 3.6 |  |  | g/L |
| CST | 20 | 40 |  |  | % |
| Haptoglobine | 0.3 | 2 |  |  | g/L |
| Acide urique / Uricémie | 150 | 420 | 140 | 340 | µmol/L |
| B12 | 150 | 650 |  |  | pmol/L |
| B9 / Folates | 4 | |  |  | ng/mL |
| Vitamine D / 25-OH vitamine D | 30 | 60 |  |  | µg/L |
| TSH | 0.4 | 4 |  |  | mUI/L |
| T4L / T4 | 12 | 22 |  |  | pmol/L |
| BNP | | 100 |  |  | ng/L |
| NT-proBNP | | 450 |  |  | ng/L |
| Lactates | | 2 |  |  | mmol/L |
| Ammonium / Ammoniémie | | 50 |  |  | µmol/L |
| pH | 7.35 | 7.45 |  |  |  |
| pCO2 / PaCO2 | 35 | 45 |  |  | mmHg |
| pO2 / PaO2 | 80 | |  |  | mmHg |
| Cholestérol total | | 2 |  |  | g/L |
| HDL | 0.4 | | 0.5 |  | g/L |
| Triglycérides | | 1.5 |  |  | g/L |
| PSA | | 4 |  |  | ng/mL |
| IgG | 7 | 16 |  |  | g/L |
| IgA | 0.7 | 4 |  |  | g/L |
| IgM | 0.4 | 2.3 |  |  | g/L |
`;

// « Pré albumine », « Préalbumine », « PREALBUMINE » : même analyse
const cle = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const cleUnite = (s) => (s || "").toLowerCase().replace(/\s/g, "").replace(/µ/g, "u");
const nombre = (s) => {
  const t = (s || "").trim().replace(",", ".");
  return t === "" || isNaN(+t) ? null : +t;
};

// Tableau de la note des normes -> Map(clé du nom -> { min, max, minF, maxF, unite })
function lireNormes(md) {
  const normes = new Map();
  const ls = md.split(/\r?\n/).filter((l) => /^\s*\|/.test(l));
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const h = ls.findIndex((l) => cells(l).some((c) => /^analyse$/i.test(c)));
  if (h < 0) return normes;
  const head = cells(ls[h]).map((c) => cle(c));
  const col = (n) => head.indexOf(n);
  const [iA, iMin, iMax, iMinF, iMaxF, iU] = ["analyse", "min", "max", "minfemme", "maxfemme", "unite"].map(col);
  for (const l of ls.slice(h + 1)) {
    if (/^\s*\|[\s|:-]+\|\s*$/.test(l)) continue;
    const c = cells(l);
    const n = { min: nombre(c[iMin]), max: nombre(c[iMax]), minF: nombre(c[iMinF]), maxF: nombre(c[iMaxF]), unite: iU >= 0 ? c[iU] || "" : "" };
    for (const nom of (c[iA] || "").split("/")) if (cle(nom)) normes.set(cle(nom), n);
  }
  return normes;
}

// Bornes selon le sexe : « H », « F », ou inconnu (seules les valeurs anormales pour les deux sexes)
function bornes(n, sexe) {
  const minF = n.minF ?? n.min, maxF = n.maxF ?? n.max;
  if (sexe === "F") return [minF, maxF];
  if (sexe === "H") return [n.min, n.max];
  const min = n.min === null ? minF : minF === null ? n.min : Math.min(n.min, minF);
  const max = n.max === null ? maxF : maxF === null ? n.max : Math.max(n.max, maxF);
  return [min, max];
}

// Valeur d'une case : « bas », « haut » ou "" ; « <1.1 » et « >90 » comptent comme des bornes, pas des valeurs exactes
function niveau(texte, min, max) {
  const m = (texte || "").trim().match(/^([<>≤≥])?\s*(-?\d+(?:[.,]\d+)?)/);
  if (!m) return "";
  const v = +m[2].replace(",", ".");
  const signe = m[1] || "";
  if (min !== null && (signe === "<" || signe === "≤" ? v <= min : signe === "" && v < min)) return "bas";
  if (max !== null && (signe === ">" || signe === "≥" ? v >= max : signe === "" && v > max)) return "haut";
  return "";
}

// Sexe écrit dans la Synthèse (avant le titre suivant) : « femme », « patiente », « Madame » / « homme », « Monsieur »
function sexeDeLaNote(text) {
  const ls = text.split(/\r?\n/);
  const h = ls.findIndex((l) => /^#{1,6}\s.*Synth[eè]se/i.test(l));
  if (h < 0) return "";
  const fin = ls.findIndex((l, i) => i > h && /^#{1,6}\s/.test(l));
  const s = ls.slice(h + 1, fin < 0 ? ls.length : fin).join(" ");
  if (/\b(femme|patiente|madame|mme)\b/i.test(s)) return "F";
  if (/\b(homme|monsieur)\b/i.test(s)) return "H";
  return "";
}

// Microbiologie (☣️) et prélèvements (🫙) : résultat positif ? D'après le texte de la case :
// « positif », un « + » (covid+, ++), « présence », ou un germe nommé sans négation. Pas « négatif », « stérile »…
const NEGATION = /\bneg|negati|absen|sterile|pas de|aucun/;
const POSITIF = /positi|presence|\+/;
const GERME = /e\.? ?coli|escherichia|staph|strepto|pneumocoque|klebsiella|pseudomonas|enterocoque|enterobact|proteus|serratia|candida|aspergill|bgn|cgp|bacille|legionell|clostridi|covid|sars|grippe|influenza|vrs/;
function positif(texte) {
  const s = (texte || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!s.trim() || /en cours/.test(s)) return false;
  if (POSITIF.test(s)) return true;
  return GERME.test(s) && !NEGATION.test(s);
}
const CATEGORIES_MICRO = ["☣", "\u{1FAD9}"]; // ☣️ microbiologie, 🫙 prélèvement

module.exports = class CouleursPlugin extends Plugin {
  onload() {
    this.normes = lireNormes(NORMES_DEFAUT);
    this.sexes = new Map(); // chemin -> "H" | "F" | ""
    const chargerNormes = async () => {
      const f = this.app.vault.getAbstractFileByPath(CHEMIN_NORMES);
      this.normes = lireNormes(f instanceof TFile ? await this.app.vault.cachedRead(f) : NORMES_DEFAUT);
      this.toutColorer(true);
    };
    const changement = async (file) => {
      if (!(file instanceof TFile)) return;
      if (file.path === CHEMIN_NORMES) return void chargerNormes();
      if (this.sexes.has(file.path)) {
        const avant = this.sexes.get(file.path);
        this.sexes.set(file.path, sexeDeLaNote(await this.app.vault.cachedRead(file)));
        if (avant !== this.sexes.get(file.path)) this.toutColorer(true);
      }
    };
    this.registerEvent(this.app.vault.on("modify", changement));
    this.registerEvent(this.app.vault.on("create", changement));
    this.registerEvent(this.app.vault.on("rename", (file) => file.path === CHEMIN_NORMES && chargerNormes()));
    this.app.workspace.onLayoutReady(chargerNormes);

    let attente = false;
    const obs = new MutationObserver(() => {
      if (attente) return;
      attente = true;
      requestAnimationFrame(() => {
        attente = false;
        this.toutColorer(false);
      });
    });
    obs.observe(this.app.workspace.containerEl, { childList: true, subtree: true, characterData: true });
    this.register(() => obs.disconnect());
    this.register(() => document.querySelectorAll(".bio-bas, .bio-haut").forEach((c) => c.classList.remove("bio-bas", "bio-haut")));
  }

  sexeDe(path) {
    if (this.sexes.has(path)) return this.sexes.get(path);
    this.sexes.set(path, "");
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) this.app.vault.cachedRead(f).then((t) => {
      const s = sexeDeLaNote(t);
      if (s) {
        this.sexes.set(path, s);
        this.toutColorer(true);
      }
    });
    return "";
  }

  toutColorer(force) {
    this.app.workspace.iterateAllLeaves((leaf) => {
      const v = leaf.view;
      if (!v || !v.file || !v.containerEl) return;
      for (const table of v.containerEl.querySelectorAll("table")) this.colorer(table, v.file.path, force);
    });
  }

  // Tableau des examens : en-tête avec une case « Examen » ; valeurs dans les colonnes à sa droite
  colorer(table, path) {
    // En-tête : thead, sinon la première ligne qui a des cases (Sheets Extended 1.x met des lignes vides en tête)
    const head = table.querySelector("thead tr") || [...table.rows].find((r) => r.cells.length);
    if (!head) return;
    const hc = [...head.cells];
    const ex = hc.findIndex((c) => (c.textContent || "").replace(/[​⁠﻿]/g, "").trim() === "Examen");
    if (ex < 0) return;
    const sexe = this.sexeDe(path);
    const full = hc.reduce((s, c) => s + (c.colSpan || 1), 0);
    let cat = ""; // catégorie de la ligne : premier émoji trouvé, sinon celle du dessus (cases fusionnées)
    for (const tr of [...table.rows].filter((r) => r !== head && !(r.parentElement && r.parentElement.tagName === "THEAD"))) {
      const cells = [...tr.cells];
      // Lignes dont la 1re case est fusionnée avec celle du dessus : il leur manque des cases à gauche
      const manque = full - cells.reduce((s, c) => s + (c.colSpan || 1), 0);
      const i = ex - Math.max(0, manque);
      // Émoji cherché dans le bouton et le nom seulement, pas dans les valeurs (🕐 en attente)
      for (const c of cells.slice(0, i + 1)) {
        // Émojis affichés en images (alt) en mode modification avec Sheets Extended 2.x
        const alts = [...c.querySelectorAll("img[alt]")].map((im) => im.alt).join("");
        const e = (alts + (c.textContent || "")).match(/\p{Extended_Pictographic}/u);
        if (e) {
          cat = e[0];
          break;
        }
      }
      const micro = CATEGORIES_MICRO.includes(cat);
      const brut = (cells[i] && cells[i].textContent) || "";
      let nom = brut.replace(/[\p{Extended_Pictographic}️]/gu, "").trim();
      let unite = "";
      const m = nom.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
      if (m) [nom, unite] = [m[1], m[2]];
      const n = this.normes.get(cle(nom));
      const ok = n && !(unite && n.unite && cleUnite(unite) !== cleUnite(n.unite));
      const [min, max] = ok ? bornes(n, sexe) : [null, null];
      cells.forEach((c, j) => {
        const v = j <= i ? "" : ok ? niveau(c.textContent, min, max) : micro && positif(c.textContent) ? "haut" : "";
        c.classList.toggle("bio-bas", v === "bas");
        c.classList.toggle("bio-haut", v === "haut");
      });
    }
  }
};

module.exports._test = { positif, lireNormes, bornes, niveau, sexeDeLaNote, cle, NORMES_DEFAUT };

  return module.exports;
})();

// ===== Émoji automatique devant le titre des CR et les médicaments du tableau Traitement (src/cremojis.js) =====
const module_cremojis = (function () {
  const module = { exports: {} };
const { Plugin, TFile } = require("obsidian");

// Émoji ajouté dès qu'on arrête de taper :
// - devant le titre d'un CR (« > [!NOTE]- Scanner crâne 3/12 » → « > [!NOTE]- 📡 Scanner crâne 3/12 »), d'après la note « Émojis des CR »
// - devant un médicament du tableau sous le titre Traitement (« ~~Tramadol 50~~ » → « ~~😩 Tramadol 50~~ »),
//   d'après la note « Émojis des médicaments »
// - devant un antécédent du tableau sous le titre Antécédents : d'après la note « Émojis des antécédents »
//   (ou, dans un ancien tableau en parties « | **🫀 Cardiaques** | < | », l'émoji de sa partie)
// Un émoji doublé (deux PC qui l'ajoutent chacun avant de se synchroniser, pastille entre les deux) est ramené à un seul.
// Les deux notes : tableau « Mots | Émoji », cherchées partout dans le coffre (Générateur d'abord).

const NOTES = { cr: "Émojis des CR", med: "Émojis des médicaments", atcd: "Émojis des antécédents" };
const CELLULE = /^(\|[ \t]*)(~~)?([^|]*)\|/; // 1re case d'une ligne de tableau, barrée ou non
const TITRE = /^(>\s*\[![^\]]+\][+-]?[ \t]+)(\S.*)$/;
const EMOJI = /^\p{Extended_Pictographic}/u;
const PARTIE = /^\|\s*\*\*\s*(\p{Extended_Pictographic}\uFE0F?)?[^|]*\*\*\s*\|\s*<\s*\|/u; // ligne titre d'une partie des antécédents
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

// Balises en tête du texte (pastille rouge « <span class="pastille"></span> ») : l'émoji se place après elles,
// et c'est le texte qui les suit qui dit s'il y a déjà un émoji. Renvoie [position d'insertion, texte après les balises]
function apresBalises(texte, debut) {
  const b = texte.match(/^\s*(?:<[^>]*>\s*)*/)[0];
  return [debut + b.length, texte.slice(b.length).trim()];
}

// Émoji écrit deux fois de suite, avec ou sans pastille (« 💧 <span class="pastille"></span>💧 NaCl ») : un seul gardé
const DOUBLE = /^((?:>\s*\[![^\]]+\][+-]?|\|)[ \t]*(?:~~)?)((?:<[^>]*>\s*)*)(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s*((?:<[^>]*>\s*)*)\3\s*/u;
function sansDouble(ligne) {
  let l = ligne;
  for (let m; (m = l.match(DOUBLE)); ) l = m[1] + (m[2] || m[4]) + m[3] + " " + l.slice(m[0].length);
  return l;
}

function emojiPour(titre, regles) {
  const t = sansAccent(titre);
  for (const [re, emo] of regles) if (re.test(t)) return emo;
  return "";
}

module.exports = class CrEmojisPlugin extends Plugin {
  onload() {
    this.regles = {};
    this.minuteur = null;
    this.registerEvent(this.app.vault.on("modify", (f) => {
      if (!(f instanceof TFile)) return;
      for (const [k, nom] of Object.entries(NOTES)) if (f.basename === nom) delete this.regles[k];
    }));
    // Heure de la dernière saisie faite dans ce PC (frappe, collage, dépôt), fenêtres détachées comprises :
    // c'est elle, et non le focus de la fenêtre, qui distingue une modification locale d'une arrivée par Sync.
    // Avec le focus, un CR collé puis un retour aussitôt vers le logiciel du dossier restait sans émoji
    this.saisie = 0;
    const ecouter = (doc) => {
      for (const ev of ["beforeinput", "keydown", "paste", "drop"]) this.registerDomEvent(doc, ev, () => { this.saisie = Date.now(); }, true);
    };
    ecouter(document);
    this.registerEvent(this.app.workspace.on("window-open", (win) => ecouter(win.doc)));
    this.registerEvent(this.app.workspace.on("editor-change", (editor) => {
      clearTimeout(this.minuteur);
      this.minuteur = setTimeout(() => this.completer(editor).catch((e) => console.error("Outils hospit, émojis automatiques", e)), ATTENTE);
    }));
  }

  onunload() {
    clearTimeout(this.minuteur);
  }

  async chargerRegles(k) {
    if (this.regles[k]) return this.regles[k];
    const notes = this.app.vault.getMarkdownFiles().filter((n) => n.basename === NOTES[k]);
    const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
    this.regles[k] = f ? lireRegles(await this.app.vault.cachedRead(f)) : [];
    return this.regles[k];
  }

  async completer(editor) {
    // Pas pendant un passage précédent (règles en cours de lecture : le même émoji serait ajouté deux fois),
    // ni sans saisie locale récente : une note modifiée sur un autre PC et arrivée par Sync y recevrait
    // aussi l'émoji, et les deux ajouts se cumuleraient
    if (this.enCours || Date.now() - this.saisie > ATTENTE + 2000) return;
    this.enCours = true;
    try {
      const n = editor.lineCount();
      // Lignes sans émoji à compléter : [ligne, texte, position d'insertion, texte à reconnaître, règles]
      // Rien à faire sans candidat : on évite de lire les notes de règles à chaque frappe
      const cands = [];
      let traitement = false;
      let antecedents = false;
      let partie = ""; // émoji de la partie en cours (vide pour « Autres »)
      for (let i = 0; i < n; i++) {
        let l = editor.getLine(i);
        if (/^#{1,6}\s/.test(l)) {
          traitement = /traitement/i.test(l);
          antecedents = /antécédents/i.test(l);
          partie = "";
          continue;
        }
        if (traitement || antecedents || l.startsWith(">")) {
          const propre = sansDouble(l);
          if (propre !== l) {
            editor.replaceRange(propre, { line: i, ch: 0 }, { line: i, ch: l.length });
            l = propre;
          }
        }
        const m = l.match(TITRE);
        if (m) {
          const [pos, texte] = apresBalises(m[2], m[1].length);
          if (texte && !EMOJI.test(texte)) cands.push([i, l, pos, texte, "cr"]);
          continue;
        }
        const t = antecedents && l.match(PARTIE);
        if (t) { partie = t[1] || ""; continue; }
        if (!traitement && !antecedents) continue;
        const c = l.match(CELLULE);
        if (!c || /^\s*\|[\s|:-]+\|\s*$/.test(l)) continue;
        const [pos, brut] = apresBalises(c[3], c[1].length + (c[2] ? 2 : 0));
        const nom = brut.replace(/~~/g, "").trim();
        // Case vide, fusionnée (< ^), titre en gras ou déjà avec émoji : rien
        if (!nom || /^[<^]$/.test(nom) || /^\*\*/.test(nom) || EMOJI.test(nom)) continue;
        cands.push([i, l, pos, nom, traitement ? "med" : partie ? "" : "atcd", partie]);
      }
      for (const [i, l, pos, texte, k, deLaPartie] of cands) {
        const regles = k ? await this.chargerRegles(k) : null;
        if (editor.getLine(i) !== l) continue; // ligne modifiée entretemps
        const emo = k ? emojiPour(k === "atcd" ? texte.split(/<br/i)[0] : texte, regles) : deLaPartie;
        if (emo) editor.replaceRange(emo + " ", { line: i, ch: pos });
      }
    } finally {
      this.enCours = false;
    }
  }
};

module.exports._test = { PARTIE, sansDouble, lireRegles, emojiPour, CELLULE, apresBalises };

  return module.exports;
})();

// ===== Tri des CR par date ou par type (émoji) (src/tricr.js) =====
const module_tricr = (function () {
  const module = { exports: {} };
const { MarkdownView, Notice, Plugin, TFile } = require("obsidian");

// Tri des CR sous les titres « CR » et « CR ancien » : par date, ou par type (émoji, dans l'ordre de la note
// « Émojis des CR ») puis par date. Chaque titre est trié à part, mais un clic les trie tous.

const TITRE_CR = /^#{1,6}\s.*(?:^|[^\p{L}])CR(?![\p{L}])/u;
const TITRE_NOTE = /^#{1,6}\s/;
const DEBUT_CR = /^>\s*\[![^\]]+\][+-]?\s*(.*)$/;
const GROUPE_EMOJI = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)/u;
const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

const simple = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const emojiDe = (titre) => ((titre.trim().match(GROUPE_EMOJI) || [, ""])[1]).replace(/️/g, "");

// Première date du titre, en nombre aaaammjj ; null sans date. Sans année : la plus proche dans le passé
// (une date à plus de 2 mois dans le futur est de l'année d'avant, comme dans le tableau des jours)
function dateDuTitre(titre, aujourdhui = new Date()) {
  const t = simple(titre);
  const num = (a, m, j) => (m >= 1 && m <= 12 && j <= 31 ? a * 10000 + m * 100 + j : null);
  const annee = (t.match(/\b(20\d\d)\b/) || [])[1];
  const sansAnnee = (m, j) => {
    if (annee) return +annee;
    const a = aujourdhui.getFullYear();
    return new Date(a, m - 1, j || 1) - aujourdhui > 60 * 864e5 ? a - 1 : a;
  };
  let x = t.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/);
  if (x) return num(x[3] ? (x[3].length === 2 ? 2000 + +x[3] : +x[3]) : sansAnnee(+x[2], +x[1]), +x[2], +x[1]);
  x = t.match(/(?<![\d/])(\d{1,2})\/(20\d\d)/);
  if (x) return num(+x[2], +x[1], 0);
  const k = MOIS.findIndex((m) => new RegExp("\\b" + m + "\\b").test(t));
  return k < 0 ? null : num(sansAnnee(k + 1, 0), k + 1, 0);
}

// Ligne du premier titre CR, ou -1
const premierTitreCR = (ls) => ls.findIndex((l) => TITRE_CR.test(l));

// Texte de la note avec les CR triés (mode « date », « date-inverse » ou « emoji »), ou null si rien ne change.
// ordre : émojis dans l'ordre voulu. seul : numéro de la ligne du seul titre à trier (tous sinon)
function trierCR(text, mode, ordre = [], seul = -1, aujourdhui = new Date()) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const ls = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < ls.length; ) {
    out.push(ls[i]);
    const trier = TITRE_CR.test(ls[i]) && (seul < 0 || seul === i);
    i++;
    if (!trier) continue;
    let fin = i;
    while (fin < ls.length && !TITRE_NOTE.test(ls[fin])) fin++;
    // Un CR va de son titre au titre de CR suivant : le texte collé sans « > » sous un encadré le suit
    const avant = [];
    const blocs = [];
    for (; i < fin; i++) {
      const m = ls[i].match(DEBUT_CR);
      if (m) blocs.push({ titre: m[1], lignes: [ls[i]], k: blocs.length });
      else (blocs.length ? blocs[blocs.length - 1].lignes : avant).push(ls[i]);
    }
    const rang = (b) => {
      const e = emojiDe(b.titre);
      const k = ordre.indexOf(e);
      return e ? (k < 0 ? 900 : k) : 1000;
    };
    const cles = blocs.map((b) => ({ b, r: mode === "emoji" ? rang(b) : 0, e: mode === "emoji" ? emojiDe(b.titre) : "", d: dateDuTitre(b.titre, aujourdhui) ?? 99999999 }));
    // Ordre inverse : seules les dates sont retournées, les CR sans date restent à la fin
    const parDate = (x, y) => (mode === "date-inverse" && x.d < 99999999 && y.d < 99999999 ? y.d - x.d : x.d - y.d);
    cles.sort((x, y) => x.r - y.r || (x.e < y.e ? -1 : x.e > y.e ? 1 : 0) || parDate(x, y) || x.b.k - y.b.k);
    if (cles.every((c, n) => c.b.k === n)) {
      out.push(...ls.slice(fin - avant.length - blocs.reduce((s, b) => s + b.lignes.length, 0), fin));
      continue;
    }
    // Les lignes vides restent à leur place entre les CR, une au moins : deux encadrés collés n'en feraient qu'un
    const vides = blocs.map((b) => {
      let n = 0;
      while (b.lignes.length > 1 && !b.lignes[b.lignes.length - 1].trim()) { b.lignes.pop(); n++; }
      return n;
    });
    out.push(...avant);
    cles.forEach((c, n) => out.push(...c.b.lignes, ...Array(Math.max(vides[n], n < cles.length - 1 || fin < ls.length ? 1 : 0)).fill("")));
  }
  const res = out.join(nl);
  return res === text ? null : res;
}

module.exports = class TriCrPlugin extends Plugin {
  onload() {
    this.constructor.instance = this; // appelé par les boutons des titres (titres.js)
    for (const [mode, nom] of [["date", "Trier les CR par date"], ["emoji", "Trier les CR par type (émoji), puis par date"]]) {
      this.addCommand({
        id: "trier-cr-" + mode,
        name: nom,
        checkCallback: (checking) => {
          const view = this.app.workspace.getActiveViewOfType(MarkdownView);
          if (!view || !view.file) return false;
          if (!checking) this.trier(view, view.file.path, mode);
          return true;
        },
      });
    }
  }

  async ordre() {
    const { lireRegles } = MODULES.cremojis._test;
    const notes = this.app.vault.getMarkdownFiles().filter((n) => n.basename === "Émojis des CR");
    const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
    return f ? [...new Set(lireRegles(await this.app.vault.cachedRead(f)).map(([, e]) => emojiDe(e)))] : [];
  }

  async trier(view, path, mode) {
    const ordre = await this.ordre();
    // Par date : du plus ancien au plus récent ; déjà dans cet ordre, le même bouton l'inverse
    let inverse = false;
    const calcul = (t) => {
      const r = trierCR(t, mode, ordre);
      inverse = r === null && mode === "date";
      return inverse ? trierCR(t, "date-inverse", ordre) : r;
    };
    let fait = false;
    if (view && view.getMode() === "source" && view.editor) {
      // Lignes entières : un remplacement coupé au caractère près peut tomber au milieu d'un émoji
      const old = view.editor.getValue();
      const neu = calcul(old);
      if (neu !== null) {
        fait = true;
        const a = old.split("\n"), b = neu.split("\n");
        let d = 0;
        while (d < a.length && a[d] === b[d]) d++;
        let fa = a.length - 1, fb = b.length - 1;
        while (fa > d && fb > d && a[fa] === b[fb]) { fa--; fb--; }
        view.editor.replaceRange(b.slice(d, fb + 1).join("\n"), { line: d, ch: 0 }, { line: fa, ch: a[fa].length });
      }
    } else {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      await this.app.vault.process(file, (t) => {
        const neu = calcul(t);
        fait = neu !== null;
        return fait ? neu : t;
      });
    }
    new Notice(!fait ? "CR déjà dans cet ordre" : mode !== "date" ? "CR triés par type" : inverse ? "CR triés du plus récent au plus ancien" : "CR triés du plus ancien au plus récent");
  }
};

module.exports._test = { premierTitreCR, trierCR, dateDuTitre, emojiDe };

  return module.exports;
})();

// ===== Boutons à droite des titres Antécédents, Traitement et CR (src/titres.js) =====
const module_titres = (function () {
  const module = { exports: {} };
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

  return module.exports;
})();

// ===== Bouton « Lu » : range une question d'analyse dans la note Questions de la semaine (src/lu.js) =====
const module_lu = (function () {
  const module = { exports: {} };
const { Plugin, Notice } = require("obsidian");

// Notes d'analyse : bouton « Lu » à droite de chaque question (### sous « ## Analyse », posé par titres.js).
// La question part à la fin du bloc du patient dans la note Questions de la semaine, avec ses sources, puis
// disparaît de la note d'analyse.

const DOSSIER = "Révisions/Questions";
const DEF = /^\[\^([^\]]+)\]:\s?(.*)$/;
const REF = /\[\^([^\]]+)\](?!:)/g;
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

// « Questions semaine du 14 au 20 décembre 2026 » (lundi au dimanche)
function nomSemaine(date) {
  const joursDepuisLundi = date.getDay() === 1 && date.getHours() < 6 ? 7 : (date.getDay() + 6) % 7;
  const lundi = new Date(date.getFullYear(), date.getMonth(), date.getDate() - joursDepuisLundi, 12);
  const dim = new Date(lundi.getFullYear(), lundi.getMonth(), lundi.getDate() + 6, 12);
  const jour = (d) => (d.getDate() === 1 ? "1er" : String(d.getDate()));
  let debut = jour(lundi);
  if (lundi.getMonth() !== dim.getMonth()) debut += " " + MOIS[lundi.getMonth()];
  if (lundi.getFullYear() !== dim.getFullYear()) debut += " " + lundi.getFullYear();
  return `Questions semaine du ${debut} au ${jour(dim)} ${MOIS[dim.getMonth()]} ${dim.getFullYear()}`;
}

// Patient : premier mot du nom de la note, sans le numéro de chambre
const patientDe = (nom) => (nom.replace(/^\d+[A-Za-z]?\s+/, "").split(/\s+/)[0] || nom);

// Titre d'une question tel qu'il part dans la note Questions : sans numéro ni surlignage
const titreNet = (ligne) => ligne.replace(/^###\s+/, "").replace(/==/g, "").replace(/^\d+\.\s*/, "").trim();

// Lignes des titres de question (### après « ## Analyse »)
function questions(ls) {
  const out = [];
  let dedans = false;
  for (let i = 0; i < ls.length; i++) {
    if (/^#{1,2}\s/.test(ls[i])) dedans = /^##\s+(==)?Analyse(==)?\s*$/.test(ls[i]);
    else if (dedans && /^###\s/.test(ls[i])) out.push(i);
  }
  return out;
}

const sansVidesAutour = (ls) => {
  let a = 0, b = ls.length;
  while (a < b && !ls[a].trim()) a++;
  while (b > a && !ls[b - 1].trim()) b--;
  return ls.slice(a, b);
};

const refsDe = (texte) => [...new Set([...texte.matchAll(REF)].map((m) => m[1]))];

// Retire la question titrée `ligneTitre` : { reste, titre, corps, defs: Map(id -> texte) } ou null
function extraire(texte, ligneTitre) {
  const ls = texte.split("\n");
  const debut = questions(ls).find((i) => ls[i].trim() === ligneTitre.trim());
  if (debut === undefined) return null;
  let fin = debut + 1;
  while (fin < ls.length && !/^#{1,3}\s/.test(ls[fin])) fin++;
  const section = ls.slice(debut + 1, fin);
  const gardees = section.filter((l) => DEF.test(l)); // les sources restent en bas de la note
  const corps = sansVidesAutour(section.filter((l) => !DEF.test(l))).map((l) => l.replace(/==/g, ""));
  const defs = new Map();
  for (const l of ls) {
    const m = l.match(DEF);
    if (m) defs.set(m[1], m[2].trim());
  }
  const utiles = new Map(refsDe(corps.join("\n")).filter((id) => defs.has(id)).map((id) => [id, defs.get(id)]));
  const avant = ls.slice(0, debut);
  const apres = [...gardees, ...ls.slice(fin)];
  let reste = [...avant, ...apres];
  // Sources qui ne servent plus qu'à la question partie
  const encore = new Set(refsDe(reste.join("\n")));
  reste = reste.filter((l) => {
    const m = l.match(DEF);
    return !(m && utiles.has(m[1]) && !encore.has(m[1]));
  });
  return { reste: reste.join("\n").replace(/\n{3,}/g, "\n\n"), titre: titreNet(ls[debut]), corps: corps.join("\n"), defs: utiles };
}

// Ajoute la question à la fin du bloc « ## patient » de la note Questions (bloc créé au besoin)
function inserer(cible, patient, q) {
  const ls = cible.replace(/\s+$/, "").split("\n");
  if (ls.length === 1 && !ls[0]) ls.pop();
  const existantes = new Map();
  for (const l of ls) {
    const m = l.match(DEF);
    if (m) existantes.set(m[1], m[2].trim());
  }
  let corps = q.corps;
  const nouvelles = [];
  let libre = Math.max(0, ...[...existantes.keys(), ...q.defs.keys()].map(Number).filter(Number.isFinite));
  const renommer = new Map();
  for (const [id, def] of q.defs) {
    if (existantes.get(id) === def) continue;
    let nid = id;
    if (existantes.has(id)) {
      const meme = [...existantes].find(([, d]) => d === def);
      nid = meme ? meme[0] : String(++libre);
      renommer.set(id, nid);
      if (meme) continue;
    }
    nouvelles.push(`[^${nid}]: ${def}`);
  }
  corps = corps.replace(REF, (m, id) => (renommer.has(id) ? `[^${renommer.get(id)}]` : m));

  let debut = ls.findIndex((l) => l.trim() === "## " + patient);
  if (debut < 0) {
    if (ls.length) ls.push("");
    debut = ls.length;
    ls.push("## " + patient);
  }
  let fin = debut + 1;
  while (fin < ls.length && !/^##\s/.test(ls[fin])) fin++;
  const bloc = ls.slice(debut, fin);
  const texte = sansVidesAutour(bloc.filter((l) => !DEF.test(l)));
  const section = `### ${q.titre}\n\n${corps}`;
  const deja = texte.join("\n").includes(section);
  const defs = [...bloc.filter((l) => DEF.test(l)), ...nouvelles];
  const neuf = [...texte, ...(deja ? [] : ["", ...section.split("\n")]), ...(defs.length ? ["", ...defs] : [])];
  return [...ls.slice(0, debut), ...neuf, ...(fin < ls.length ? [""] : []), ...ls.slice(fin)].join("\n") + "\n";
}

module.exports = class LuPlugin extends Plugin {
  onload() {
    this.enCours = false;
    module.exports.instance = this;
  }

  async lu(view, ligneTitre) {
    const nom = nomSemaine(new Date());
    const file = view && view.file;
    if (!file || this.enCours) return;
    this.enCours = true;
    try {
      const { vault } = this.app;
      if (view.getMode() === "source") await view.save();
      const lf = (t) => t.replace(/\r\n/g, "\n");
      const q = extraire(lf(await vault.read(file)), ligneTitre);
      if (!q) return void new Notice("Question introuvable dans la note, rien n'a été déplacé");
      // La question est d'abord écrite dans la note Questions, puis seulement retirée de la note d'analyse
      const chemin = `${DOSSIER}/${nom}.md`;
      const patient = patientDe(file.basename);
      if (!vault.getAbstractFileByPath(DOSSIER)) await vault.createFolder(DOSSIER);
      const cible = vault.getAbstractFileByPath(chemin);
      if (cible) await vault.process(cible, (t) => inserer(lf(t), patient, q));
      else await vault.create(chemin, inserer("", patient, q));
      const ecrit = lf(await vault.adapter.read(chemin));
      if (!ecrit.includes("### " + q.titre)) return void new Notice("Écriture dans la note Questions non confirmée, la question reste ici");
      await vault.process(file, (t) => {
        const r = extraire(lf(t), ligneTitre);
        return r ? r.reste : t;
      });
      new Notice(`Question rangée dans « ${nom} »`);
    } catch (e) {
      console.error("Outils hospit, bouton Lu", e);
      new Notice("Bouton Lu : " + e.message);
    } finally {
      this.enCours = false;
    }
  }
};

module.exports._test = { nomSemaine, patientDe, questions, extraire, inserer };

  return module.exports;
})();

// ===== Bouton Effacer : retire de la note les termes de la note SCRIPT (src/effaceur.js) =====
const module_effaceur = (function () {
  const module = { exports: {} };
const { MarkdownView, Notice, Plugin } = require("obsidian");

// Efface de la note les termes listés dans la note SCRIPT (où qu'elle soit dans le coffre, Générateur d'abord), relue à chaque usage.
// Chaque passage "entre guillemets" de SCRIPT est un terme, effacé là où il se trouve dans la ligne
// (les courriers collés tiennent souvent sur une seule ligne de plusieurs milliers de caractères) :
// - X = un nombre (numéro de page « 1 / 3 »)
// - XX, XXX… au début ou à la fin du terme = un nom (« DUPONT Jean », « CAIS, Sandra ») ou sinon un mot (date, IPP)
// - XX, XXX… au milieu = un court texte jusqu'à la suite du terme (« 05/12/2026 11:08:56 » dans « Mot du XX - XX »)
// - un espace = un ou plusieurs espaces ou sauts de ligne, avec un deux-points permis avant (« Patient: »)
// Met aussi en titre Markdown niveau 3 (### Titre) les 14 intitulés médicaux ci-dessous s'ils apparaissent en tête de section (sans garder ceux qui sont vides).

const CLS = "outils-effaceur";
const SOURCE = "SCRIPT";
const NIVEAU_TITRE = "###";

const TITRES_SECTIONS = [
  "Conclusion de l'examen clinique initial",
  "Événements marquants au cours du séjour",
  "Destination du patient à la sortie",
  "Évolution au cours du séjour",
  "Traitement habituel d'entrée",
  "Entretien médical d'entrée",
  "Histoire de la maladie",
  "Planification des soins",
  "Prescription de sortie",
  "Diagnostic clinique",
  "Examen clinique",
  "Antécédents",
  "Synthèse",
  "Sortie",
];

const MAJ = "A-ZÀ-ÖØ-Þ";
const NOM = `[${MAJ}][${MAJ}'’-]+(?:\\s+[${MAJ}][${MAJ}'’-]+)*,?\\s+[${MAJ}][a-zß-öø-ÿ'’]+(?:-[${MAJ}][a-zß-öø-ÿ'’]+)?`;
const BORD = `(?:${NOM}|\\S+?)`;

const echapper = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Majuscules et minuscules indifférentes, pour le texte du terme seulement (les noms gardent les leurs)
const sansCasse = (p) => Array.from(p, (c) => {
  const bas = c.toLowerCase(), haut = c.toUpperCase();
  return bas !== haut && haut.length === 1 ? `[${bas}${haut}]` : echapper(c);
}).join("");

const normaliserComparaison = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const TITRES_PROTEGES = new Set(TITRES_SECTIONS.map(normaliserComparaison));
TITRES_PROTEGES.add("diagnostics cliniques");
TITRES_PROTEGES.add("examens cliniques");

// Construit une regex tolérante aux accents et apostrophes droits/typographiques
function motifTitre(titre) {
  const mapAccents = {
    a: "[aàâäAÀÂÄ]",
    e: "[eéèêëEÉÈÊË]",
    i: "[iîïIÎÏ]",
    o: "[oôöOÔÖ]",
    u: "[uùûüUÙÛÜ]",
    c: "[cçCÇ]",
  };
  let out = "";
  const chars = [...titre];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "'" || ch === "’") {
      out += "['’]";
    } else if (/\s/.test(ch)) {
      out += "\\s+";
    } else {
      const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (i === 0) {
        // Exige une majuscule au début du titre pour éviter les faux positifs dans les phrases courantes
        const u = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
        const accentsMaj = {
          A: "[AÀÂÄ]",
          E: "[EÉÈÊË]",
          I: "[IÎÏ]",
          O: "[OÔÖ]",
          U: "[UÙÛÜ]",
          C: "[CÇ]",
        };
        out += accentsMaj[u] || echapper(u);
      } else {
        out += mapAccents[base] || sansCasse(ch);
      }
    }
  }
  // Accepte « Diagnostic clinique » / « Diagnostics cliniques » et « Examen clinique » / « Examens cliniques »
  if (titre === "Diagnostic clinique") {
    return "Diagnostics?\\s+[Cc]liniques?";
  }
  if (titre === "Examen clinique") {
    return "Examens?\\s+[Cc]liniques?";
  }
  return out;
}

const TITRES_MOTIFS = TITRES_SECTIONS.map((titre) => ({
  titre,
  regex: new RegExp(`(?<![\\p{L}\\d])(${motifTitre(titre)})(?![\\p{L}\\d])`, "gu"),
}));

const PREP_AVANT = /(?:^|[\s(])(?:l['’]|d['’]|de|du|des|la|le|les|à|au|aux|en|sans|avec|sur|pour|par|avant|après|apres|pendant|son|sa|ses|mon|ma|mes|votre|vos|leur|leurs|un|une|aucun|aucune)\s*$/i;
const MOT_SUIVANT_PHRASE = /^(?:est|était|etait|sont|étaient|etaient|reste|demeure|montre|retrouve|retrouvait|révèle|revele|semble|paraît|parait|prévue?|prevue?|envisagée?|envisagee?|différée?|differee?|programmée?|programmee?|effectuée?|effectuee?|réalisée?|realisee?|normale?|favorable|défavorable|defavorable|compliquée?|compliquee?|simple|rapide|difficile|impossible|possible|prochaine?|tardive|précoce|precoce|retardée?|retardee?|avancée?|avancee?|annulée?|annulee?|maintenue?|suspendue?|confirmée?|confirmee?|sans|avec|à|au|aux|de|du|des|en|le|la|les|pour|vers|chez|dans|pendant|durant)\b/i;

function estFauxPositif(ligne, index, matchText, titreCanonique) {
  const avant = ligne.slice(0, index);
  const apres = ligne.slice(index + matchText.length);
  const debutDeLigne = /^\s*$/.test(avant);

  // Ne pas toucher au Markdown déjà en gras ou dans un lien [[...]]
  const nbGrasAvant = (avant.match(/\*\*/g) || []).length;
  if (nbGrasAvant % 2 === 1) return true;
  if (avant.endsWith("**") || apres.startsWith("**")) return true;
  const dernierOuvrant = avant.lastIndexOf("[[");
  const dernierFermant = avant.lastIndexOf("]]");
  if (dernierOuvrant > dernierFermant) return true;

  // Si précédé d'une préposition/article sur la même ligne (ex. « à la Sortie »), ce n'est pas un titre
  if (!debutDeLigne && PREP_AVANT.test(avant)) return true;

  // Pour les titres courts d'un ou deux mots courants en début de phrase (ex. « Sortie prévue... »),
  // exiger un contexte de titre si suivi directement d'un mot de phrase courante sans « : »
  const estCourt = titreCanonique === "Sortie" || titreCanonique === "Synthèse" || titreCanonique === "Antécédents" || titreCanonique === "Examen clinique";
  if (estCourt && !/^\s*:/.test(apres) && !/^\s*$/.test(apres)) {
    const suite = apres.trimStart();
    if (MOT_SUIVANT_PHRASE.test(suite)) return true;
  }

  return false;
}

function estLigneTitreSection(corps) {
  const m = corps.trim().match(/^#{2,6}\s+(.+)$/);
  return !!(m && TITRES_PROTEGES.has(normaliserComparaison(m[1])));
}

function formaterTitresDansLigne(corps, prefixeBloc) {
  // Trouver toutes les occurrences valides sans chevauchement (du plus long au plus court)
  const hits = [];
  for (const { titre, regex } of TITRES_MOTIFS) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(corps)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (hits.some((h) => start < h.end && end > h.start)) continue;
      if (estFauxPositif(corps, start, m[0], titre)) continue;
      const canonical =
        titre === "Diagnostic clinique" && /s\b/i.test(m[0]) ? "Diagnostics cliniques" : titre;
      hits.push({ start, end, canonical });
    }
  }

  if (!hits.length) return { lignes: [prefixeBloc + corps], count: 0, vides: 0 };

  hits.sort((a, b) => a.start - b.start);

  const morceauxTexte = [];
  let cursor = 0;
  let vides = 0;
  for (const h of hits) {
    const avant = corps.slice(cursor, h.start).trimEnd();
    if (avant) {
      morceauxTexte.push(avant);
    } else if (morceauxTexte.length > 0 && estLigneTitreSection(morceauxTexte[morceauxTexte.length - 1])) {
      // Le titre précédent n'avait aucun contenu avant le titre suivant : on ne le garde pas
      morceauxTexte.pop();
      vides++;
    }
    morceauxTexte.push(`${NIVEAU_TITRE} ${h.canonical}`);
    let apresStart = h.end;
    // Supprimer un éventuel « : » collé juste après l'intitulé
    const reste = corps.slice(apresStart);
    const mColon = reste.match(/^\s*:\s*/);
    if (mColon) apresStart += mColon[0].length;
    else {
      const mSpace = reste.match(/^\s+/);
      if (mSpace) apresStart += mSpace[0].length;
    }
    cursor = apresStart;
  }
  const fin = corps.slice(cursor).trimStart();
  if (fin) morceauxTexte.push(fin);

  // Construire les lignes avec saut de ligne vide avant chaque **Titre** (sauf en tout début de bloc)
  const lignes = [];
  let count = 0;
  for (let i = 0; i < morceauxTexte.length; i++) {
    const seg = morceauxTexte[i];
    const estTitre = estLigneTitreSection(seg);
    if (estTitre) count++;
    if (estTitre && lignes.length > 0 && lignes[lignes.length - 1] !== prefixeBloc.trimEnd()) {
      lignes.push(prefixeBloc.trimEnd());
    }
    lignes.push(prefixeBloc + seg);
  }

  return { lignes, count, vides };
}

function parserPrefixeBloc(ligne) {
  const mQuote = ligne.match(/^((?:\s*>\s*)+)(.*)$/);
  const prefixeBloc = mQuote ? mQuote[1].replace(/\s*$/, " ") : "";
  const corps = mQuote ? mQuote[2] : ligne;
  return { prefixeBloc, prefixeNorm: prefixeBloc.trimEnd(), corps };
}

function formaterTitres(texte) {
  const srcLignes = texte.split("\n");
  const outLignes = [];
  const nouveauxTitresIdx = new Set();
  let totalTitres = 0;
  let totalVides = 0;

  for (const ligne of srcLignes) {
    const { prefixeBloc, corps } = parserPrefixeBloc(ligne);

    // Ignorer les lignes de titres Markdown, tableaux, callouts [!NOTE] ou séparateurs
    if (/^\s*(?:#{1,6}\s|\||\[!|---+$)/.test(corps) || !corps.trim()) {
      outLignes.push(ligne);
      continue;
    }

    const res = formaterTitresDansLigne(corps, prefixeBloc);
    totalTitres += res.count;
    totalVides += res.vides;
    // Éviter un double saut de ligne vide avant un titre si la ligne précédente était déjà vide
    if (
      res.count > 0 &&
      res.lignes.length > 0 &&
      outLignes.length > 0 &&
      estLigneTitreSection(res.lignes[0].slice(prefixeBloc.length)) &&
      outLignes[outLignes.length - 1].trim() !== (prefixeBloc.trimEnd() || "")
    ) {
      outLignes.push(prefixeBloc.trimEnd());
    }
    for (const l of res.lignes) {
      const idx = outLignes.push(l) - 1;
      if (res.count > 0 && estLigneTitreSection(l.slice(prefixeBloc.length))) {
        nouveauxTitresIdx.add(idx);
      }
    }
  }

  // Supprimer les titres de section qui n'ont aucun contenu après eux
  const supprimes = new Set();
  for (let i = outLignes.length - 1; i >= 0; i--) {
    const { prefixeNorm, corps } = parserPrefixeBloc(outLignes[i]);
    if (!estLigneTitreSection(corps)) continue;

    let j = i + 1;
    let estVide = true;
    while (j < outLignes.length) {
      if (supprimes.has(j)) { j++; continue; }
      const suiv = parserPrefixeBloc(outLignes[j]);
      if (suiv.prefixeNorm !== prefixeNorm) {
        // On sort du bloc (ex. fin du callout > ) : rien dans ce bloc après le titre
        estVide = true;
        break;
      }
      if (!suiv.corps.trim()) { j++; continue; }
      if (estLigneTitreSection(suiv.corps) || /^\s*#{1,6}\s/.test(suiv.corps)) {
        estVide = true;
        break;
      }
      estVide = false;
      break;
    }

    if (estVide) {
      supprimes.add(i);
      totalVides++;
      if (nouveauxTitresIdx.has(i)) totalTitres--;
    }
  }

  // Reconstruire sans les titres supprimés ni les lignes vides orphelines/doublées
  const nettoyees = [];
  let supprimePrefixe = null;
  for (let i = 0; i < outLignes.length; i++) {
    if (supprimes.has(i)) {
      supprimePrefixe = parserPrefixeBloc(outLignes[i]).prefixeNorm;
      continue;
    }
    const cur = outLignes[i];
    const { prefixeNorm, corps } = parserPrefixeBloc(cur);
    const estLigneVide = !corps.trim();

    if (estLigneVide) {
      if (nettoyees.length === 0) continue;
      const prev = parserPrefixeBloc(nettoyees[nettoyees.length - 1]);
      if (!prev.corps.trim() && prev.prefixeNorm === prefixeNorm) continue;
      if (supprimePrefixe === prefixeNorm && /^\s*\[!/.test(prev.corps)) continue;
      if (!prev.corps.trim() && prev.prefixeNorm && prev.prefixeNorm !== prefixeNorm) {
        nettoyees.pop();
      }
      nettoyees.push(cur);
      continue;
    }

    if (supprimePrefixe !== null && nettoyees.length > 0) {
      const prev = parserPrefixeBloc(nettoyees[nettoyees.length - 1]);
      const avantPrev = nettoyees.length > 1 ? parserPrefixeBloc(nettoyees[nettoyees.length - 2]) : null;
      const videOrpheline =
        !prev.corps.trim() &&
        prev.prefixeNorm === supprimePrefixe &&
        (prev.prefixeNorm !== prefixeNorm || !avantPrev || /^\s*\[!/.test(avantPrev.corps));
      if (videOrpheline) nettoyees.pop();
    }
    supprimePrefixe = null;
    nettoyees.push(cur);
  }
  while (nettoyees.length > 0 && !parserPrefixeBloc(nettoyees[nettoyees.length - 1]).corps.trim()) {
    nettoyees.pop();
  }

  const resultat = nettoyees.join("\n").replace(/\n{3,}/g, "\n\n");
  return { texte: resultat, totalTitres: Math.max(0, totalTitres), totalVides };
}

// souple : terme entier, sans tenir compte de la casse, « né » valant aussi « née NOMDENAISSANCE »
function construireRegex(terme, souple) {
  const brut = terme.trim();
  // « Service: XX » (ou « Service : XX ») : efface toute la mention jusqu'en fin de ligne sans toucher à « service de ... » en prose
  if (/^Service\s*:\s*X+$/i.test(brut)) {
    return new RegExp("(?<![\\p{L}\\d])Service\\s*:[^\\n]*", "gu");
  }
  // « Unité X » : exige la majuscule pour ne pas effacer « unité de soins » en prose
  if (/^Unité\s+X+$/.test(brut)) {
    return new RegExp("(?<![\\p{L}\\d])Unité\\s*:?\\s*\\d+[A-Za-z0-9-]*(?![\\p{L}\\d])", "gu");
  }
  const parties = brut.split(/(X+|\s+)/).filter((p) => p !== "");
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
// Les 14 intitulés médicaux protégés ne sont jamais effacés isolément par morceaux().
const REGEX_TITRES_PROTEGES = new RegExp(
  TITRES_SECTIONS.map((t) =>
    t === "Diagnostic clinique"
      ? "Diagnostics?\\s+cliniques?"
      : t === "Examen clinique"
        ? "Examens?\\s+cliniques?"
        : motifTitre(t)
  ).join("|"),
  "giu"
);

function morceaux(texte, terme, compter) {
  // Retirer les 14 intitulés protégés avant de découper en morceaux (le terme entier a déjà été testé avant),
  // afin qu'un sous-morceau comme « Evénements marquants au cours du » ne soit jamais effacé non plus.
  const segmentsSansTitres = terme
    .replace(REGEX_TITRES_PROTEGES, " |TITRE| ")
    .split("|TITRE|");
  const blocs = [];
  for (const seg of segmentsSansTitres) {
    for (const b of seg.trim().split(/\s*\bX+\b\s*/)) {
      const propre = b.replace(/^[\s,:-]+|[\s,:-]+$/g, "");
      if (propre) blocs.push(propre);
    }
  }
  const min = 3;
  for (const bloc of blocs) {
    const mots = bloc.split(/\s+/);
    for (let passe = 0, change = true; passe < 5 && change; passe++) {
      change = false;
      for (let i = 0; i + min <= mots.length; ) {
        let pris = 0;
        for (let j = mots.length; j >= i + min && /^\p{Lu}/u.test(mots[i]); j--) {
          const candidat = mots.slice(i, j).join(" ");
          if (TITRES_PROTEGES.has(normaliserComparaison(candidat))) continue;
          const re = construireRegex(candidat);
          if (re.test(texte)) {
            texte = texte.replace(construireRegex(candidat), () => { compter(); return " "; });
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

const REGEX_IMPORT_MOTS = /Lors de l['’]import des mots d['’]évolution dans la synthèse,\s*souhaitez-vous les afficher avec la date\s*\/(?:\s*(?:oui|non))?\s*i?ntervenant(?:\s*(?:oui|non))?/gi;
const REGEX_PASSAGE_URGENCES = /Voulez-vous\s+récupérer\s+les\s+informations\s+issues\s+du\s+passage\s+aux\s+Urgences(?:\s*\([^)]*\))?\s*\??(?:\s*(?:oui|non))?/gi;
const REGEX_MOT_DU = new RegExp(
  `^(Mot\\s+du\\s+\\d{2}\\/\\d{2}\\/\\d{2,4}(?:\\s+\\d{2}:\\d{2}(?::\\d{2})?)?(?:\\s*-\\s*(?:${NOM}|[^\\n]+(?=$)))?)`
);

function nettoyerChampsEtTitresVides(texte) {
  let suppr = 0;
  // Bandeau « Voulez-vous récupérer les informations issues du passage aux Urgences ... »
  texte = texte.replace(REGEX_PASSAGE_URGENCES, () => {
    suppr++;
    return " ";
  });
  // Consigne d'import des mots d'évolution (multi-ligne selon la mise en page PDF)
  texte = texte.replace(REGEX_IMPORT_MOTS, () => {
    suppr++;
    return " ";
  });
  // Champs de mesures sans valeur (« Poids : kg », « Taille cm », « IMC kg/m2 »)
  texte = texte.replace(/\b(?:Poids\s*:?\s*kg|Taille\s*:?\s*cm|IMC\s*:?\s*kg\/m[2²])\b/gi, () => {
    suppr++;
    return " ";
  });
  // Champs vides de la ligne Entrée / Sortie / Médecin référent
  texte = texte.replace(/^((?:\s*>\s*)*Entrée\b[^\n]*)$/gm, (ligne) => {
    let mod = ligne.replace(/\s+\bSortie\b(?=\s*(?:\bMédecin\s+référent\b|$))/g, () => {
      suppr++;
      return "";
    });
    mod = mod.replace(/\s+\bMédecin\s+référent\s*:?\s*$/g, () => {
      suppr++;
      return "";
    });
    return mod;
  });
  // Titres Markdown vides (#, ##, ###…) laissés après effacement
  const lignes = texte.split("\n").filter((l) => {
    const { corps } = parserPrefixeBloc(l);
    if (/^\s*#{1,6}\s*$/.test(corps)) {
      suppr++;
      return false;
    }
    return true;
  });
  return { texte: lignes.join("\n"), suppr };
}

function fusionnerTableauxAntecedents(texte) {
  const ls = texte.split("\n");
  const blocs = [];
  let i = 0;
  while (i < ls.length) {
    const { corps } = parserPrefixeBloc(ls[i]);
    if (!/^\|\s*Date\s*\|\s*Type\s*\|\s*Antécédent\b/i.test(corps.trim())) {
      blocs.push(ls[i]);
      i++;
      continue;
    }
    const lignesTableau = [ls[i]];
    i++;
    while (i < ls.length) {
      const c = parserPrefixeBloc(ls[i]).corps.trim();
      if (/^\|/.test(c)) {
        lignesTableau.push(ls[i]);
        i++;
        continue;
      }
      // Regarder par-dessus des lignes vides s'il y a un autre tableau d'antécédents juste après (saut de page)
      let k = i;
      while (k < ls.length && !parserPrefixeBloc(ls[k]).corps.trim()) k++;
      if (k < ls.length && /^\|\s*Date\s*\|\s*Type\s*\|\s*Antécédent\b/i.test(parserPrefixeBloc(ls[k]).corps.trim())) {
        i = k + 1;
        // Ignorer l'en-tête et le séparateur du tableau suivant
        if (i < ls.length && /^\|\s*[-:\s|]+\|\s*$/.test(parserPrefixeBloc(ls[i]).corps.trim())) i++;
        continue;
      }
      break;
    }

    const parsed = lignesTableau.map((l) => {
      const { prefixeBloc, corps: c } = parserPrefixeBloc(l);
      let cells = c.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((x) => x.trim());
      const isSep = /^\|\s*[-:\s|]+\|\s*$/.test(c.trim());
      if (!isSep && /^(?:MED|CHIR|FAM|ALL|GYN|OBST|TOX|BIO|PSY|AUTRE)$/.test(cells[0] || "")) {
        cells = ["", ...cells];
      }
      return { prefixeBloc, cells, isSep };
    });
    const maxCols = Math.max(...parsed.map((r) => r.cells.length));
    if (parsed.length > 0 && parsed[0].cells.length < maxCols && maxCols === 4) {
      parsed[0].cells = ["Date", "Type", "Antécédent", "Commentaire"];
    }
    for (const r of parsed) {
      while (r.cells.length < maxCols) r.cells.push(r.isSep ? "---" : "");
      if (r.isSep) r.cells = r.cells.map(() => "---");
      blocs.push(`${r.prefixeBloc}| ${r.cells.join(" | ")} |`);
    }
  }
  return blocs.join("\n");
}

function supprimerRubriquesVides(lignes) {
  const estRubriqueVideable = (corps) =>
    /^\s*\*\*(?:Habitudes?\s+de\s+vie|Motif\s+d['’]entr[eé]e)\*\*\s*:?\s*$/i.test(corps);
  const aSupprimer = new Set();
  for (let i = 0; i < lignes.length; i++) {
    const { prefixeNorm, corps } = parserPrefixeBloc(lignes[i]);
    if (!estRubriqueVideable(corps)) continue;
    let j = i + 1;
    let vide = true;
    while (j < lignes.length) {
      const suiv = parserPrefixeBloc(lignes[j]);
      if (suiv.prefixeNorm !== prefixeNorm) break;
      const t = suiv.corps.trim();
      if (!t) { j++; continue; }
      if (/^(?:#{1,6}\s|\*\*(?:Motif\s+d['’]entr[eé]e|Habitudes?\s+de\s+vie|Poids|Mot\s+du)\b)/.test(t)) break;
      vide = false;
      break;
    }
    if (vide) aSupprimer.add(i);
  }
  if (!aSupprimer.size) return lignes;
  const out = [];
  for (let i = 0; i < lignes.length; i++) {
    if (aSupprimer.has(i)) continue;
    const cur = lignes[i];
    const { prefixeNorm, corps } = parserPrefixeBloc(cur);
    if (!corps.trim() && out.length > 0) {
      const prev = parserPrefixeBloc(out[out.length - 1]);
      if (!prev.corps.trim() && prev.prefixeNorm === prefixeNorm) continue;
    }
    out.push(cur);
  }
  return out;
}

function mettreRubriquesEnGras(texte) {
  const lignes = supprimerRubriquesVides(texte.split("\n").map((ligne) => {
    const { prefixeBloc, corps } = parserPrefixeBloc(ligne);
    if (!corps.trim() || /^\s*(?:#{1,6}\s|\||\[!|---+$)/.test(corps)) return ligne;

    let out = corps;
    if (!/^\s*\*\*/.test(out)) {
      out = out
        .replace(/^(\s*)(Motif\s+d['’]entr[eé]e)\b/i, "$1**$2**")
        .replace(/^(\s*)(Habitudes?\s+de\s+vie)\b/i, "$1**$2**")
        .replace(REGEX_MOT_DU, "**$1**");
    }
    // Poids suivi d'une valeur (majuscule exigée pour éviter « perte de poids de 5 kg »)
    out = out.replace(/(?<!\*)\bPoids(?=\s*:?\s*\d)/g, "**Poids**");
    return prefixeBloc + out;
  }));

  // Aérer autour des rubriques de l'entretien médical d'entrée (ligne vide après Entretien, avant Motif et avant Habitude de vie)
  const espacees = [];
  for (let i = 0; i < lignes.length; i++) {
    const ligne = lignes[i];
    const { prefixeBloc, prefixeNorm, corps } = parserPrefixeBloc(ligne);
    const estRubriqueAvantVide = /^\s*\*\*(?:Motif\s+d['’]entr[eé]e|Habitudes?\s+de\s+vie)\*\*/i.test(corps);
    if (estRubriqueAvantVide && espacees.length > 0) {
      const prev = parserPrefixeBloc(espacees[espacees.length - 1]);
      if (prev.corps.trim() && prev.prefixeNorm === prefixeNorm) {
        espacees.push(prefixeNorm);
      }
    }
    espacees.push(ligne);
    const estEntretien = /^#{2,6}\s+Entretien\s+médical\s+d['’]entrée\s*$/i.test(corps.trim());
    if (estEntretien && i + 1 < lignes.length) {
      const suiv = parserPrefixeBloc(lignes[i + 1]);
      if (suiv.corps.trim() && suiv.prefixeNorm === prefixeNorm) {
        espacees.push(prefixeBloc.trimEnd());
      }
    }
  }
  return espacees.join("\n").replace(/\n{3,}/g, "\n\n");
}

function nettoyerCorpsPlanification(lignesSection) {
  const estTableauVideOuNon = (bloc) => {
    const dataRows = bloc.filter((c) => !/^\|\s*[-:\s|]+\|\s*$/.test(c));
    return dataRows.every((row) =>
      row
        .replace(/^\||\|$/g, "")
        .split("|")
        .every((cell) => {
          const v = cell.trim();
          return !v || /^(?:oui|non)\.?$/i.test(v);
        })
    );
  };

  const out = [];
  for (let k = 0; k < lignesSection.length; k++) {
    const { corps } = parserPrefixeBloc(lignesSection[k]);
    const t = corps.trim();
    if (!t) {
      out.push(lignesSection[k]);
      continue;
    }
    if (/^\s*\|/.test(t)) {
      const debut = k;
      const bloc = [t];
      while (k + 1 < lignesSection.length && /^\s*\|/.test(parserPrefixeBloc(lignesSection[k + 1]).corps.trim())) {
        k++;
        bloc.push(parserPrefixeBloc(lignesSection[k]).corps.trim());
      }
      if (!estTableauVideOuNon(bloc)) {
        for (let m = debut; m <= k; m++) out.push(lignesSection[m]);
      }
      continue;
    }
    if (/^(?:oui|non)\.?$/i.test(t)) continue;
    if (/^[-•*]\s*$/.test(t)) continue;
    if (/^(?:[-•*]\s*)?(?:Rendez-vous\s+du\s+patient|Autre|Consignes)\s*:?$/i.test(t)) continue;
    out.push(lignesSection[k]);
  }
  return out;
}

function supprimerSectionsInutiles(texte) {
  const ls = texte.split("\n");
  const resultat = [];
  let suppr = 0;

  for (let i = 0; i < ls.length; i++) {
    const { prefixeNorm, corps } = parserPrefixeBloc(ls[i]);
    const titre = corps.trim();
    const estEvenements = /^#{2,6}\s+[ÉéEe]v[eéè]nements\s+marquants\s+au\s+cours\s+du\s+s[eé]jour\s*$/i.test(titre);
    const estPlanif = /^#{2,6}\s+Planification\s+des\s+soins\s*$/i.test(titre);
    if (!estEvenements && !estPlanif) {
      resultat.push(ls[i]);
      continue;
    }

    let j = i + 1;
    while (j < ls.length) {
      const suiv = parserPrefixeBloc(ls[j]);
      if (suiv.prefixeNorm !== prefixeNorm) break;
      if (/^\s*#{1,6}\s/.test(suiv.corps)) break;
      j++;
    }

    if (estEvenements) {
      suppr++;
      i = j - 1;
      continue;
    }

    const sectionNettoyee = nettoyerCorpsPlanification(ls.slice(i + 1, j));
    const nonVides = sectionNettoyee.filter((l) => parserPrefixeBloc(l).corps.trim());
    if (nonVides.length === 0) {
      suppr++;
      i = j - 1;
      continue;
    }

    resultat.push(ls[i], ...sectionNettoyee);
    if (sectionNettoyee.length !== j - (i + 1)) suppr++;
    i = j - 1;
  }

  if (!suppr) return { texte, suppr: 0 };

  const out = [];
  for (let i = 0; i < resultat.length; i++) {
    const cur = resultat[i];
    const { prefixeNorm, corps } = parserPrefixeBloc(cur);
    if (!corps.trim()) {
      if (out.length === 0) continue;
      const prev = parserPrefixeBloc(out[out.length - 1]);
      if (!prev.corps.trim() && prev.prefixeNorm === prefixeNorm) continue;
    }
    out.push(cur);
  }
  while (out.length > 0 && !parserPrefixeBloc(out[out.length - 1]).corps.trim()) {
    out.pop();
  }
  return { texte: out.join("\n").replace(/\n{3,}/g, "\n\n"), suppr };
}

function effacer(texte, termes) {
  let total = 0;
  for (const t of termes) texte = texte.replace(construireRegex(t, true), () => { total++; return " "; });
  for (const t of termes) texte = morceaux(texte, t, () => total++);
  const nettoye = nettoyerChampsEtTitresVides(texte);
  texte = nettoye.texte;
  total += nettoye.suppr;
  if (total) texte = texte.replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+|[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  const misEnForme = formaterTitres(texte);
  const sansInutiles = supprimerSectionsInutiles(misEnForme.texte);
  const fusionne = fusionnerTableauxAntecedents(sansInutiles.texte);
  return {
    texte: mettreRubriquesEnGras(fusionne),
    total,
    totalTitres: misEnForme.totalTitres,
    totalVides: misEnForme.totalVides + sansInutiles.suppr,
  };
}

module.exports = class EffaceurPlugin extends Plugin {
  onload() {
    // Bouton en haut à droite de chaque note
    const addAll = () =>
      this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.containerEl.querySelector("." + CLS)) return;
        view.addAction("eraser", "Effacer les termes de SCRIPT et formater les titres", () => this.effacerNote(view)).addClass(CLS);
      });
    this.app.workspace.onLayoutReady(addAll);
    this.registerEvent(this.app.workspace.on("layout-change", addAll));

    this.addCommand({
      id: "effacer-termes",
      name: "Effacer les termes de SCRIPT et formater les titres (sélection ou note entière)",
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
    return lireTermes(this.app);
  }

  async effacerNote(view) {
    const termes = await this.termes();
    if (!termes) { new Notice("Note SCRIPT introuvable dans le coffre"); return; }
    let total = 0;
    let totalTitres = 0;
    let totalVides = 0;
    // Sélection en mode édition : seulement la sélection
    if (view.getMode() === "source" && view.editor.somethingSelected()) {
      const r = effacer(view.editor.getSelection(), termes);
      total = r.total;
      totalTitres = r.totalTitres;
      totalVides = r.totalVides;
      if (total || totalTitres || totalVides) view.editor.replaceSelection(r.texte);
    } else if (view.file) {
      // Note entière par le fichier : l'éditeur caché du mode lecture peut être périmé
      await this.app.vault.process(view.file, (data) => {
        const r = effacer(data, termes);
        total = r.total;
        totalTitres = r.totalTitres;
        totalVides = r.totalVides;
        return r.texte;
      });
    }
    const parties = [`${total} passage(s) effacé(s)`];
    if (totalTitres) parties.push(`${totalTitres} titre(s) mis en forme`);
    if (totalVides) parties.push(`${totalVides} titre(s) vide(s) retiré(s)`);
    new Notice(parties.join(", "));
  }
};

async function lireTermes(app) {
  const notes = app.vault.getMarkdownFiles().filter((n) => n.basename === SOURCE);
  const f = notes.find((n) => n.path.startsWith("Générateur/")) || notes[0];
  if (!f) return null;
  return [...(await app.vault.read(f)).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

module.exports._test = { effacer, formaterTitres, lireTermes };

  return module.exports;
})();

// ===== PDF vers Markdown : bouton sur les PDF ouverts, clic droit et commande (src/pdfmd.js) =====
const module_pdfmd = (function () {
  const module = { exports: {} };
const {
  ItemView,
  Notice,
  Plugin,
  TFile,
  loadPdfJs,
  normalizePath,
  setIcon,
} = require("obsidian");

// Convertit localement un PDF texte en note Markdown (bouton dans la visionneuse PDF, clic droit et commande).
// Zéro appel réseau : utilise uniquement PDF.js embarqué dans Obsidian (loadPdfJs).

const CLS = "outils-pdfmd";
const CLS_FHR = "outils-fhr";

const DEFAULTS = {
  outputFolder: "",
  openAfterConvert: true,
  conflictMode: "increment",
  cleanHeadersFooters: true,
  detectHeadings: true,
  detectTables: true,
  preserveLineBreaks: true,
  includePageSeparators: false,
  embedPdfLink: false,
};

function detectFontStyle(fontName, styles) {
  const family = (styles && fontName && styles[fontName] && styles[fontName].fontFamily) || "";
  const combined = `${fontName || ""} ${family}`;
  return {
    bold: /bold|black|heavy|semibold|demibold/i.test(combined),
    italic: /italic|oblique/i.test(combined),
  };
}

function groupItemsIntoLines(items, styles) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const normalized = [];
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const str = item.str.replace(/\u00A0/g, " ");
    if (!str.trim() && !item.hasEOL) continue;

    const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 12, 0, 0];
    const x = Number.isFinite(tr[4]) ? tr[4] : 0;
    const y = Number.isFinite(tr[5]) ? tr[5] : 0;
    const rawSize = Math.hypot(tr[2] || 0, tr[3] || 0);
    const fontSize = rawSize > 0.5 ? rawSize : (Number.isFinite(item.height) && item.height > 0.5 ? item.height : 12);
    const width = Number.isFinite(item.width) && item.width >= 0 ? item.width : str.length * fontSize * 0.5;
    const style = detectFontStyle(item.fontName, styles);

    if (str.trim()) {
      normalized.push({
        str,
        x,
        y,
        width,
        fontSize,
        bold: style.bold,
        italic: style.italic,
      });
    }
  }

  normalized.sort((a, b) => {
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.4)) {
      return yDiff;
    }
    return a.x - b.x;
  });

  const lines = [];
  for (const item of normalized) {
    const lastLine = lines[lines.length - 1];
    const tolerance = lastLine ? Math.max(2, Math.min(lastLine.fontSize, item.fontSize) * 0.45) : 0;

    if (lastLine && Math.abs(item.y - lastLine.y) <= tolerance) {
      lastLine.items.push(item);
      lastLine.fontSize = Math.max(lastLine.fontSize, item.fontSize);
    } else {
      lines.push({
        y: item.y,
        x: item.x,
        fontSize: item.fontSize,
        items: [item],
      });
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.x = line.items[0].x;
    let maxWeight = 0;
    let repSize = line.fontSize;
    const sizeCounts = new Map();
    for (const it of line.items) {
      const len = it.str.trim().length;
      if (!len) continue;
      const rounded = Math.round(it.fontSize * 2) / 2;
      const next = (sizeCounts.get(rounded) || 0) + len;
      sizeCounts.set(rounded, next);
      if (next > maxWeight) {
        maxWeight = next;
        repSize = rounded;
      }
    }
    line.fontSize = repSize;
  }

  return lines;
}

function buildLineContent(line) {
  const items = line.items;
  if (!items.length) {
    return { text: "", styledText: "", segments: [], allBold: false };
  }

  const segments = [];
  let curSegX = items[0].x;
  let curSegParts = [];

  const runs = [];
  let nonSpaceChars = 0;
  let boldChars = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const prev = i > 0 ? items[i - 1] : null;
    const trimmedLen = it.str.trim().length;
    nonSpaceChars += trimmedLen;
    if (it.bold) boldChars += trimmedLen;

    let needsSpace = false;
    let isColBreak = false;

    if (prev) {
      const prevEnd = prev.x + prev.width;
      const gap = it.x - prevEnd;
      const colThreshold = Math.max(12, line.fontSize * 1.35);
      const spaceThreshold = Math.max(1.5, line.fontSize * 0.16);

      if (gap > colThreshold) {
        isColBreak = true;
        needsSpace = true;
      } else if (gap > spaceThreshold && !/\s$/.test(prev.str) && !/^\s/.test(it.str)) {
        needsSpace = true;
      }
    }

    if (isColBreak) {
      const segText = curSegParts.join("").replace(/\s+/g, " ").trim();
      if (segText) {
        segments.push({ x: curSegX, text: segText });
      }
      curSegX = it.x;
      curSegParts = [it.str];
    } else {
      if (needsSpace) curSegParts.push(" ");
      curSegParts.push(it.str);
    }

    const pieceText = (needsSpace ? " " : "") + it.str;
    const lastRun = runs[runs.length - 1];
    if (lastRun && lastRun.bold === it.bold && lastRun.italic === it.italic) {
      lastRun.text += pieceText;
    } else {
      runs.push({ text: pieceText, bold: it.bold, italic: it.italic });
    }
  }

  const lastSegText = curSegParts.join("").replace(/\s+/g, " ").trim();
  if (lastSegText) {
    segments.push({ x: curSegX, text: lastSegText });
  }

  const text = segments.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
  const allBold = nonSpaceChars > 0 && boldChars / nonSpaceChars >= 0.85;

  let styledText = "";
  for (const r of runs) {
    const raw = r.text;
    const leadMatch = raw.match(/^\s*/);
    const trailMatch = raw.match(/\s*$/);
    const lead = leadMatch ? leadMatch[0] : "";
    const trail = trailMatch ? trailMatch[0] : "";
    const core = raw.trim();
    if (!core) {
      styledText += raw;
      continue;
    }
    const hasWord = /[\p{L}\p{N}]/u.test(core);
    if (!hasWord || (r.bold && allBold && !r.italic)) {
      styledText += raw;
    } else if (r.bold && r.italic) {
      styledText += `${lead}***${core}***${trail}`;
    } else if (r.bold) {
      styledText += `${lead}**${core}**${trail}`;
    } else if (r.italic) {
      styledText += `${lead}*${core}*${trail}`;
    } else {
      styledText += raw;
    }
  }
  styledText = styledText.replace(/\s+/g, " ").trim();

  return { text, styledText, segments, allBold };
}

function computeBodyFontSize(pagesLines) {
  const counts = new Map();
  for (const lines of pagesLines) {
    for (const line of lines) {
      const len = line.text.length;
      if (len < 3) continue;
      const rounded = Math.round(line.fontSize * 2) / 2;
      counts.set(rounded, (counts.get(rounded) || 0) + len);
    }
  }
  let bestSize = 12;
  let bestCount = -1;
  for (const [size, count] of counts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestSize = size;
    }
  }
  return bestSize;
}

function isPageNumberLine(text) {
  const t = text.trim();
  return (
    /^(?:page\s*)?\d{1,4}(?:\s*(?:\/|sur|of)\s*\d{1,4})?$/i.test(t) ||
    /^[-–—]\s*\d{1,4}\s*[-–—]$/.test(t)
  );
}

function stripHeadersAndFooters(pagesLines) {
  const pageCount = pagesLines.length;
  if (pageCount < 2) return;

  const topFreq = new Map();
  const bottomFreq = new Map();
  const normalizeEdge = (s) => s.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toLowerCase();

  if (pageCount >= 3) {
    for (const lines of pagesLines) {
      const seenTop = new Set();
      for (const l of lines.slice(0, 2)) {
        if (l.text.length > 0 && l.text.length <= 120) {
          const key = normalizeEdge(l.text);
          if (!seenTop.has(key)) {
            seenTop.add(key);
            topFreq.set(key, (topFreq.get(key) || 0) + 1);
          }
        }
      }
      const seenBottom = new Set();
      for (const l of lines.slice(-2)) {
        if (l.text.length > 0 && l.text.length <= 120) {
          const key = normalizeEdge(l.text);
          if (!seenBottom.has(key)) {
            seenBottom.add(key);
            bottomFreq.set(key, (bottomFreq.get(key) || 0) + 1);
          }
        }
      }
    }
  }

  const threshold = Math.max(3, Math.ceil(pageCount * 0.6));

  for (let p = 0; p < pagesLines.length; p++) {
    const lines = pagesLines[p];
    if (lines.length === 0) continue;

    let startIdx = 0;
    while (startIdx < lines.length && startIdx < 2) {
      const t = lines[startIdx].text;
      const key = normalizeEdge(t);
      if (isPageNumberLine(t) || (pageCount >= 3 && (topFreq.get(key) || 0) >= threshold)) {
        startIdx++;
      } else {
        break;
      }
    }

    let endIdx = lines.length;
    let checkedBottom = 0;
    while (endIdx > startIdx && checkedBottom < 2) {
      const t = lines[endIdx - 1].text;
      const key = normalizeEdge(t);
      if (isPageNumberLine(t) || (pageCount >= 3 && (bottomFreq.get(key) || 0) >= threshold)) {
        endIdx--;
        checkedBottom++;
      } else {
        break;
      }
    }

    pagesLines[p] = lines.slice(startIdx, endIdx);
  }
}

const TYPE_ATCD = /^(?:MED|CHIR|FAM|ALL|GYN|OBST|TOX|BIO|PSY|AUTRE)$/;
const TITRES_SECTIONS_PDF = /^(?:Antécédents|Traitement\s+habituel|Entretien\s+médical|Histoire\s+de\s+la\s+maladie|Examens?\s+cliniques?|Conclusion\s+de\s+l['’]examen|Évolution|Evolution|Synthèse|Sortie|Diagnostics?\s+cliniques?|Destination|Planification|Prescription\s+de\s+sortie)/i;

function estLigneAtcd(line) {
  return line && line.segments.length >= 2 && line.segments.slice(0, 2).some((s) => TYPE_ATCD.test(s.text.trim()));
}

function tryParseTable(lines, startIndex, bodySize, detectHeadings) {
  if (startIndex >= lines.length || lines[startIndex].segments.length < 2) {
    return null;
  }

  const atcdDepart = estLigneAtcd(lines[startIndex]);
  const blockStartFontSize = lines[startIndex].fontSize;
  let minRowLeftX = lines[startIndex].segments[0].x;
  let endIndex = startIndex + 1;

  while (endIndex < lines.length) {
    const line = lines[endIndex];
    const yGap = lines[endIndex - 1].y - line.y;
    if (line.segments.length >= 2) {
      if (yGap > line.fontSize * 3.2) break;
      if (line.segments[0].x < minRowLeftX) minRowLeftX = line.segments[0].x;
      endIndex++;
      continue;
    }
    // Ligne à 1 seul segment : suite d'une cellule multi-lignes si alignée à droite de la 1re colonne
    if (
      yGap > 0 &&
      yGap <= line.fontSize * 5.0 &&
      !TITRES_SECTIONS_PDF.test(line.text) &&
      line.fontSize <= blockStartFontSize * 1.15 &&
      line.x > minRowLeftX + line.fontSize * 1.2
    ) {
      endIndex++;
      continue;
    }
    break;
  }

  // Retirer d'éventuelles lignes à 1 segment en fin de bloc qui ne suivent pas une ligne multi-colonnes valide
  const block = lines.slice(startIndex, endIndex);
  const multiRows = block.filter((r) => r.segments.length >= 2);
  if (multiRows.length < (atcdDepart ? 1 : 2)) return null;

  const colAnchors = [];
  const allXs = [];
  for (const row of multiRows) {
    for (const seg of row.segments) {
      allXs.push(seg.x);
    }
  }
  allXs.sort((a, b) => a - b);

  const clusterTol = Math.max(16, block[0].fontSize * 1.5);
  for (const x of allXs) {
    const last = colAnchors[colAnchors.length - 1];
    if (last === undefined || Math.abs(x - last) > clusterTol) {
      colAnchors.push(x);
    }
  }

  if (colAnchors.length < 2 || colAnchors.length > 10) return null;

  const estValeurFormulaire = (t) =>
    /\b\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4})\b/.test(t) ||
    /\b\d{1,2}:\d{2}\b/.test(t) ||
    /\b\d+(?:[.,]\d+)?\s*(?:kg|cm|mm|mg|g|ml|l|µmol|mmol|ui|%)\b/i.test(t) ||
    /^\d+$/.test(t.trim());

  let maxDist = 0;
  const matrix = [];
  for (let rIdx = 0; rIdx < block.length; rIdx++) {
    const row = block[rIdx];
    if (row.segments.length === 1 && matrix.length > 0) {
      const seg = row.segments[0];
      let bestCol = colAnchors.length - 1;
      let bestDist = Infinity;
      for (let c = 1; c < colAnchors.length; c++) {
        const dist = Math.abs(seg.x - colAnchors[c]);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      const cleanCell = seg.text.replace(/\|/g, "\\|").trim();
      const prevRow = matrix[matrix.length - 1];
      const cur = prevRow[bestCol];
      const yGap = rIdx > 0 ? block[rIdx - 1].y - row.y : 0;
      const sautParagraphe = yGap > row.fontSize * 1.7;
      if (!cur) {
        prevRow[bestCol] = cleanCell;
      } else if (/^[-•●]\s/.test(cleanCell) || sautParagraphe) {
        prevRow[bestCol] = `${cur}<br>${cleanCell}`;
      } else if (/\($/.test(cur)) {
        prevRow[bestCol] = `${cur}${cleanCell}`;
      } else {
        prevRow[bestCol] = `${cur} ${cleanCell}`;
      }
      continue;
    }

    const cells = new Array(colAnchors.length).fill("");
    for (const seg of row.segments) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < colAnchors.length; c++) {
        const dist = Math.abs(seg.x - colAnchors[c]);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      if (bestDist > maxDist) maxDist = bestDist;
      const cleanCell = seg.text.replace(/\|/g, "\\|").trim();
      cells[bestCol] = cells[bestCol] ? `${cells[bestCol]} ${cleanCell}` : cleanCell;
    }
    matrix.push(cells);
  }

  // Tableau d'antécédents (Date | Type | Antécédent) : garder toujours les 3 colonnes et un en-tête propre
  const nbAtcd = matrix.filter((r) => TYPE_ATCD.test(r[0]) || (r.length >= 2 && TYPE_ATCD.test(r[1]))).length;
  const estTableauAtcd = nbAtcd > 0 && nbAtcd >= Math.ceil(matrix.length * 0.5);

  // Éviter de transformer une grille de formulaire (ex. Entrée / Sortie / Médecin référent + Unité / Responsable)
  // avec cases vides en faux tableau à colonnes décalées
  if (matrix.length === 2 && !estTableauAtcd) {
    const segs0 = multiRows[0].segments;
    const row0HasValue = segs0.some((s, idx) => idx > 0 && estValeurFormulaire(s.text));
    const melangeValeursEtLibelles =
      row0HasValue &&
      segs0.some((s, idx) => idx > 0 && !estValeurFormulaire(s.text));
    const entetesIncomplets = row0HasValue && segs0.length < colAnchors.length;
    const paireCleValeur = colAnchors.length === 2 && segs0.length === 2 && estValeurFormulaire(segs0[1].text);
    const colonnesDecalees = colAnchors.length >= 3 && maxDist > block[0].fontSize * 1.1;
    if (melangeValeursEtLibelles || entetesIncomplets || paireCleValeur || colonnesDecalees) {
      return null;
    }
  }

  let finalMatrix = matrix;
  let colCount = colAnchors.length;
  if (estTableauAtcd) {
    const typeEnCol0 =
      matrix.some((r) => TYPE_ATCD.test(r[0])) &&
      matrix.every((r) => !r[0] || TYPE_ATCD.test(r[0]));
    if (typeEnCol0 && colCount <= 3) {
      finalMatrix = matrix.map((r) => ["", ...r]);
      colCount++;
    }
    const dejaEntete = /^date$/i.test(finalMatrix[0][0]) && /^type$/i.test(finalMatrix[0][1] || "");
    if (!dejaEntete && colCount === 3) {
      finalMatrix = [["Date", "Type", "Antécédent"], ...finalMatrix];
    } else if (!dejaEntete && colCount === 4) {
      finalMatrix = [["Date", "Type", "Antécédent", "Commentaire"], ...finalMatrix];
    }
  }

  const escapeRow = (cells) => `| ${cells.join(" | ")} |`;
  const sepRow = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const out = [escapeRow(finalMatrix[0]), sepRow, ...finalMatrix.slice(1).map(escapeRow)].join("\n");

  return { markdown: out, nextIndex: endIndex, isAtcdTable: estTableauAtcd, colCount, rows: finalMatrix };
}

function getHeadingLevel(line, bodySize, detectHeadings) {
  if (!detectHeadings) return 0;
  const text = line.text;
  if (!text || text.length > 140) return 0;
  const isList = /^([•●◦▪▫‣⁃\-–—*]|\d{1,3}[.)])\s+/.test(text);

  const ratio = line.fontSize / (bodySize || 12);
  if (ratio >= 1.45) return 1;
  if (ratio >= 1.25) return 2;
  if (ratio >= 1.1 && !isList) return 3;

  if (
    line.allBold &&
    !isList &&
    text.length <= 85 &&
    !/[.,;!?]$/.test(text) &&
    !/^\d+(\s|$)/.test(text)
  ) {
    return 3;
  }
  return 0;
}

function normalizeListLine(plainText, styledText) {
  const bulletPlain = plainText.match(/^([•●◦▪▫‣⁃–—\-*])\s+(.+)$/);
  if (bulletPlain) {
    const marker = bulletPlain[1];
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cleaned = styledText.replace(
      new RegExp(`^(\\*\\*\\*|\\*\\*|\\*)?${escaped}(?:\\1)?\\s+`),
      (m, open) => (open && m.startsWith(`${open}${marker}${open}`) ? "" : open || "")
    );
    return { isList: true, text: `- ${cleaned.trim()}` };
  }
  const numPlain = plainText.match(/^(\d{1,3})[.)]\s+(.+)$/);
  if (numPlain) {
    const num = numPlain[1];
    const cleaned = styledText.replace(
      new RegExp(`^(\\*\\*\\*|\\*\\*|\\*)?${num}[.)](?:\\1)?\\s+`),
      (m, open) => (open && m.includes(`${num}${open}`) ? "" : open || "")
    );
    return { isList: true, text: `${num}. ${cleaned.trim()}` };
  }
  return { isList: false, text: styledText };
}

function cleanEmptyFormFields(text) {
  let out = text.replace(/\b(?:Poids\s*:?\s*kg|Taille\s*:?\s*cm|IMC\s*:?\s*kg\/m[2²])\b/gi, " ");
  if (/^Entrée\b/.test(out)) {
    out = out.replace(/\s+\bSortie\b(?=\s*(?:\bMédecin\s+référent\b|$))/g, "");
    out = out.replace(/\s+\bMédecin\s+référent\s*:?\s*$/g, "");
  }
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

function joinWrappedLines(prevText, nextText) {
  if (/[\p{Ll}]-$/u.test(prevText) && /^[\p{Ll}]/u.test(nextText)) {
    return prevText.slice(0, -1) + nextText;
  }
  return `${prevText} ${nextText}`;
}

function convertPagesToMarkdown(pagesData, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const pagesLines = pagesData.map((page) => {
    const rawLines = groupItemsIntoLines(page.items || [], page.styles || {});
    return rawLines
      .map((line) => {
        const content = buildLineContent(line);
        return {
          y: line.y,
          x: line.x,
          fontSize: line.fontSize,
          text: content.text,
          styledText: content.styledText,
          segments: content.segments,
          allBold: content.allBold,
        };
      })
      .filter((l) => l.text.length > 0);
  });

  const rawCharCount = pagesLines.reduce(
    (sum, lines) => sum + lines.reduce((s, l) => s + l.text.replace(/\s+/g, "").length, 0),
    0
  );

  if (rawCharCount === 0) {
    return { markdown: "", charCount: 0 };
  }

  if (opts.cleanHeadersFooters) {
    stripHeadersAndFooters(pagesLines);
  }

  const bodySize = computeBodyFontSize(pagesLines);
  const pageBlocks = [];

  for (const lines of pagesLines) {
    if (lines.length === 0) continue;

    const blocks = [];
    let currentPara = null;
    let prevLine = null;

    const flushPara = () => {
      if (currentPara) {
        blocks.push({ type: "para", text: currentPara });
        currentPara = null;
      }
    };

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      if (opts.detectTables) {
        const tableRes = tryParseTable(lines, i, bodySize, opts.detectHeadings);
        if (tableRes) {
          flushPara();
          blocks.push({ type: "table", text: tableRes.markdown });
          prevLine = lines[tableRes.nextIndex - 1];
          i = tableRes.nextIndex;
          continue;
        }
      }

      const headingLevel = getHeadingLevel(line, bodySize, opts.detectHeadings);
      if (headingLevel > 0) {
        flushPara();
        const prefix = "#".repeat(headingLevel);
        blocks.push({ type: "heading", text: `${prefix} ${line.text}` });
        prevLine = line;
        i++;
        continue;
      }

      const listInfo = normalizeListLine(line.text, line.styledText || line.text);
      if (listInfo.isList) {
        flushPara();
        blocks.push({ type: "list", text: listInfo.text });
        prevLine = line;
        i++;
        continue;
      }

      const lineText = cleanEmptyFormFields(line.styledText || line.text);
      if (!lineText) {
        prevLine = line;
        i++;
        continue;
      }
      const yGap = prevLine ? prevLine.y - line.y : 0;
      const normalLineStep = Math.max(line.fontSize, bodySize) * 1.7;
      const sameBlock =
        currentPara !== null &&
        prevLine !== null &&
        yGap > 0 &&
        yGap <= normalLineStep;

      if (opts.preserveLineBreaks) {
        if (sameBlock) {
          currentPara += `\n${lineText}`;
        } else {
          flushPara();
          currentPara = lineText;
        }
      } else {
        const sameParagraph =
          sameBlock &&
          !/[.!?:]$/.test(currentPara) &&
          Math.abs(line.x - prevLine.x) <= bodySize * 2.2;

        if (sameParagraph) {
          currentPara = joinWrappedLines(currentPara, lineText);
        } else {
          flushPara();
          currentPara = lineText;
        }
      }

      prevLine = line;
      i++;
    }

    flushPara();
    if (blocks.length > 0) {
      let pageMd = "";
      for (let b = 0; b < blocks.length; b++) {
        if (b > 0) {
          const sameList = blocks[b - 1].type === "list" && blocks[b].type === "list";
          pageMd += sameList ? "\n" : "\n\n";
        }
        pageMd += blocks[b].text;
      }
      pageBlocks.push(pageMd);
    }
  }

  const separator = opts.includePageSeparators ? "\n\n---\n\n" : "\n\n";
  const markdown = pageBlocks.join(separator).replace(/\n{3,}/g, "\n\n").trim();
  return { markdown, charCount: rawCharCount };
}

class PdfMdPlugin extends Plugin {
  onload() {
    this.convertingPaths = new Set();

    this.addCommand({
      id: "convertir-pdf-en-md",
      name: "Convertir le PDF actif en Markdown",
      checkCallback: (checking) => {
        const pdfFile = this.getActivePdfFile();
        if (!pdfFile) return false;
        if (!checking) this.convertPdfFile(pdfFile);
        return true;
      },
    });

    this.addCommand({
      id: "convertir-pdf-fhr",
      name: "FHR : remplacer le PDF actif par la note nettoyée",
      checkCallback: (checking) => {
        const pdfFile = this.getActivePdfFile();
        if (!pdfFile) return false;
        if (!checking) this.convertPdfFile(pdfFile, { fhr: true, leaf: this.getActivePdfLeaf() });
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && file.extension.toLowerCase() === "pdf") {
          menu.addItem((item) => {
            item
              .setTitle("Convertir en Markdown")
              .setIcon("file-text")
              .onClick(() => this.convertPdfFile(file));
          });
          menu.addItem((item) => {
            item
              .setTitle("FHR (remplacer par la note nettoyée)")
              .setIcon("file-check")
              .onClick(() => this.convertPdfFile(file, { fhr: true }));
          });
        }
      })
    );

    const refresh = () => this.refreshAllPdfLeaves();
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => leaf && this.ensurePdfHeaderButton(leaf)));
    this.registerEvent(this.app.workspace.on("layout-change", refresh));
    this.app.workspace.onLayoutReady(refresh);
    refresh();
  }

  onunload() {
    document.querySelectorAll("." + CLS + ", ." + CLS_FHR).forEach((el) => el.remove());
  }

  getActivePdfLeaf() {
    const activeView = this.app.workspace.getActiveViewOfType(ItemView);
    if (activeView && activeView.getViewType() === "pdf" && activeView.file instanceof TFile) {
      return activeView.leaf || this.app.workspace.activeLeaf || null;
    }
    return null;
  }

  getActivePdfFile() {
    const activeView = this.app.workspace.getActiveViewOfType(ItemView);
    if (activeView && activeView.getViewType() === "pdf" && activeView.file instanceof TFile) {
      return activeView.file;
    }
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile instanceof TFile && activeFile.extension.toLowerCase() === "pdf") {
      return activeFile;
    }
    return null;
  }

  refreshAllPdfLeaves() {
    this.app.workspace.iterateAllLeaves((leaf) => {
      this.ensurePdfHeaderButton(leaf);
    });
  }

  ensurePdfHeaderButton(leaf) {
    if (!leaf || !leaf.view || leaf.view.getViewType() !== "pdf") return;

    const container =
      leaf.view.containerEl?.closest(".workspace-leaf-content") ||
      leaf.containerEl ||
      leaf.view.containerEl?.closest(".workspace-leaf");
    if (!container) return;

    const actionsEl = container.querySelector(".view-header .view-actions");
    if (!actionsEl) return;

    if (!actionsEl.querySelector("." + CLS_FHR)) {
      const fhrBtn = document.createElement("a");
      fhrBtn.className = `clickable-icon view-action ${CLS_FHR}`;
      fhrBtn.setAttribute("aria-label", "FHR : remplacer le PDF par la note nettoyée");
      fhrBtn.setAttribute("title", "FHR : remplacer le PDF par la note nettoyée");
      fhrBtn.textContent = "FHR";

      fhrBtn.addEventListener("click", async (evt) => {
        evt.preventDefault();
        evt.stopPropagation();

        const file = leaf.view.file;
        if (!(file instanceof TFile)) {
          new Notice("Impossible de retrouver le fichier PDF actif.");
          return;
        }

        fhrBtn.classList.add("is-converting");
        try {
          await this.convertPdfFile(file, { fhr: true, leaf });
        } finally {
          fhrBtn.classList.remove("is-converting");
        }
      });

      actionsEl.prepend(fhrBtn);
    }

    if (!actionsEl.querySelector("." + CLS)) {
      const btn = document.createElement("a");
      btn.className = `clickable-icon view-action ${CLS}`;
      btn.setAttribute("aria-label", "Convertir en Markdown");
      btn.setAttribute("title", "Convertir ce PDF en Markdown");
      setIcon(btn, "file-text");

      btn.addEventListener("click", async (evt) => {
        evt.preventDefault();
        evt.stopPropagation();

        const file = leaf.view.file;
        if (!(file instanceof TFile)) {
          new Notice("Impossible de retrouver le fichier PDF actif.");
          return;
        }

        btn.classList.add("is-converting");
        try {
          await this.convertPdfFile(file);
        } finally {
          btn.classList.remove("is-converting");
        }
      });

      actionsEl.prepend(btn);
    }
  }

  async readSettings() {
    const all = (await this.loadData()) || {};
    return Object.assign({}, DEFAULTS, all.pdfToMd || {});
  }

  async convertPdfFile(pdfFile, opts = {}) {
    const fhr = !!opts.fhr;
    if (this.convertingPaths.has(pdfFile.path)) {
      new Notice(`Conversion déjà en cours pour ${pdfFile.name}.`);
      return;
    }
    this.convertingPaths.add(pdfFile.path);

    let pdfDoc = null;
    try {
      const settings = await this.readSettings();
      const arrayBuffer = await this.app.vault.readBinary(pdfFile);
      const pdfjsLib = await loadPdfJs();
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
      pdfDoc = await loadingTask.promise;

      const pagesData = [];
      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);
        const textContent = await page.getTextContent();
        pagesData.push({
          items: textContent.items || [],
          styles: textContent.styles || {},
        });
      }

      const { markdown, charCount } = convertPagesToMarkdown(pagesData, settings);
      if (charCount < 10 || !markdown) {
        new Notice(
          `Aucun texte extractible dans « ${pdfFile.name} » (probablement un PDF scanné). Aucune note créée.`,
          6000
        );
        return;
      }

      let bodyMarkdown = markdown;
      if (fhr) {
        const eff = typeof MODULES !== "undefined" && MODULES.effaceur && MODULES.effaceur._test;
        const termes = eff && eff.lireTermes ? await eff.lireTermes(this.app) : null;
        if (!termes) {
          new Notice("Note SCRIPT introuvable dans le coffre : PDF conservé.", 5000);
          return;
        }
        bodyMarkdown = eff.effacer(markdown, termes).texte;
      }

      const header = !fhr && settings.embedPdfLink ? `![[${pdfFile.path}]]\n\n` : "";
      const finalContent = `${header}${bodyMarkdown}\n`;

      const effectiveSettings = fhr ? Object.assign({}, settings, { conflictMode: "overwrite" }) : settings;
      const targetPath = await this.resolveTargetPath(pdfFile, effectiveSettings);
      const existing = this.app.vault.getAbstractFileByPath(targetPath);

      let createdFile;
      if (existing instanceof TFile) {
        await this.app.vault.modify(existing, finalContent);
        createdFile = existing;
      } else {
        createdFile = await this.app.vault.create(targetPath, finalContent);
      }

      if (fhr) {
        const pdfLeaves = [];
        this.app.workspace.iterateAllLeaves((l) => {
          if (l.view && l.view.getViewType() === "pdf" && l.view.file && l.view.file.path === pdfFile.path) {
            pdfLeaves.push(l);
          }
        });
        if (opts.leaf && !pdfLeaves.includes(opts.leaf)) pdfLeaves.unshift(opts.leaf);
        if (pdfLeaves.length > 0) {
          for (const l of pdfLeaves) {
            await l.openFile(createdFile);
          }
        } else {
          const leaf = this.app.workspace.getLeaf("tab");
          await leaf.openFile(createdFile);
        }
        if (this.app.fileManager && typeof this.app.fileManager.trashFile === "function") {
          await this.app.fileManager.trashFile(pdfFile);
        } else {
          await this.app.vault.trash(pdfFile, false);
        }
        new Notice(`FHR créée : ${createdFile.path}`, 4000);
      } else {
        new Notice(`Note créée : ${createdFile.path}`, 4000);
        if (settings.openAfterConvert && createdFile instanceof TFile) {
          const leaf = this.app.workspace.getLeaf("tab");
          await leaf.openFile(createdFile);
        }
      }
    } catch (err) {
      console.error("[Outils hospit / pdfmd] Erreur de conversion :", err);
      new Notice(`Erreur lors de la conversion de ${pdfFile.name} : ${err.message || err}`, 6000);
    } finally {
      if (pdfDoc && typeof pdfDoc.destroy === "function") {
        try {
          await pdfDoc.destroy();
        } catch (_) {
          // Ignore cleanup errors
        }
      }
      this.convertingPaths.delete(pdfFile.path);
    }
  }

  async resolveTargetPath(pdfFile, settings) {
    let folder = (settings.outputFolder || "").trim();
    if (!folder) {
      folder = pdfFile.parent && pdfFile.parent.path !== "/" ? pdfFile.parent.path : "";
    } else {
      folder = normalizePath(folder);
      await this.ensureFolderExists(folder);
    }

    const baseName = pdfFile.basename;
    const prefix = folder ? `${folder}/` : "";

    if (settings.conflictMode === "overwrite") {
      return normalizePath(`${prefix}${baseName}.md`);
    }

    let candidate = normalizePath(`${prefix}${baseName}.md`);
    let index = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = normalizePath(`${prefix}${baseName} (${index}).md`);
      index++;
    }
    return candidate;
  }

  async ensureFolderExists(folderPath) {
    const parts = normalizePath(folderPath).split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }
}

PdfMdPlugin._test = {
  convertPagesToMarkdown,
  groupItemsIntoLines,
  buildLineContent,
  tryParseTable,
  stripHeadersAndFooters,
};

module.exports = PdfMdPlugin;

  return module.exports;
})();

// ===== Bouton Vider À classer : vide les notes Markdown du dossier À classer après confirmation (src/videraclasser.js) =====
const module_videraclasser = (function () {
  const module = { exports: {} };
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

  return module.exports;
})();

// ===== Plugin principal (src/principal.js) =====
const MODULES = { copier: module_copier, examens: module_examens, tableaux: module_tableaux, filtres: module_filtres, replier: module_replier, pastilles: module_pastilles, couleurs: module_couleurs, cremojis: module_cremojis, tricr: module_tricr, titres: module_titres, lu: module_lu, effaceur: module_effaceur, pdfmd: module_pdfmd, videraclasser: module_videraclasser };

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
