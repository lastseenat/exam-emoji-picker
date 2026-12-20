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
