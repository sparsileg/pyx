"use strict";
// batch.js — the Target strip, and the batch. Loaded before app.js, whose helpers it uses.
//
// The scripts marked "#gui target" work on images of the PixInsight project. What those images are is
// asked once, in the strip under the top bar, and kept for each project: which images, whether each
// is dual-band or broadband, its filter's bandwidths, and what they are of. The forms have only
// their own settings. Every command such a script is given has the strip's answers put into it
// (applyTarget), and one that is typed or run again sets the strip (readTarget).
//
// The batch is a list of steps, each one process on one image, with the image's answers from the strip
// and the form's settings as they were when it was added. Nothing in the strip changes a step later, and
// a step is run as it stands. The server checks the batch, says what each step does, and writes it to
// the file that pi-batch.sh is given.
//
// The first step can be a stacking run (Run WBPP), with a folder in place of an image. The images it will
// make are listed in the strip, so that the later steps can be set up before they exist.

// --- the target -----------------------------------------------------------------------------
const OBJECTS = [["nebula", "Nebula"], ["galaxy", "Galaxy"], ["cluster", "Cluster"]];
const TYPES = [["dual", "Dual-band"], ["broad", "Broadband"]];
const WIDTHS = /^\d+(\.\d+)?([ ,]+\d+(\.\d+)?)?$/;
let target = { images: {}, object: "nebula" };   // images[id] = { on, type: "dual", "broad" or "", width }

function savedTargets() {
  try { return JSON.parse(prefs.get("pi-gui.targets")) || {}; } catch { return {}; }
}
function loadTarget() {
  editing = null;   // its images were another project's
  target = { images: {}, object: "nebula", ...savedTargets()[project.path] };
  if (project.images.length === 1 && !Object.keys(target.images).length) imageOf(project.images[0].id).on = true;
}
function saveTarget() {
  if (project.path) prefs.set("pi-gui.targets", JSON.stringify({ ...savedTargets(), [project.path]: target }));
}
const imageOf = (id) => (target.images[id] ??= { on: false, type: "", width: "" });
const inProject = (id) => project.images.some((i) => i.id === id);
// The images ticked: the project's in its order, then those it doesn't have (typed, or gone since).
const ticked = () => [...project.images.map((i) => i.id), ...Object.keys(target.images).filter((id) => !inProject(id))]
  .filter((id) => target.images[id]?.on);

// An image with its type, as a command or a step has it; widths: for a dual-band one without its own.
function imageWord(id, widths = "") {
  const { type, width } = target.images[id], w = (width || "").trim() || widths;
  return id + (type ? ":" + type : "") + (type === "dual" && w ? ":" + w.replace(/[ ,]+/g, ",") : "");
}

function applyTarget(s, m) {
  if (s.batch) m.pos[s.args.findIndex((a) => a.name === "BATCH")] = batch.path;
  if (!s.target) return;
  m.pos[s.args.findIndex((a) => a.target)] = ticked().map((id) => shQuote(imageWord(id))).join(" ");
  for (const o of s.options) if (o.target) delete m.opts[o.long];
  if (target.object !== "nebula") m.opts["--object"] = target.object;
}

function readTarget(s, m) {
  if (s.batch) {
    const b = m.pos[s.args.findIndex((a) => a.name === "BATCH")];
    if (b && b !== batch.path) loadBatch(b);
  }
  if (!s.target) return;
  let words;
  try { words = shSplit(m.pos[s.args.findIndex((a) => a.target)] || ""); } catch { return; }
  if (!words.length) return;
  for (const i of Object.values(target.images)) i.on = false;
  for (const w of words) {
    const [id, kind, width] = w.split(":"), i = imageOf(id);
    i.on = true;
    if (kind === "dual" || kind === "broad") i.type = kind;
    else if (m.opts["--narrowband"] || m.opts["--ha-removal"]) i.type = "dual";
    if (i.type === "dual" && (kind || m.opts["--narrowband"])) i.width = (width || m.opts["--bandwidth"] || "").replace(",", " ");
  }
  if (OBJECTS.some(([o]) => o === m.opts["--object"])) target.object = m.opts["--object"];
  saveTarget();
  renderTarget();
}

