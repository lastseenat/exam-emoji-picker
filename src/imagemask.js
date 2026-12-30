const { Modal, Notice, Plugin, TFile, setIcon } = require("obsidian");

// Rogne et masque définitivement une image (PNG, JPEG, WebP) :
// les carrés noirs et le rognage sont brûlés directement dans les pixels d'un canvas
// puis réencodés à neuf (aucune métadonnée EXIF/XMP/commentaire conservée).

const EXTENSIONS_IMAGE = new Set(["png", "jpg", "jpeg", "webp"]);
const CLS_MASK_BTN = "oh-img-mask-btn";
const CLS_CROP_BTN = "oh-img-crop-btn";
const CLS_ROT_BTN = "oh-img-rot-btn";

function mimePour(ext) {
  const e = String(ext || "").toLowerCase();
  if (e === "png") return "image/png";
  if (e === "webp") return "image/webp";
  return "image/jpeg";
}

function estImageSupportee(file) {
  return file instanceof TFile && EXTENSIONS_IMAGE.has(String(file.extension || "").toLowerCase());
}

function memeOctets(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function rectPixels(box, width, height) {
  const [x1, y1, x2, y2] = box;
  const l = Math.max(0, Math.floor(Math.min(x1, x2) * width));
  const t = Math.max(0, Math.floor(Math.min(y1, y2) * height));
  const r = Math.min(width, Math.ceil(Math.max(x1, x2) * width));
  const b = Math.min(height, Math.ceil(Math.max(y1, y2) * height));
  return { x: l, y: t, w: Math.max(1, r - l), h: Math.max(1, b - t) };
}

async function decoderImage(bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        dispose: () => bitmap.close?.(),
      };
    } catch {
      // Repli sur Image HTML si imageOrientation n'est pas supporté
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image illisible"));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      dispose: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasEnOctets(canvas, mime) {
  const quality = mime === "image/png" ? undefined : 0.92;
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) return reject(new Error("Échec de l'encodage image"));
        try {
          resolve(new Uint8Array(await blob.arrayBuffer()));
        } catch (err) {
          reject(err);
        }
      },
      mime,
      quality
    );
  });
}

async function rendreImageModifiee(decoded, mime, boxes, crop) {
  const w = decoded.width;
  const h = decoded.height;
  const isPng = mime === "image/png";

  // Étape 1 : dessiner l'image complète et brûler les carrés noirs opaques directement dans les pixels
  const work = document.createElement("canvas");
  work.width = w;
  work.height = h;
  const wctx = work.getContext("2d", { alpha: isPng });
  if (!isPng) {
    wctx.fillStyle = "#ffffff";
    wctx.fillRect(0, 0, w, h);
  }
  wctx.drawImage(decoded.source, 0, 0, w, h);
  wctx.globalCompositeOperation = "source-over";
  wctx.globalAlpha = 1;
  wctx.fillStyle = "#000000";
  for (const box of boxes) {
    const r = rectPixels(box, w, h);
    wctx.fillRect(r.x, r.y, r.w, r.h);
  }

  // Étape 2 : ne conserver que la zone rognée dans un canvas neuf (pixels hors cadre supprimés)
  const region = crop ? rectPixels(crop, w, h) : { x: 0, y: 0, w, h };
  const out = document.createElement("canvas");
  out.width = region.w;
  out.height = region.h;
  const octx = out.getContext("2d", { alpha: isPng });
  octx.drawImage(work, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);

  const bytes = await canvasEnOctets(out, mime);
  return { bytes, width: region.w, height: region.h };
}

// Quart de tour (sens : 1 à droite, -1 à gauche), sans perte tant que l'image n'est pas réencodée
function tournerImage(decoded, sens) {
  const canvas = document.createElement("canvas");
  canvas.width = decoded.height;
  canvas.height = decoded.width;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((sens * Math.PI) / 2);
  ctx.drawImage(decoded.source, -decoded.width / 2, -decoded.height / 2, decoded.width, decoded.height);
  decoded.dispose();
  return { source: canvas, width: canvas.width, height: canvas.height, dispose: () => { canvas.width = 0; } };
}

