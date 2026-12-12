(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const icons = () => window.lucide && window.lucide.createIcons();

  const DEFAULTS = {
    max_files: 10, max_file_size_mb: 10, default_language: "eng",
    languages: [
      { code: "eng", name: "English" }, { code: "hin", name: "Hindi" }, { code: "tel", name: "Telugu" },
      { code: "spa", name: "Spanish" }, { code: "fra", name: "French" },
    ],
    ocr: { page_segmentation_mode: 3, min_long_side_px: 1600, max_long_side_px: 4500, retry_below_confidence: 88 },
  };
  let CFG = { ...DEFAULTS };
  const items = [];
  let nextId = 1, busy = false, replaceId = null;

  const els = {
    drop: $("#drop"), file: $("#fileInput"), replace: $("#replaceInput"), list: $("#list"),
    toolbar: $("#toolbar"), count: $("#count"), extract: $("#extractBtn"), clear: $("#clearBtn"),
    progress: $("#progress"), bar: $(".bar"), fill: $("#barFill"), ptext: $("#progressText"),
    summary: $("#summary"), lang: $("#lang"),
  };

  /* ---------- Theme & nav ---------- */
  const root = document.documentElement;
  const setTheme = (t) => {
    root.dataset.theme = t;
    localStorage.setItem("textify-theme", t);
    const btn = $("#themeToggle");
    btn.innerHTML = `<i data-lucide="${t === "dark" ? "sun" : "moon"}"></i>`;
    btn.setAttribute("aria-label", `Switch to ${t === "dark" ? "light" : "dark"} theme`);
    icons();
  };
  setTheme(localStorage.getItem("textify-theme") || "dark");
  $("#themeToggle").addEventListener("click", () => setTheme(root.dataset.theme === "dark" ? "light" : "dark"));
  $("#menuBtn").addEventListener("click", (e) => {
    const open = $("#menu").classList.toggle("open");
    e.currentTarget.setAttribute("aria-expanded", open);
  });
  $("#menu").addEventListener("click", () => $("#menu").classList.remove("open"));
  $("#year").textContent = new Date().getFullYear();

  /* ---------- Helpers ---------- */
  const fmtSize = (b) => (b < 1048576 ? (b / 1024).toFixed(0) + " KB" : (b / 1048576).toFixed(1) + " MB");
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const baseName = (n) => n.replace(/\.[^.]+$/, "");

  function toast(msg, type = "") {
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.textContent = msg;
    $("#toasts").appendChild(t);
    setTimeout(() => t.remove(), 4200);
  }

  function validate(file) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!["jpg", "jpeg", "png"].includes(ext) || !["image/jpeg", "image/png"].includes(file.type))
      return `"${file.name}" is not supported. Use JPG, JPEG or PNG.`;
    if (file.size > CFG.max_file_size_mb * 1048576)
      return `"${file.name}" is larger than ${CFG.max_file_size_mb} MB.`;
    if (file.size === 0) return `"${file.name}" is empty.`;
    return null;
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    toast("Copied to clipboard", "success");
  }

  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ---------- Adding / removing files ---------- */
  function addFiles(fileList) {
    let added = 0;
    for (const file of fileList) {
      if (items.length >= CFG.max_files) { toast(`You can add up to ${CFG.max_files} images.`, "error"); break; }
      const err = validate(file);
      if (err) { toast(err, "error"); continue; }
      items.push({ id: nextId++, file, url: URL.createObjectURL(file), status: "ready", text: "", conf: 0, error: "" });
      added++;
    }
    if (added) render();
  }

  function removeItem(id) {
    const i = items.findIndex((x) => x.id === id);
    if (i < 0) return;
    URL.revokeObjectURL(items[i].url);
    items.splice(i, 1);
    render();
  }

  /* ---------- Rendering ---------- */
  function render() {
    els.list.innerHTML = "";
    for (const it of items) {
      const li = document.createElement("article");
      li.className = "item";
      const label = { ready: "Ready", queued: "Queued", busy: "Processing…", done: "Done", error: "Failed" }[it.status];
      const cls = { ready: "", queued: "", busy: "busy", done: "done", error: "error" }[it.status];
      li.innerHTML = `
        <img class="thumb" src="${it.url}" alt="Preview of ${esc(it.file.name)}">
        <div>
          <div class="item-top">
            <div><div class="name">${esc(it.file.name)}</div>
              <div class="meta">${fmtSize(it.file.size)} · <span class="badge ${cls}">${label}</span>
              ${it.status === "done" ? ` · ${it.conf}% confidence` : ""}</div></div>
            <div class="item-btns">
              ${it.status === "done" ? `<button class="icon-btn" data-a="copy" aria-label="Copy text" title="Copy text"><i data-lucide="copy"></i></button>
              <button class="icon-btn" data-a="dl" aria-label="Download text" title="Download .txt"><i data-lucide="download"></i></button>` : ""}
              <button class="icon-btn" data-a="replace" aria-label="Replace image" title="Replace image"><i data-lucide="refresh-cw"></i></button>
              <button class="icon-btn" data-a="remove" aria-label="Remove image" title="Remove image"><i data-lucide="x"></i></button>
            </div>
          </div>
          ${it.status === "error" ? `<p class="err-msg">${esc(it.error)}</p>` : ""}
          ${it.status === "done" ? `<textarea aria-label="Extracted text for ${esc(it.file.name)}" spellcheck="false"></textarea>` : ""}
        </div>`;
      const ta = li.querySelector("textarea");
      if (ta) { ta.value = it.text; ta.addEventListener("input", () => { it.text = ta.value; updateSummary(); }); }
      li.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-a]");
        if (!b || busy) return;
        const a = b.dataset.a;
        if (a === "remove") removeItem(it.id);
        if (a === "replace") { replaceId = it.id; els.replace.click(); }
        if (a === "copy") copyText(it.text);
        if (a === "dl") download(baseName(it.file.name) + ".txt", it.text);
      });
      els.list.appendChild(li);
    }
    const pending = items.filter((x) => x.status !== "done").length;
    els.toolbar.hidden = items.length === 0;
    els.count.textContent = `${items.length} image${items.length === 1 ? "" : "s"} selected`;
    els.extract.disabled = busy || pending === 0;
    els.clear.disabled = busy;
    updateSummary();
    icons();
  }

  function updateSummary() {
    const done = items.filter((x) => x.status === "done");
    els.summary.hidden = done.length === 0;
    if (!done.length) return;
    const words = done.reduce((n, x) => n + (x.text.trim() ? x.text.trim().split(/\s+/).length : 0), 0);
    const chars = done.reduce((n, x) => n + x.text.length, 0);
    const conf = done.reduce((n, x) => n + x.conf, 0) / done.length;
    $("#sWords").textContent = words.toLocaleString();
    $("#sChars").textContent = chars.toLocaleString();
    $("#sConf").textContent = conf.toFixed(0) + "%";
  }

  /* ---------- Browser OCR (Tesseract.js: runs entirely on this device) ---------- */
  let worker = null, workerLang = null, onOcrProgress = () => {};

  async function getWorker(lang) {
    if (worker && workerLang === lang) return worker;
    if (worker) { const old = worker; worker = null; await old.terminate(); }
    worker = await Tesseract.createWorker(lang, 1, { logger: (m) => onOcrProgress(m) });
    await worker.setParameters({
      tessedit_pageseg_mode: String(CFG.ocr.page_segmentation_mode),
      preserve_interword_spaces: "1",
    });
    workerLang = lang;
    return worker;
  }

  /* Image preparation on a <canvas>: EXIF rotation, white background for transparency,
     smart upscaling, grayscale, dark-background inversion, Otsu threshold, deskew. */
  async function loadCanvas(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch { bmp = await createImageBitmap(file); }
    const longSide = Math.max(bmp.width, bmp.height);
    const { min_long_side_px: lo, max_long_side_px: hi } = CFG.ocr;
    let scale = 1;
    if (longSide < lo) scale = Math.min(3, lo / longSide);
    else if (longSide > hi) scale = hi / longSide;
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return c;
  }

  function grayData(canvas) {
    const { width: w, height: h } = canvas;
    const d = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const g = new Uint8ClampedArray(w * h);
    let sum = 0;
    for (let i = 0, j = 0; i < g.length; i++, j += 4) {
      const v = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
      g[i] = v; sum += v;
    }
    if (sum / g.length < 110) for (let i = 0; i < g.length; i++) g[i] = 255 - g[i]; // light text on dark
    return g;
  }

  function otsuThreshold(g) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < g.length; i++) hist[g[i]]++;
    let sumAll = 0;
    for (let t = 0; t < 256; t++) sumAll += t * hist[t];
    let wB = 0, sumB = 0, max = 0, thr = 127;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = g.length - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > max) { max = between; thr = t; }
    }
    return thr;
  }

  function grayToCanvas(g, w, h, thr, pad) {
    const c = document.createElement("canvas");
    c.width = w + pad * 2; c.height = h + pad * 2;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    const img = ctx.createImageData(w, h), d = img.data;
    for (let i = 0, j = 0; i < g.length; i++, j += 4) {
      const v = thr === null ? g[i] : g[i] > thr ? 255 : 0;
      d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255;
    }
    ctx.putImageData(img, pad, pad);
    return c;
  }

  /* Projection-profile skew detection: the angle whose row histogram is "sharpest". */
  function detectSkew(g, w, h, thr) {
    const s = Math.min(1, 600 / Math.max(w, h));
    const sw = Math.floor(w * s), sh = Math.floor(h * s), pts = [];
    for (let y = 0; y < sh; y++) {
      const row = Math.floor(y / s) * w;
      for (let x = 0; x < sw; x++) if (g[row + Math.floor(x / s)] <= thr) pts.push(x, y);
    }
    if (pts.length < 800) return 0;
    const off = Math.hypot(sw, sh), rows = Math.ceil(off * 2) + 2;
    const scoreAt = (deg) => {
      const r = (deg * Math.PI) / 180, sin = Math.sin(r), cos = Math.cos(r);
      const bins = new Uint32Array(rows);
      for (let i = 0; i < pts.length; i += 2) bins[(-pts[i] * sin + pts[i + 1] * cos + off) | 0]++;
      let score = 0;
      for (let i = 0; i < rows; i++) score += bins[i] * bins[i];
      return score;
    };
    const base = scoreAt(0);
    let best = 0, bestScore = base;
    for (let a = -7; a <= 7.001; a += 0.5) {
      const sc = scoreAt(a);
      if (sc > bestScore) { bestScore = sc; best = a; }
    }
    return bestScore > base * 1.03 && Math.abs(best) >= 0.5 ? best : 0;
  }

  function rotateGray(g, w, h, deg) {
    const src = grayToCanvas(g, w, h, null, 0);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);
    ctx.rotate((-deg * Math.PI) / 180);
    ctx.drawImage(src, -w / 2, -h / 2);
    const d = ctx.getImageData(0, 0, w, h).data, out = new Uint8ClampedArray(w * h);
    for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
    return out;
  }

  async function preprocess(file) {
    const src = await loadCanvas(file);
    const { width: w, height: h } = src;
    let g = grayData(src);
    const angle = detectSkew(g, w, h, otsuThreshold(g));
    if (angle) g = rotateGray(g, w, h, angle);
    return {
      gray: grayToCanvas(g, w, h, null, 20),
      binary: () => grayToCanvas(g, w, h, otsuThreshold(g), 20),
    };
  }

  const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
  const tidy = (t) => t.split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();

  async function recognizeFile(w, file, setPass) {
    const pre = await preprocess(file);
    setPass(1);
    const first = (await w.recognize(pre.gray)).data;
    let best = { text: first.text, conf: first.confidence };
    if (best.conf < CFG.ocr.retry_below_confidence) { // second, binarized pass for tricky images
      setPass(2);
      const second = (await w.recognize(pre.binary())).data;
      if (second.confidence > best.conf && wordCount(second.text) >= 0.85 * wordCount(best.text))
        best = { text: second.text, conf: second.confidence };
    }
    return { text: tidy(best.text), conf: Math.round(best.conf * 10) / 10 };
  }

  async function extract() {
    const pending = items.filter((x) => x.status !== "done");
    if (!pending.length || busy) return;
    if (!window.Tesseract) return toast("The OCR engine could not load. Check your internet connection and reload the page.", "error");

    busy = true;
    pending.forEach((x) => { x.status = "queued"; x.error = ""; });
    els.progress.hidden = false;
    els.bar.classList.add("busy");
    els.fill.style.width = "0%";
    els.ptext.textContent = "Starting OCR engine…";
    render();

    const lang = els.lang.value, langName = els.lang.selectedOptions[0].textContent;
    let doneCount = 0, ok = 0, shown = 0, pass = 1;
    onOcrProgress = (m) => {
      if (m.status === "recognizing text") {
        els.bar.classList.remove("busy");
        shown = Math.max(shown, ((doneCount + m.progress) / pending.length) * 100);
        els.fill.style.width = shown + "%";
        els.ptext.textContent = `Reading image ${doneCount + 1} of ${pending.length}${pass === 2 ? " (double-checking)" : ""}… ${Math.round(m.progress * 100)}%`;
      } else {
        els.bar.classList.add("busy");
        els.ptext.textContent = /lang|traineddata/i.test(m.status)
          ? `Loading ${langName} language data (first use only)…` : "Starting OCR engine…";
      }
    };

    let w;
    try { w = await getWorker(lang); }
    catch (err) {
      console.error(err);
      const msg = "Could not load the OCR engine or language data. Check your internet connection (needed the first time) and try again.";
      pending.forEach((x) => { x.status = "error"; x.error = msg; });
      busy = false; els.progress.hidden = true; render(); toast(msg, "error");
      return;
    }

    for (const it of pending) {
      it.status = "busy";
      render();
      try {
        const r = await recognizeFile(w, it.file, (p) => { pass = p; });
        if (r.text) { Object.assign(it, { status: "done", text: r.text, conf: r.conf }); ok++; }
        else { it.status = "error"; it.error = "No readable text was found in this image."; }
      } catch (err) {
        console.error(err);
        it.status = "error"; it.error = "This image could not be processed. Try a clearer JPG or PNG.";
      }
      doneCount++; pass = 1;
    }
    busy = false;
    els.progress.hidden = true;
    render();
    toast(ok ? `Extracted text from ${ok} image${ok === 1 ? "" : "s"}.` : "No text could be extracted.", ok ? "success" : "error");
  }

  /* ---------- Events ---------- */
  els.drop.addEventListener("click", (e) => { if (!e.target.closest("button")) els.file.click(); });
  els.drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); els.file.click(); } });
  $("#browseBtn").addEventListener("click", () => els.file.click());
  els.file.addEventListener("change", () => { addFiles(els.file.files); els.file.value = ""; });

  ["dragenter", "dragover"].forEach((ev) => els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.remove("over"); }));
  els.drop.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));
  // Stop the browser from opening an image dropped outside the drop zone.
  ["dragover", "drop"].forEach((ev) => window.addEventListener(ev, (e) => e.preventDefault()));

  els.replace.addEventListener("change", () => {
    const file = els.replace.files[0];
    els.replace.value = "";
    const it = items.find((x) => x.id === replaceId);
    if (!file || !it) return;
    const err = validate(file);
    if (err) return toast(err, "error");
    URL.revokeObjectURL(it.url);
    Object.assign(it, { file, url: URL.createObjectURL(file), status: "ready", text: "", conf: 0, error: "" });
    render();
  });

  document.addEventListener("paste", (e) => {
    if (busy) return;
    const files = [...(e.clipboardData?.items || [])]
      .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
      .map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files.map((f, i) => {
      const ext = f.type === "image/jpeg" ? "jpg" : "png";
      return new File([f], f.name && f.name !== "image.png" ? f.name : `pasted-image-${Date.now()}-${i + 1}.${ext}`, { type: f.type });
    }));
    $("#app").scrollIntoView({ behavior: "smooth" });
  });

  $("#pasteBtn").addEventListener("click", async () => {
    if (!navigator.clipboard?.read) return toast("Your browser can't read the clipboard here. Press Ctrl + V instead.", "error");
    try {
      const found = [];
      for (const ci of await navigator.clipboard.read()) {
        const type = ci.types.find((t) => t === "image/png" || t === "image/jpeg");
        if (type) found.push(new File([await ci.getType(type)], `pasted-image-${Date.now()}-${found.length + 1}.${type === "image/png" ? "png" : "jpg"}`, { type }));
      }
      found.length ? addFiles(found) : toast("No PNG or JPG image found on the clipboard.", "error");
    } catch { toast("Clipboard access was blocked. Press Ctrl + V instead.", "error"); }
  });

  els.extract.addEventListener("click", extract);
  els.clear.addEventListener("click", () => { items.forEach((x) => URL.revokeObjectURL(x.url)); items.length = 0; render(); });

  const combined = () => items.filter((x) => x.status === "done")
    .map((x) => (items.length > 1 ? `===== ${x.file.name} =====\n` : "") + x.text).join("\n\n");
  $("#copyAll").addEventListener("click", () => copyText(combined()));
  $("#downloadAll").addEventListener("click", () => download("textify-extracted-text.txt", combined()));

  /* ---------- Load config.json (falls back to built-in defaults) ---------- */
  function applyConfig(c) {
    const up = c.upload || {}, o = c.ocr || {};
    CFG = {
      max_files: up.max_files ?? DEFAULTS.max_files,
      max_file_size_mb: up.max_file_size_mb ?? DEFAULTS.max_file_size_mb,
      default_language: o.default_language ?? DEFAULTS.default_language,
      languages: o.languages && o.languages.length ? o.languages : DEFAULTS.languages,
      ocr: { ...DEFAULTS.ocr, ...o },
    };
    els.lang.innerHTML = CFG.languages.map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join("");
    els.lang.value = CFG.default_language;
    $("#limits").textContent = `${CFG.max_files} images, ${CFG.max_file_size_mb} MB each`;
  }
  applyConfig({});
  fetch("config.json", { cache: "no-store" }).then((r) => r.json()).then(applyConfig).catch(() => {});
  if (!window.Tesseract) toast("The OCR engine could not load. Check your internet connection.", "error");
  window.addEventListener("beforeunload", () => { if (worker) worker.terminate(); });

  render();
})();