// adding: for a step of the batch, which can work on an image that an earlier step makes.
function targetProblems(adding) {
  const out = [], on = ticked(), made = madeImages();
  if (!on.length) out.push("tick an image under Target");
  for (const id of on) {
    const i = target.images[id];
    if (!inProject(id) && !(adding && made.has(id))) {
      if (made.has(id)) out.push(`${id} isn't there until step ${made.get(id) + 1} of the batch has made it`);
      else if (!project.error) out.push(`the project has no image ${id}`);
    }
    else if (!i.type) out.push(`say whether ${id} is dual-band or broadband`);
    else if (i.type === "dual" && i.width?.trim() && !WIDTHS.test(i.width.trim())) out.push(`${id}: bandwidths such as 15 35`);
  }
  return out;
}

const segment = (label, items, value, choose, mark) => h("div", { class: "seg small", role: "radiogroup", "aria-label": label },
  items.map(([v, t]) => h("button", { type: "button", role: "radio", text: t, class: mark === v ? "hint" : "",
    "aria-checked": String(v === value), onclick: () => choose(v) })));

function renderTarget() {
  const box = $("#target"), s = current?.script;
  box.hidden = !s?.target && !s?.process;   // Run WBPP has only the batch's row
  if (box.hidden) return;
  const changed = () => { saveTarget(); renderTarget(); current.fromForm(); };
  const shown = s.options.find((o) => o.long === "--bandwidth")?.shown;
  const made = madeImages();
  const ids = [...new Set([...project.images.map((i) => i.id), ...made.keys(), ...ticked()])];
  const rows = ids.map((id) => {
    const i = target.images[id] || {}, maker = batch.steps[made.get(id)], info = project.images.find((x) => x.id === id) || (maker && (maker.guesses?.[id] || {}));
    const tick = h("label", { class: "t-name" }, h("input", { type: "checkbox", checked: !!i.on,
      onchange: (e) => {
        const x = imageOf(id);
        x.on = e.target.checked;
        if (maker?.image && !x.type) [, x.type = "", x.width = ""] = maker.image.replace(",", " ").split(":");   // as the image it's made from
        if (!info && !x.on) delete target.images[id];
        changed();
      } }), id);
    const kids = [tick];
    if (!info) kids.push(h("small", { class: "ask", text: "not in the project" }));
    else if (i.on) {
      const guess = !i.type && info.type;
      kids.push(segment(`${id}: image type`, TYPES, i.type, (v) => { imageOf(id).type = v; changed(); }, guess));
      if (i.type === "dual") kids.push(h("input", { type: "text", class: "t-width", spellcheck: "false", value: i.width || "",
        placeholder: shown || "3", "aria-label": `${id}: filter bandwidths`,
        title: "The filter's bandwidths in nm: Ha then OIII, such as 15 35, or one for both",
        oninput: (e) => { imageOf(id).width = e.target.value; saveTarget(); current.fromForm(); } }), h("small", { text: "nm" }));
      if (!i.type) kids.push(h("small", { class: "ask", text: guess
        ? `${TYPES.find(([t]) => t === guess)[1]}, by ${info.why}? Click to confirm` : "Which is it?" }));
    }
    if (maker) kids.push(h("small", { text: `made by step ${made.get(id) + 1}` }));
    return h("div", { class: "t-image" + (i.on ? " on" : "") }, kids);
  });
  const none = !project.path ? h("button", { type: "button", class: "btn small warn", onclick: chooseProject }, "Choose a PixInsight project…")
    : h("small", { class: "ask", text: project.error || "The project has no images." });
  const chips = batch.steps.flatMap((b, n) => [n ? "›" : null, h("button", { type: "button", class: "chip step" + (b.on ? "" : " off") + (editing?.index === n ? " editing" : ""),
    title: b.text + "\nClick to change it", onclick: () => editStep(n) }, `${n + 1} ${stepName(b)}`)]);
  const batchScript = scripts.find((x) => x.batch);
  box.replaceChildren(
    ...(!s.target ? [] : [h("div", { class: "t-row" }, h("h3", { text: "Target" }), h("div", { class: "t-images" }, rows.length ? rows : none),
      h("div", { class: "t-object" }, segment("Target type", OBJECTS, target.object, (v) => { target.object = v; changed(); })))]),
    ...(batchScript ? [h("div", { class: "t-row" }, h("h3", { text: "Batch" }), h("div", { class: "t-steps" },
      chips.length ? chips : h("small", { text: !s.target ? "Empty. Set up the stacking below, then press Add to batch." : "Empty. Tick an image, set up a process below, then press Add to batch." })),
    h("button", { type: "button", class: "btn small", onclick: openBatch }, "Open batch"))] : []));
}