function tournerBoite([x1, y1, x2, y2], sens) {
  return sens > 0 ? [1 - y2, x1, 1 - y1, x2] : [y1, 1 - x2, y2, 1 - x1];
}

async function ecrireImage(app, file, path, original, { bytes, width, height }, mime) {
  // Relecture immédiate du blob réencodé pour vérifier son intégrité et ses dimensions
  const check = await decoderImage(bytes, mime);
  try {
    if (check.width !== width || check.height !== height) throw new Error("Dimensions inattendues après réencodage");
  } finally {
    check.dispose();
  }
  const current = new Uint8Array(await app.vault.readBinary(file));
  if (file.path !== path || !memeOctets(current, original)) throw new Error("Fichier modifié entre-temps. Rouvrez-le.");
  await app.vault.modifyBinary(file, bytes.slice().buffer);
  if (!memeOctets(new Uint8Array(await app.vault.readBinary(file)), bytes)) throw new Error("Écriture à vérifier sur disque");
  // Rafraîchir les vues image ouvertes sur ce fichier
  app.workspace.iterateAllLeaves((l) => {
    if (l.view && l.view.getViewType?.() === "image" && l.view.file?.path === path) l.rebuildView?.();
  });
}

async function tournerFichier(app, file, sens) {
  const path = file.path;
  const mime = mimePour(file.extension);
  const original = new Uint8Array(await app.vault.readBinary(file));
  const decoded = tournerImage(await decoderImage(original, mime), sens);
  try {
    await ecrireImage(app, file, path, original, await rendreImageModifiee(decoded, mime, [], null), mime);
  } finally {
    decoded.dispose();
  }
}

class ImageMaskEditor extends Modal {
  constructor(app, file, leaf, initialMode = "mask") {
    super(app);
    this.file = file;
    this.leaf = leaf || null;
    this.mode = initialMode === "crop" ? "crop" : "mask";
    this.boxes = [];
    this.crop = null;
    this.quarts = 0;
    this.saving = false;
    this.closed = false;
  }

  async onOpen() {
    this.modalEl.classList.add("oh-mask");
    const root = this.contentEl;
    this.bar = root.createDiv({ cls: "oh-img-bar" });
    this.status = root.createDiv({ cls: "oh-img-status" });
    this.frame = root.createDiv({ cls: "oh-img-sheet" });
    this.status.textContent = "Chargement…";

    try {
      this.path = this.file.path;
      this.mime = mimePour(this.file.extension);
      this.original = new Uint8Array(await this.app.vault.readBinary(this.file));
      this.decoded = await decoderImage(this.original, this.mime);
      if (this.closed) {
        this.decoded.dispose();
        this.decoded = null;
        return;
      }
      this.buildUi();
    } catch (err) {
      this.error(err);
    }
  }

  onClose() {
    this.closed = true;
    this.decoded?.dispose();
    this.decoded = null;
    this.contentEl.empty();
  }

  error(err) {
    if (!this.closed) this.status.textContent = "Erreur image — " + (err?.message || err);
  }

