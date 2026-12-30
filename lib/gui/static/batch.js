"use strict";
// batch.js — the Target strip, and the batch. Loaded before app.js, whose helpers it uses.
//
// The scripts marked "#gui target" work on images of the PixInsight project. What those images are is
// asked once, in the strip under the top bar, and kept for each project: which images, whether each
// is dual-band or broadband, its filter's bandwidths, and what they are of. The forms have only
// their own settings. Every command such a script is given has the strip's answers put into it
// (applyTarget), and one that is typed or run again sets the strip (readTarget).
//
// The batch is a list of steps, each one process with its settings and no images. The server
// checks it, says what each step does, and writes it to the file that pi-batch.sh is given.

// --- the target -----------------------------------------------------------------------------
const OBJECTS = [["nebula", "Nebula"], ["galaxy", "Galaxy"], ["cluster", "Cluster"]];
const TYPES = [["dual", "Dual-band"], ["broad", "Broadband"]];
const WIDTHS = /^\d+(\.\d+)?([ ,]+\d+(\.\d+)?)?$/;
let target = { images: {}, object: "nebula" };   // images[id] = { on, type: "dual", "broad" or "", width }

function savedTargets() {
  try { return JSON.parse(prefs.get("pi-gui.targets")) || {}; } catch { return {}; }
}
function loadTarget() {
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

function applyTarget(s, m) {
  const words = ticked().map((id) => {
    const { type, width } = target.images[id], w = (width || "").trim();
    return id + (type ? ":" + type : "") + (type === "dual" && w ? ":" + w.replace(/[ ,]+/g, ",") : "");
  });
  m.pos[s.args.findIndex((a) => a.target)] = words.map(shQuote).join(" ");
  for (const o of s.options) if (o.target) delete m.opts[o.long];
  if (target.object !== "nebula") m.opts["--object"] = target.object;
  if (s.batch) m.pos[s.args.findIndex((a) => a.name === "BATCH")] = batch.path;
}

function readTarget(s, m) {
  if (s.batch) {
    const b = m.pos[s.args.findIndex((a) => a.name === "BATCH")];
    if (b && b !== batch.path) loadBatch(b);
  }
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

function targetProblems() {
  const out = [], on = ticked();
  if (!on.length) out.push("tick an image under Target");
  for (const id of on) {
    const i = target.images[id];
    if (!inProject(id)) { if (!project.error) out.push(`the project has no image ${id}`); }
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
  box.hidden = !s?.target;
  if (box.hidden) return;
  const changed = () => { saveTarget(); renderTarget(); current.fromForm(); };
  const shown = s.options.find((o) => o.long === "--bandwidth")?.shown;
  const ids = [...project.images.map((i) => i.id), ...ticked().filter((id) => !inProject(id))];
  const rows = ids.map((id) => {
    const i = target.images[id] || {}, info = project.images.find((x) => x.id === id);
    const tick = h("label", { class: "t-name" }, h("input", { type: "checkbox", checked: !!i.on,
      onchange: (e) => { imageOf(id).on = e.target.checked; if (!info && !e.target.checked) delete target.images[id]; changed(); } }), id);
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
    return h("div", { class: "t-image" + (i.on ? " on" : "") }, kids);
  });
  const none = !project.path ? h("button", { type: "button", class: "btn small warn", onclick: chooseProject }, "Choose a PixInsight project…")
    : h("small", { class: "ask", text: project.error || "The project has no images." });
  const steps = batch.steps.flatMap((b, n) => [n ? "›" : null, h("button", { type: "button", class: "chip step" + (b.on ? "" : " off") + (editing?.index === n ? " editing" : ""),
    title: b.text + "\nClick to change it", onclick: () => editStep(n) }, `${n + 1} ${b.title}`)]);
  const batchScript = scripts.find((x) => x.batch);
  box.replaceChildren(
    h("div", { class: "t-row" }, h("h3", { text: "Target" }), h("div", { class: "t-images" }, rows.length ? rows : none),
      h("div", { class: "t-object" }, segment("Target type", OBJECTS, target.object, (v) => { target.object = v; changed(); }))),
    ...(batchScript ? [h("div", { class: "t-row" }, h("h3", { text: "Batch" }), h("div", { class: "t-steps" },
      steps.length ? steps : h("small", { text: "Empty. Set up a process below, then press Add to batch." })),
    s.batch ? null : h("button", { type: "button", class: "btn small", onclick: () => selectScript(batchScript) }, "Open batch"))] : []));
}

// --- the batch ------------------------------------------------------------------------------
// steps: { process, script, title, args, text, on }, as the server gives them; path: the file with
// them that a job runs; kept: its path when it was last saved or loaded by name.
let batch = { name: "", steps: [], path: "", warnings: [], kept: "" };
let editing = null;        // the step whose settings are in the form: { index, script }
let batchNames = [];       // the saved ones
let batchQueue = Promise.resolve(), batchBusy = 0;   // one change after another, each on the last one's result

function takeBatch(d, kept) {
  batch = { name: d.name, steps: d.steps, path: d.path, warnings: d.warnings, kept: kept ? d.path : batch.kept };
  if (d.names) batchNames = d.names;
  prefs.set("pi-gui.batch", JSON.stringify({ name: batch.name, kept: batch.kept,
    steps: batch.steps.map(({ process, args, on }) => ({ process, args, on })) }));
}
function batchCall(work) {
  batchBusy++;
  const done = batchQueue.then(async () => {
    try { await work(); banner(""); return true; } catch (e) { banner(e.message); return false; }
    finally {
      batchBusy--;
      renderTarget();
      if (current?.script.target) { if (current.script.batch) current.fromForm(); else current.refresh(); }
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
  editing = null;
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
  if (!was.steps?.length) return;
  try { takeBatch(await api("/api/batch", { name: was.name, steps: was.steps })); batch.kept = was.kept || ""; }
  catch (e) { banner("The batch couldn't be brought back: " + e.message); }
}
function batchProblems() {
  if (batchBusy) return ["checking the batch"];
  return batch.steps.some((b) => b.on) ? [] : ["add a step to the batch"];
}

// The form's settings as a step: the command without what the strip and each run decide.
function formArgs() {
  const s = current.script, m = structuredClone(current.model);
  for (const o of s.options) if (o.target || o.long === "--timeout" || o.long === "--dry-run") delete m.opts[o.long];
  s.args.forEach((a, i) => { if (a.target) m.pos[i] = ""; });
  return tokensFrom(s, m);
}
function editStep(n) {
  const b = batch.steps[n], s = scripts.find((x) => x.name === b.script);
  if (!s) return;
  editing = { index: n, script: s.name };
  selectScript(s, [s.name, ...b.args].map(shQuote).join(" "));
}
const openBatch = () => selectScript(scripts.find((x) => x.batch));
function batchButtons() {
  const s = current.script, step = () => ({ process: s.process, args: formArgs(), on: true });
  if (!editing) return h("button", { type: "button", class: "btn", title: "Add this process, with these settings, to the end of the batch",
    onclick: () => changeBatch((steps) => steps.push(step())) }, "+ Add to batch");
  const n = editing.index;
  return [h("button", { type: "button", class: "btn", onclick: async () => {
    if (await changeBatch((steps) => { steps[n] = { ...step(), on: steps[n].on }; })) openBatch();
  } }, `Update step ${n + 1} of the batch`),
  h("button", { type: "button", class: "btn ghost", onclick: openBatch }, "Cancel")];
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
    h("div", { class: "b-text" }, h("b", { text: `${n + 1}. ${b.title}` }), h("small", { text: cap(b.text) })),
    button("↑", `Move step ${n + 1} up`, () => move(n, -1), n === 0),
    button("↓", `Move step ${n + 1} down`, () => move(n, 1), n === batch.steps.length - 1),
    button("Edit", `Change step ${n + 1}`, () => editStep(n)),
    button("×", `Remove step ${n + 1}`, () => changeBatch((st) => st.splice(n, 1)))));
  const name = h("input", { type: "text", spellcheck: "false", value: batch.name, placeholder: "a name for it", "aria-label": "Batch name" });
  const saved = h("select", { "aria-label": "Saved batches" }, batchNames.length ? null : h("option", { value: "", text: "none saved yet" }),
    batchNames.map((x) => h("option", { value: x, text: x })));
  if (batchNames.includes(batch.name)) saved.value = batch.name;
  box.replaceChildren(
    rows.length ? h("ol", { class: "b-steps" }, rows)
      : h("p", { class: "desc", text: "No steps yet. Choose a process above, set it up, and press Add to batch; then come back here." }),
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