// --- the batch ------------------------------------------------------------------------------
// steps: { process, script, title, image (with its type), view (its name), object, args, text, on,
// makes (the images it adds) }, as the server gives them; a stacking step has folder, images and guesses (what
// type each image is likely to be) in place of image and object; path: the file with
// them that a job runs; kept: its path when it was last saved or loaded by name.
let batch = { name: "", steps: [], path: "", warnings: [], kept: "" };
let editing = null;        // the step in the form and the strip: { index, script, was: the strip before }
let batchNames = [];       // the saved ones
let batchQueue = Promise.resolve(), batchBusy = 0;   // one change after another, each on the last one's result

function takeBatch(d, kept) {
  batch = { name: d.name, steps: d.steps, path: d.path, warnings: d.warnings, kept: kept ? d.path : batch.kept };
  if (d.names) batchNames = d.names;
  prefs.set("pi-gui.batch", JSON.stringify({ name: batch.name, kept: batch.kept,
    steps: batch.steps.map(({ process, image, object, folder, images, args, on }) => ({ process, image, object, folder, images, args, on })) }));
}
function batchCall(work) {
  batchBusy++;
  const done = batchQueue.then(async () => {
    try { await work(); banner(""); return true; } catch (e) { banner(e.message); return false; }
    finally {
      batchBusy--;
      renderTarget();
      if (current?.script.batch) current.fromForm(); else if (current?.script.target) current.refresh();
    }
  });
  batchQueue = done;
  return done;
}
const changeBatch = (change, name) => batchCall(async () => {
  const steps = structuredClone(batch.steps);
  change(steps);
  takeBatch(await api("/api/batch", { name: name ?? batch.name, steps }));
});
const unsaved = () => batch.steps.length && batch.path !== batch.kept;
const mayReplace = () => !unsaved() || confirm("The batch on the page isn't saved. Replace it?");
function loadBatch(which) {
  if (!mayReplace()) return;
  endEdit();
  batchCall(async () => takeBatch(await api("/api/batch?which=" + encodeURIComponent(which)), true));
}
function saveBatch(name, replace) {
  return batchCall(async () => {
    try { takeBatch(await api("/api/batch/save", { name, steps: batch.steps, replace }), true); }
    catch (e) {
      if (e.status !== 409 || !confirm(`Replace the saved batch ${name}?`)) throw e;
      takeBatch(await api("/api/batch/save", { name, steps: batch.steps, replace: true }), true);
    }
  });
}
async function startBatch() {
  let was = {};
  try { was = JSON.parse(prefs.get("pi-gui.batch")) || {}; } catch { /* none */ }
  try { batchNames = (await api("/api/batches")).names; } catch { /* none */ }
  if (!was.steps?.length || !was.steps.every((b) => b.image || b.images)) return;   // from before steps had images
  try { takeBatch(await api("/api/batch", { name: was.name, steps: was.steps })); batch.kept = was.kept || ""; }
  catch (e) { banner("The batch couldn't be brought back: " + e.message); }
}
function batchProblems() {
  if (batchBusy) return ["checking the batch"];
  if (!batch.steps.some((b) => b.on)) return ["add a step to the batch"];
  if (!project.path || project.error) return [];
  // As missing_image in batch.py, which checks again.
  const have = new Set(project.images.map((i) => i.id)), out = [];
  batch.steps.forEach((b, n) => {
    if (!b.on) return;
    if (b.process === "stack") {
      for (const id of b.makes) {
        if (have.has(id)) out.push(`step ${n + 1}: the project has an image ${id} already; delete or rename it in PixInsight first`);
        have.add(id);
      }
      return;
    }
    if (!have.has(b.view)) out.push(`step ${n + 1}: ` + (batch.steps.slice(n).some((x) => x.on && x.makes.includes(b.view))
      ? `${b.view} is made by a later step` : `the project has no image ${b.view}`));
    for (const id of b.makes) {
      if (have.has(id) && batch.steps.slice(n + 1).some((x) => x.on && x.view === id))
        out.push(`step ${n + 1}: there is an image ${id} already, so a new one can't be made for the later steps`);
      have.add(id);
    }
  });
  return out;
}
// The images that the batch will make and the project doesn't have: each with the index of its step.
// While a step is edited, only those made before it.
function madeImages() {
  const out = new Map();
  batch.steps.slice(0, editing?.index).forEach((b, n) => {
    if (b.on) for (const id of b.makes) if (!inProject(id) && !out.has(id)) out.set(id, n);
  });
  return out;
}