  buildUi() {
    this.bar.empty();
    this.frame.empty();

    const maskEls = [];
    const stage = this.frame.createDiv({ cls: "oh-img-stage" });
    const canvas = document.createElement("canvas");
    canvas.width = this.decoded.width;
    canvas.height = this.decoded.height;
    const ctx = canvas.getContext("2d", { alpha: this.mime === "image/png" });
    ctx.drawImage(this.decoded.source, 0, 0, canvas.width, canvas.height);
    stage.append(canvas);

    const cropOverlay = stage.createDiv({ cls: "oh-img-crop-overlay" });
    cropOverlay.style.display = "none";
    const handles = ["n", "s", "e", "w", "nw", "ne", "sw", "se"];
    const handleEls = {};
    for (const dir of handles) {
      handleEls[dir] = cropOverlay.createDiv({ cls: `oh-img-handle is-${dir}`, attr: { "data-dir": dir } });
    }
    const draft = stage.createDiv({ cls: "oh-img-draft" });
    draft.style.display = "none";

    const placeRect = (el, [x1, y1, x2, y2]) => {
      el.style.display = "";
      el.style.left = `${100 * x1}%`;
      el.style.top = `${100 * y1}%`;
      el.style.width = `${100 * (x2 - x1)}%`;
      el.style.height = `${100 * (y2 - y1)}%`;
    };

    const btn = (text, fn) => {
      const b = this.bar.createEl("button", { text });
      b.type = "button";
      b.onclick = fn;
      return b;
    };

    const modeMaskBtn = btn("Masquer (noir)", () => setMode("mask"));
    const modeCropBtn = btn("Rogner", () => setMode("crop"));
    const undoBtn = btn("Annuler le dernier carré", () => {
      if (!this.boxes.length) return;
      this.boxes.pop();
      maskEls.pop()?.remove();
      update();
    });
    const resetCropBtn = btn("Réinitialiser le rognage", () => {
      this.crop = null;
      cropOverlay.style.display = "none";
      update();
    });
    const tourner = (sens, icone, label) => {
      const b = btn("", () => {
        if (this.saving || !this.decoded) return;
        this.decoded = tournerImage(this.decoded, sens);
        this.boxes = this.boxes.map((box) => tournerBoite(box, sens));
        if (this.crop) this.crop = tournerBoite(this.crop, sens);
        this.quarts = (this.quarts + sens + 4) % 4;
        this.buildUi();
      });
      setIcon(b, icone);
      b.title = label;
      b.setAttribute("aria-label", label);
    };
    tourner(-1, "rotate-ccw", "Tourner à gauche");
    tourner(1, "rotate-cw", "Tourner à droite");
    const saveBtn = btn("Enregistrer", () => this.save());
    saveBtn.classList.add("mod-cta");

    const setMode = (next) => {
      this.mode = next;
      modeMaskBtn.classList.toggle("is-active", next === "mask");
      modeCropBtn.classList.toggle("is-active", next === "crop");
      cropOverlay.classList.toggle("is-editable", next === "crop");
      updateStatus();
    };

    const updateStatus = () => {
      const dims = this.crop ? rectPixels(this.crop, this.decoded.width, this.decoded.height) : null;
      const info = dims ? ` · Rognage ${dims.w}×${dims.h} px` : ` · ${this.decoded.width}×${this.decoded.height} px`;
      const action =
        this.mode === "crop"
          ? this.crop
            ? "Déplacez le cadre ou ses bords, ou retracez."
            : "Tracez la zone à garder."
          : "Tracez vos carrés noirs.";
      this.status.textContent = `${this.file.name}${info} — ${action} Modification définitive à l'enregistrement (métadonnées supprimées).`;
    };

    const update = () => {
      undoBtn.disabled = this.saving || !this.boxes.length;
      resetCropBtn.disabled = this.saving || !this.crop;
      saveBtn.disabled = this.saving || (!this.boxes.length && !this.crop && !this.quarts);
      updateStatus();
    };

    let start = null;
    let cropDrag = null;
    const minW = () => 8 / canvas.width;
    const minH = () => 8 / canvas.height;
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    const point = (e) => {
      const rect = canvas.getBoundingClientRect();
      return [
        clamp01((e.clientX - rect.left) / rect.width),
        clamp01((e.clientY - rect.top) / rect.height),
      ];
    };
    const boxFrom = (e) => {
      const [x, y] = point(e);
      const [a, b] = start;
      return [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)];
    };

