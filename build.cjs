// Assemble main.js et styles.css à partir des modules de src/ : node build.cjs
// Chaque module garde son code d'origine (une classe Plugin) ; le plugin unique les charge comme des enfants.
const fs = require("fs");
const path = require("path");

const MODULES = [
  ["copier", "Boutons Copier : à côté des titres et de chaque jour d'hospitalisation (mode lecture)"],
  ["examens", "Examens complémentaires : émoji de catégorie, bouton + et colonne Examen"],
  ["tableaux", "Tableaux : lignes barrées en haut, fusion de cases au clic droit"],
  ["filtres", "Tableau des examens : boutons de catégorie, dates et colonne Examen fixes"],
  ["replier", "Bouton Replier tout en haut à droite des notes"],
  ["pastilles", "Pastilles rouges sur les lignes importantes"],
  ["couleurs", "Tableau des examens : valeurs basses en bleu, hautes en rouge"],
  ["cremojis", "Émoji automatique devant le titre des CR et les médicaments du tableau Traitement"],
  ["tricr", "Tri des CR par date ou par type (émoji)"],
  ["titres", "Boutons à droite des titres Antécédents, Traitement et CR"],
  ["lu", "Bouton « Lu » : range une question d'analyse dans la note Questions de la semaine"],
  ["questions", "Vue Questions d'analyse : liste toutes les questions numérotées dans l'ordre avec le bouton Lu"],
  ["effaceur", "Bouton Effacer : retire de la note les termes de la note SCRIPT"],
  ["pdfmd", "PDF vers Markdown : bouton sur les PDF ouverts, clic droit et commande"],
  ["videraclasser", "Bouton Vider À classer : vide les notes Markdown du dossier À classer après confirmation"],
  ["cyberlab", "CyberLab : convertit les exports HTML CyberLab en note Markdown anonymisée"],
  ["imagemask", "Images : rognage et masquage définitif par carrés noirs (réencodage sans métadonnées)"],
  ["fusionbio", "Biologie : fusion de deux tableaux d'examens sans doublons et remplacement des sabliers"],
];
const STYLES = ["copier", "examens", "tableaux", "cellules-fusionnees", "details-examen-conditionnels", "filtres", "pastilles", "couleurs", "lu", "questions", "pdfmd", "videraclasser", "imagemask", "fusionbio"];

const src = (file) => fs.readFileSync(path.join(__dirname, "src", file), "utf8").replace(/\r\n/g, "\n");

let js = "// Outils hospit : fichier généré par build.cjs à partir de src/, ne pas le modifier directement\n\n";
js += `let rotationLibrary;
function getRotationLibrary(){
  if(rotationLibrary) return rotationLibrary;
  const exports = {}, module = {exports};
  /* ${src("pdf-lib.LICENSE.txt")} */
  ${src("pdf-lib.min.js").split("//# sourceMappingURL=")[0]}
  return rotationLibrary = exports;
}
`;
js += src("ocr-data.js");
for (const [name, label] of MODULES) {
  js += `// ===== ${label} (src/${name}.js) =====\n`;
  js += `const module_${name} = (function () {\n  const module = { exports: {} };\n${src(name + ".js")}\n  return module.exports;\n})();\n\n`;
}
// Plugin principal (src/principal.js) : charge chaque module ; MODULES lui donne la liste
js += `// ===== Plugin principal (src/principal.js) =====
const MODULES = { ${MODULES.map(([name]) => `${name}: module_${name}`).join(", ")} };

`;
js += src("principal.js");
fs.writeFileSync(path.join(__dirname, "main.js"), js);

let css = "/* Outils hospit : généré par build.cjs à partir de src/ */\n";
for (const name of STYLES) css += `\n/* ===== src/${name}.css ===== */\n${src(name + ".css")}\n`;
fs.writeFileSync(path.join(__dirname, "styles.css"), css);

console.log("main.js et styles.css générés");