// The form's settings as a step: the command without what the strip and each run decide.
function formArgs() {
  const s = current.script, m = structuredClone(current.model);
  for (const o of s.options) if (o.target || ["--timeout", "--dry-run", "--to-project"].includes(o.long)) delete m.opts[o.long];
  s.args.forEach((a, i) => { if (a.target) m.pos[i] = ""; });
  return tokensFrom(s, m);
}
// A step is edited in its process's form, with its image in the strip, which afterwards is as it was.
function editStep(n) {
  const b = batch.steps[n], s = scripts.find((x) => x.name === b.script);
  if (!s) return;
  endEdit();
  editing = { index: n, script: s.name, was: structuredClone(target) };
  if (b.process === "stack") return selectScript(s, [s.name, ...b.args, "--to-project"].map(shQuote).join(" "), b.folder);
  target.object = b.object;
  selectScript(s, [s.name, ...b.args, "--object", b.object, b.image].map(shQuote).join(" "));
}
function endEdit() {
  if (!editing) return;
  target = editing.was;
  editing = null;
  saveTarget();
}
const openBatch = () => selectScript(scripts.find((x) => x.batch));
function batchButtons() {
  const s = current.script, widths = s.options.find((o) => o.long === "--bandwidth")?.shown || "3";
  // The form's settings on each image ticked. A dual-band image without bandwidths gets those in use now.
  const made = () => ticked().map((id) => ({ process: s.process, image: imageWord(id, widths), object: target.object, args: formArgs(), on: true }));
  const refused = (one) => {
    const p = targetProblems(true);
    if (!p.length && one && ticked().length > 1) p.push("a step has one image: tick only that one");
    banner(p.length ? cap(p.join("; ")) : "");
    return p.length > 0;
  };
  if (s.process === "stack") return stackButtons(s);
  if (!editing) return h("button", { type: "button", class: "btn", title: "Add this process, on the image ticked and with these settings, to the end of the batch; with more than one ticked, a step for each",
    onclick: () => { if (!refused()) { const add = made(); changeBatch((steps) => steps.push(...add)); } } }, "+ Add to batch");
  const n = editing.index;
  return [h("button", { type: "button", class: "btn", onclick: async () => {
    if (refused(true)) return;
    const [step] = made();
    if (await changeBatch((steps) => { steps[n] = { ...step, on: steps[n].on }; })) openBatch();
  } }, `Update step ${n + 1} of the batch`),
  h("button", { type: "button", class: "btn ghost", onclick: openBatch }, "Cancel")];
}

// A stacking run goes first, and there is one at most. The server works out its images from the frames.
function stackButtons(s) {
  const step = () => ({ process: s.process, folder: current.cwd().trim(), args: formArgs(), on: true });
  const refused = () => {
    const m = current.model, p = [];
    for (const o of ["--gui", "--correct", "--learn"]) if (m.opts[o]) p.push(`${o} doesn't go in a batch`);
    if (m.pos.some(Boolean)) p.push("give the folder in its field, not in the command");
    if (m.extra.length) p.push(`not in ${s.name}'s help: ${m.extra.join(" ")}`);
    if (!editing && batch.steps.some((b) => b.process === "stack")) p.push("the batch has a stacking step already: click it to change it");
    banner(p.length ? cap(p.join("; ")) : "");
    return p.length > 0;
  };
  if (!editing) return h("button", { type: "button", class: "btn", title: "Add this stacking run to the batch, as its first step; its masters are added to the project for the steps after it",
    onclick: () => { if (!refused()) { const add = step(); changeBatch((steps) => steps.unshift(add)); } } }, "+ Add to batch");
  const n = editing.index;
  return [h("button", { type: "button", class: "btn", onclick: async () => {
    if (refused()) return;
    const add = step();
    if (await changeBatch((steps) => { steps[n] = { ...add, on: steps[n].on }; })) openBatch();
  } }, `Update step ${n + 1} of the batch`),
  h("button", { type: "button", class: "btn ghost", onclick: openBatch }, "Cancel")];
}