    // Déplacement du cadre de rognage ou redimensionnement par ses 4 bords / 4 coins
    cropOverlay.onpointerdown = (e) => {
      if (this.saving || this.mode !== "crop" || !this.crop || !e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const dir = e.target?.dataset?.dir || "move";
      cropDrag = { dir, startPt: point(e), orig: [...this.crop] };
      cropOverlay.setPointerCapture(e.pointerId);
    };
    cropOverlay.onpointermove = (e) => {
      if (!cropDrag || !e.isPrimary) return;
      const [x, y] = point(e);
      const [sx, sy] = cropDrag.startPt;
      const dx = x - sx;
      const dy = y - sy;
      let [x1, y1, x2, y2] = cropDrag.orig;
      const mw = Math.min(1, minW());
      const mh = Math.min(1, minH());

      if (cropDrag.dir === "move") {
        const w = x2 - x1;
        const h = y2 - y1;
        x1 = Math.max(0, Math.min(1 - w, x1 + dx));
        y1 = Math.max(0, Math.min(1 - h, y1 + dy));
        x2 = x1 + w;
        y2 = y1 + h;
      } else {
        if (cropDrag.dir.includes("w")) x1 = Math.max(0, Math.min(x2 - mw, x1 + dx));
        if (cropDrag.dir.includes("e")) x2 = Math.min(1, Math.max(x1 + mw, x2 + dx));
        if (cropDrag.dir.includes("n")) y1 = Math.max(0, Math.min(y2 - mh, y1 + dy));
        if (cropDrag.dir.includes("s")) y2 = Math.min(1, Math.max(y1 + mh, y2 + dy));
      }

      this.crop = [x1, y1, x2, y2];
      placeRect(cropOverlay, this.crop);
      updateStatus();
    };
    const endCropDrag = () => {
      cropDrag = null;
      update();
    };
    cropOverlay.onpointerup = endCropDrag;
    cropOverlay.onlostpointercapture = endCropDrag;

    canvas.onpointerdown = (e) => {
      if (this.saving || !e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      start = point(e);
      draft.className = this.mode === "crop" ? "oh-img-draft is-crop" : "oh-img-draft is-mask";
      draft.style.display = "none";
    };
    canvas.onpointermove = (e) => {
      if (!start || !e.isPrimary) return;
      placeRect(draft, boxFrom(e));
    };
    canvas.onlostpointercapture = () => {
      start = null;
      draft.style.display = "none";
    };
    canvas.onpointerup = (e) => {
      if (!start || !e.isPrimary) return;
      const coords = boxFrom(e);
      start = null;
      draft.style.display = "none";
      const [x1, y1, x2, y2] = coords;
      // Ignorer un simple clic accidentel (moins de 3 px)
      if (x2 - x1 < 3 / canvas.width || y2 - y1 < 3 / canvas.height) return;

      if (this.mode === "crop") {
        this.crop = coords;
        placeRect(cropOverlay, coords);
      } else {
        this.boxes.push(coords);
        const mask = stage.createDiv({ cls: "oh-img-black" });
        placeRect(mask, coords);
        maskEls.push(mask);
      }
      update();
    };

    // Carrés et cadre déjà tracés, remis en place après une rotation
    for (const box of this.boxes) {
      const mask = stage.createDiv({ cls: "oh-img-black" });
      placeRect(mask, box);
      maskEls.push(mask);
    }
    if (this.crop) placeRect(cropOverlay, this.crop);
    setMode(this.mode);
    update();
  }

  async save() {
    if (this.saving || (!this.boxes.length && !this.crop && !this.quarts) || !this.decoded) return;
    this.saving = true;
    this.bar.empty();
    this.status.textContent = "Application définitive et réencodage…";

    try {
      const rendu = await rendreImageModifiee(this.decoded, this.mime, this.boxes, this.crop);
      if (this.closed) return;
      await ecrireImage(this.app, this.file, this.path, this.original, rendu, this.mime);
      this.close();
    } catch (err) {
      this.saving = false;
      this.error(err);
    }
  }
}

class ImageMaskPlugin extends Plugin {
  onload() {
    this.addCommand({
      id: "rogner-masquer-image",
      name: "Image : rogner et masquer définitivement l'image active",
      checkCallback: (checking) => {
        const file = this.getActiveImageFile();
        if (!file) return false;
        if (!checking) new ImageMaskEditor(this.app, file, this.getActiveImageLeaf()).open();
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!estImageSupportee(file)) return;
        menu.addItem((item) => {
          item
            .setTitle("Rogner l'image")
            .setIcon("crop")
            .onClick(() => new ImageMaskEditor(this.app, file, null, "crop").open());
        });
        for (const [sens, icone, titre] of [[-1, "rotate-ccw", "Tourner à gauche"], [1, "rotate-cw", "Tourner à droite"]]) {
          menu.addItem((item) => item.setTitle(titre).setIcon(icone).onClick(() => this.tourner(file, sens)));
        }
        menu.addItem((item) => {
          item
            .setTitle("Masquer définitivement")
            .setIcon("square")
            .onClick(() => new ImageMaskEditor(this.app, file, null, "mask").open());
        });
      })
    );

