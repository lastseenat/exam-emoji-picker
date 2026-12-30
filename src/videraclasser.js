const { MarkdownView, Modal, Notice, Plugin } = require("obsidian");

// Nettoyage déclenché uniquement par le bouton ou la commande, après aperçu.
const CLS = "outils-vider-a-classer";
const DOSSIER = "À classer";

function estDansAClasser(path) {
  const norm = String(path || "").normalize("NFC");
  return norm.startsWith(DOSSIER.normalize("NFC") + "/");
}

// Seulement la note du dossier (« X/X.md »), jamais les autres documents du patient
function estNoteDeDossier(path) {
  const parts = String(path || "").normalize("NFC").split("/");
  return parts.length > 1 && estDansAClasser(path) && parts.at(-1) === parts.at(-2) + ".md";
}

function vuesOuvertesPour(app, file) {
  return app.workspace
    .getLeavesOfType("markdown")
    .map((leaf) => leaf.view)
    .filter((view) => view instanceof MarkdownView && view.file && view.file.path === file.path);
}

const DELAI = 168 * 60 * 60 * 1000;
const image = f => /^(png|jpe?g|gif|webp|bmp|svg|avif|heic|tiff?)$/i.test(f.extension);
const archive = f => f.path.normalize("NFC").startsWith("Sorties/");
const ancien = (f, now) => Number.isFinite(f.stat.mtime) && f.stat.mtime > 0 && now - f.stat.mtime > DELAI;
const normaliser = s => s.normalize("NFC").toLowerCase();
function noms(s) {
  return normaliser(s.replace(/(?:%[0-9a-f]{2})+/gi,part=>{
    try { return decodeURIComponent(part); } catch { return part; }
  }).replace(/\\([()_ *[\]#.-])/g,"$1").replace(/&amp;/gi,"&"));
}
function signature(app) {
  return JSON.stringify(app.vault.getFiles().map(f=>[f.path,f.stat.mtime,f.stat.size]).sort());
}
function brouillons(app) {
  const textes = new Map();
  for(const {view} of app.workspace.getLeavesOfType("markdown")) {
    if(view.file && view.getMode?.()==="source" && view.editor) {
      const path=view.file.path;
      const value=view.editor.getValue();
      if(textes.has(path) && textes.get(path)!==value) throw Error("Deux éditions différentes de "+path);
      textes.set(path,value);
    }
  }
  return textes;
}

async function preparer(app, now=Date.now(), apres=false) {
  const etat = signature(app), ouverts = brouillons(app);
  const vider=[], retirer=[], photos=[], textes=[], liens=new Set(), originaux=new Map();
  const fichiers=app.vault.getFiles().sort((a,b)=>a.path.localeCompare(b.path,"fr"));
  for (const f of fichiers) {
    if(image(f)) { photos.push(f); continue; }
    const aVider=!apres && f.extension==="md" && estNoteDeDossier(f.path);
    const aRetirer=!apres && archive(f) && ancien(f,now);
    if(!aRetirer && !/^(md|canvas|base|html?|txt|json|css|excalidraw|xml)$/i.test(f.extension)) continue;
    const source = aRetirer && f.extension!=="md" ? null : await app.vault.read(f);
    const edition = ouverts.get(f.path);
    if(aVider || aRetirer) {
      if(edition!==undefined && edition!==source) throw Error("Modification en cours dans "+f.path+" — réessayer après enregistrement.");
      if(aRetirer) retirer.push(f);
      else if(source!=="") vider.push(f);
      if(source!==null) originaux.set(f.path,source);
      continue;
    }
    textes.push(noms(source));
    if(edition!==undefined && edition!==source) textes.push(noms(edition));
    for(const path of Object.keys(app.metadataCache.resolvedLinks?.[f.path]||{})) liens.add(normaliser(path));
  }
  const corpus=textes.join("\n");
  const images=photos.filter(f=>!liens.has(normaliser(f.path)) && !corpus.includes(normaliser(f.basename)));
  if(etat!==signature(app) || JSON.stringify([...ouverts])!==JSON.stringify([...brouillons(app)]))
    throw Error("Le coffre a changé pendant la vérification. Relancer le nettoyage.");
  const cle=JSON.stringify([etat,...[vider,retirer,images].map(l=>l.map(f=>f.path)),[...originaux]]);
  return {vider,retirer,images,originaux,cle,now};
}

async function appliquer(app,plan) {
  const courant=await preparer(app,plan.now);
  if(courant.cle!==plan.cle) throw Error("La liste a changé. Relancer le nettoyage.");
  const {vider,retirer,images,originaux}=courant;
  const verifier = async f=>{
    const edition=brouillons(app).get(f.path);
    if(originaux.has(f.path) && (await app.vault.read(f)!==originaux.get(f.path) ||
        (edition!==undefined && edition!==originaux.get(f.path)))) throw Error("Note modifiée : "+f.path);
  };
  for(const f of vider) {
    await verifier(f);
    await app.vault.process(f,texte=>{
      if(texte!==originaux.get(f.path)) throw Error("Note modifiée : "+f.path);
      return "";
    });
    if(await app.vault.read(f)!=="") throw Error("Vidage non confirmé : "+f.path);
    for(const view of vuesOuvertesPour(app,f)) {
      if(view.getMode()==="source" && view.editor?.getValue()===originaux.get(f.path)) view.editor.setValue("");
    }
  }
  const empreintes=new Map([...retirer,...images].map(f=>[f,[f.path,f.stat.mtime,f.stat.size]]));
  const corbeille=async f=>{
    const [path,date,size]=empreintes.get(f);
    if(app.vault.getAbstractFileByPath(path)!==f || f.path!==path || f.stat.mtime!==date || f.stat.size!==size)
      throw Error("Fichier modifié : "+path);
    await app.vault.trash(f,false);
    if(app.vault.getAbstractFileByPath(path)) throw Error("Déplacement non confirmé : "+path);
  };
  for(const f of retirer) { await verifier(f); await corbeille(f); }
  let n=0;
  if(images.length) {
    const libres=new Set((await preparer(app,plan.now,true)).images);
    let changement=false;
    const events=["modify","create","rename"].map(evt=>app.vault.on(evt,()=>{ changement=true; }));
    try {
      for(const f of images) {
        if(changement) break;
        if(!libres.has(f) || [...brouillons(app).values()].some(t=>noms(t).includes(normaliser(f.basename)))) continue;
        await corbeille(f);
        n++;
      }
    } finally { events.forEach(ref=>app.vault.offref(ref)); }
  }
  return `Notes vidées : ${vider.length} · Archives : ${retirer.length} · Images : ${n}/${images.length} vers la corbeille`;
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

    this.titleEl.setText("Nettoyer le coffre");
    for(const [nom,groupe] of [
      ["À classer · notes de dossier à vider",this.files.vider],
      ["Sorties · dernière modification il y a plus de 168 h",this.files.retirer],
      ["Images sans lien après nettoyage",this.files.images]
    ]) {
      contentEl.createEl("strong",{text:nom+" ("+groupe.length+")"});
      const liste=contentEl.createEl("ul",{cls:"outils-vider-liste"});
      for(const f of groupe) liste.createEl("li",{text:f.path});
    }
    contentEl.createEl("p",{cls:"outils-vider-info",text:"Seules les notes de dossier sont vidées, les autres documents de À classer ne sont pas touchés. Les archives et images listées vont dans la corbeille du coffre (.trash)."});
    const actions = contentEl.createDiv({ cls: "modal-button-container" });
    const annuler = actions.createEl("button", { text: "Annuler" });
    annuler.addEventListener("click", () => this.close());

    const confirmer = actions.createEl("button", { text: "Nettoyer", cls: "mod-warning" });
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
        view.addAction("folder-x", "Nettoyer À classer, Sorties et les images", () => this.demanderConfirmation()).addClass(CLS);
      });
    this.app.workspace.onLayoutReady(addAll);
    this.registerEvent(this.app.workspace.on("layout-change", addAll));
    this.registerEvent(this.app.workspace.on("active-leaf-change", addAll));

    this.addCommand({
      id: "vider-a-classer",
      name: "Nettoyer À classer, Sorties et les images",
      callback: () => this.demanderConfirmation(),
    });
  }

  onunload() {
    document.querySelectorAll("." + CLS).forEach((b) => b.remove());
  }

  async demanderConfirmation() {
    if (this.enCours) return;
    this.enCours=true;
    try {
      const plan=await preparer(this.app);
      if(!plan.vider.length && !plan.retirer.length && !plan.images.length) {
        new Notice("Rien à nettoyer.");
        return;
      }
      new ConfirmationViderModal(this.app,plan,async()=>{
        if(this.enCours) return;
        this.enCours=true;
        try { new Notice(await appliquer(this.app,plan),8000); }
        catch(e) { new Notice("Nettoyage interrompu. "+e.message,9000); }
        finally { this.enCours=false; }
      }).open();
    } catch(e) { new Notice("Aperçu impossible. "+e.message,9000); }
    finally { this.enCours=false; }
  }
};
module.exports._test={preparer,appliquer,ancien,estDansAClasser,estNoteDeDossier,ConfirmationViderModal};