// A step in few words: "duo · Sharpening", "Run WBPP: duo and ircut".
const stepName = (b) => b.process === "stack" ? `${b.title}: ${b.view}` : `${b.view} · ${b.title}`;

// What a step was told of its image: "Dual-band, 15 and 35 nm; nebula".
function imageText(b) {
  if (b.process === "stack") return b.folder;
  const [, type, widths] = b.image.split(":"), names = Object.fromEntries([...TYPES, ...OBJECTS]);
  return [type && names[type] + (widths ? `, ${widths.replace(",", " and ")} nm` : ""), names[b.object].toLowerCase()].filter(Boolean).join("; ");
}

function renderBatch(box) {
  if (box.contains(document.activeElement) && document.activeElement.matches("input[type=text]") && !batchBusy && box.dataset.path === batch.path) return;
  box.dataset.path = batch.path;
  const move = (n, by) => changeBatch((st) => st.splice(n + by, 0, ...st.splice(n, 1)));
  const button = (text, title, onclick, disabled) => h("button", { type: "button", class: "btn small ghost", title, "aria-label": title, onclick, disabled }, text);
  const rows = batch.steps.map((b, n) => h("li", { class: b.on ? "" : "off" },
    h("label", { class: "switch", title: b.on ? "On: click to leave this step out" : "Off: click to put it back" },
      h("input", { type: "checkbox", checked: b.on, "aria-label": `Step ${n + 1} on`, onchange: (e) => { const on = e.target.checked; changeBatch((st) => { st[n].on = on; }); } }),
      h("span", { class: "track" })),
    h("div", { class: "b-text" }, h("b", { text: `${n + 1}. ${stepName(b)}` }), h("small", { text: imageText(b) }), h("small", { text: cap(b.text) })),
    button("↑", `Move step ${n + 1} up`, () => move(n, -1), n === 0 || batch.steps[n - 1].process === "stack"),
    button("↓", `Move step ${n + 1} down`, () => move(n, 1), n === batch.steps.length - 1 || b.process === "stack"),
    button("Edit", `Change step ${n + 1}`, () => editStep(n)),
    button("×", `Remove step ${n + 1}`, () => changeBatch((st) => st.splice(n, 1)))));
  const name = h("input", { type: "text", spellcheck: "false", value: batch.name, placeholder: "a name for it", "aria-label": "Batch name" });
  const saved = h("select", { "aria-label": "Saved batches" }, batchNames.length ? null : h("option", { value: "", text: "none saved yet" }),
    batchNames.map((x) => h("option", { value: x, text: x })));
  if (batchNames.includes(batch.name)) saved.value = batch.name;
  box.replaceChildren(
    rows.length ? h("ol", { class: "b-steps" }, rows)
      : h("p", { class: "desc", text: "No steps yet. Choose a process above, tick an image, set the process up, and press Add to batch; then come back here." }),
    ...batch.warnings.map((w) => h("div", { class: "note warn", text: w })),
    h("div", { class: "line" }, name,
      h("button", { type: "button", class: "btn", disabled: !rows.length, onclick: () => saveBatch(name.value.trim()) }, "Save"),
      h("small", { text: !rows.length ? "" : unsaved() ? "not saved" : "saved" }),
      h("button", { type: "button", class: "btn ghost", disabled: !rows.length, title: "Take out all the steps",
        onclick: () => { if (mayReplace()) changeBatch((st) => st.splice(0), ""); } }, "Clear")),
    h("div", { class: "line" }, saved,
      h("button", { type: "button", class: "btn", disabled: !batchNames.length, onclick: () => loadBatch(saved.value) }, "Load"),
      h("button", { type: "button", class: "btn ghost", disabled: !batchNames.length, onclick: () => {
        const x = saved.value;
        if (confirm(`Delete the saved batch ${x}?`)) batchCall(async () => { batchNames = (await api("/api/batch/delete", { name: x })).names; });
      } }, "Delete")));
}