    const refresh = () => this.refreshAllImageLeaves();
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => leaf && this.ensureButton(leaf)));
    this.registerEvent(this.app.workspace.on("layout-change", refresh));
    this.app.workspace.onLayoutReady(refresh);
    refresh();
  }

  onunload() {
    document.querySelectorAll(`.${CLS_MASK_BTN}, .${CLS_CROP_BTN}, .${CLS_ROT_BTN}`).forEach((el) => el.remove());
  }

  // Un clic après l'autre : chaque rotation attend la fin de la précédente
  tourner(file, sens) {
    this.rotation = (this.rotation || Promise.resolve())
      .then(() => tournerFichier(this.app, file, sens))
      .catch((err) => new Notice("Rotation impossible : " + (err?.message || err), 6000));
    return this.rotation;
  }

  getActiveImageLeaf() {
    const active = this.app.workspace.activeLeaf;
    if (active && active.view && active.view.getViewType?.() === "image" && estImageSupportee(active.view.file)) {
      return active;
    }
    return null;
  }

  getActiveImageFile() {
    const leaf = this.getActiveImageLeaf();
    if (leaf) return leaf.view.file;
    const file = this.app.workspace.getActiveFile();
    return estImageSupportee(file) ? file : null;
  }

  refreshAllImageLeaves() {
    this.app.workspace.iterateAllLeaves((leaf) => this.ensureButton(leaf));
  }

  ensureButton(leaf) {
    if (!leaf || !leaf.view || leaf.view.getViewType?.() !== "image") return;
    if (!estImageSupportee(leaf.view.file)) return;

    const container =
      leaf.view.containerEl?.closest(".workspace-leaf-content") ||
      leaf.containerEl ||
      leaf.view.containerEl?.closest(".workspace-leaf");
    if (!container) return;

    const actionsEl = container.querySelector(".view-header .view-actions");
    if (!actionsEl) return;

    if (!actionsEl.querySelector("." + CLS_ROT_BTN)) {
      for (const [sens, icone, label] of [[1, "rotate-cw", "Tourner l'image à droite"], [-1, "rotate-ccw", "Tourner l'image à gauche"]]) {
        const b = document.createElement("a");
        b.className = `clickable-icon view-action ${CLS_ROT_BTN}`;
        setIcon(b, icone);
        b.title = label;
        b.setAttribute("aria-label", label);
        b.onclick = (e) => {
          e.stopPropagation();
          this.tourner(leaf.view.file, sens);
        };
        actionsEl.prepend(b);
      }
    }

    if (!actionsEl.querySelector("." + CLS_MASK_BTN)) {
      const maskBtn = document.createElement("a");
      maskBtn.className = `clickable-icon view-action oh-mask-btn ${CLS_MASK_BTN}`;
      maskBtn.textContent = "Masquer";
      maskBtn.title = "Masquer définitivement avec des carrés noirs";
      maskBtn.setAttribute("aria-label", maskBtn.title);
      maskBtn.onclick = (e) => {
        e.stopPropagation();
        new ImageMaskEditor(this.app, leaf.view.file, leaf, "mask").open();
      };
      actionsEl.prepend(maskBtn);
    }

    if (!actionsEl.querySelector("." + CLS_CROP_BTN)) {
      const cropBtn = document.createElement("a");
      cropBtn.className = `clickable-icon view-action oh-mask-btn ${CLS_CROP_BTN}`;
      cropBtn.textContent = "Rogner";
      cropBtn.title = "Rogner l'image définitivement (masque en noir autour du cadre)";
      cropBtn.setAttribute("aria-label", cropBtn.title);
      cropBtn.onclick = (e) => {
        e.stopPropagation();
        new ImageMaskEditor(this.app, leaf.view.file, leaf, "crop").open();
      };
      actionsEl.prepend(cropBtn);
    }
  }
}

ImageMaskPlugin._test = {
  mimePour,
  estImageSupportee,
  memeOctets,
  rectPixels,
  decoderImage,
  rendreImageModifiee,
  tournerImage,
  tournerBoite,
  tournerFichier,
  ImageMaskEditor,
};

module.exports = ImageMaskPlugin;
