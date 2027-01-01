#!/usr/bin/env python3
"""batch.py — the jobs of pyx's processes on a PixInsight project's images: read their options, or a batch
file of several processes, into the job pjsr/core.js runs; say what it would do; and report what it did.
Every process script (pis_process in pi-common.sh) and the page (gui/server.py) uses it, so all read the
same settings: those in pjsr/processes.json.

A batch is a JSON file: {"pyx_batch": 2, "name": "...", "steps": [{"process": "sharpen", "image":
"duo:dual:15,35", "object": "nebula", "settings": {"stars": 0.5}, "on": true}, ...]}. Each step is one process on
one image, with the settings that differ from the defaults, and the steps run in the order they are in.
An image to work on is written VIEW, VIEW:broad, VIEW:dual or VIEW:dual:HA,OIII (bandwidths in nm).

The first step can be a stacking run instead: {"process": "stack", "folder": "/a/session/or/project", "images":
["duo", "ircut"], "settings": {...}}. Its images are those that WBPP will make of the folder's frames, named after
their filters. pi-wbpp.sh runs it, before the project is opened for the other steps (pis_process in
pi-common.sh), and refuses to when the folder would give other images than these."""
import importlib.util
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
LIST = os.path.join(ROOT, "pjsr", "processes.json")
with open(LIST, encoding="utf-8") as _f:
    PROCESSES = json.load(_f)
OBJECTS = ("nebula", "galaxy", "cluster")
NUMBER = re.compile(r"^-?(\d+(\.\d+)?|\.\d+)$")
PLACE = re.compile(r"^ *(\d+(?:\.\d+)?) *, *(\d+(?:\.\d+)?) *$")
VIEW = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
SESSION = re.compile(r"-sess-[0-9]{8}$")
STACK = "stack"
USAGE = 64   # exit code of the "job" command: show the script's usage before the error


class Problem(Exception):
    """Something wrong with the options or the batch file; usage: show the script's usage too."""
    def __init__(self, text, usage=False):
        super().__init__(text)
        self.usage = usage


def words(items):
    items = [str(i) for i in items]
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def num(v):
    return f"{v:g}"


# --- settings -----------------------------------------------------------------

def default_of(s):
    return {"on": True, "off": False}.get(s["type"], s.get("default"))


def value_of(s, text):
    """A setting's value from its text on the command line, or as it stands in a batch file."""
    name = s["option"]
    if s["type"] in ("on", "off"):
        if not isinstance(text, bool):
            raise Problem(f"{name}: true or false, not {text}")
        return text
    if s["type"] == "choice":
        for c in s["choices"]:
            if text == c or str(text) == str(c):
                return c
            if not isinstance(c, str) and NUMBER.match(str(text)) and float(text) == c:
                return c
        raise Problem(f"{name}: " + ("one of " if len(s["choices"]) > 1 else "only ") + words(s["choices"]) + f", not {text}")
    if s["type"] == "text":
        if not isinstance(text, str) or not text.strip() or "\n" in text:
            raise Problem(f"{name}: it has no value")
        return text
    if NUMBER.match(str(text)) and not isinstance(text, bool):
        v = float(text)
        if s["min"] <= v <= s["max"] and not (s.get("whole") and v != int(v)):
            return int(v) if v == int(v) else v
    raise Problem(f"{name}: a {'whole ' if s.get('whole') else ''}number from {num(s['min'])} to {num(s['max'])}, not {text}")


def places(text):
    """Places in an image, "X,Y; X,Y": the same text, tidied."""
    found = [PLACE.match(p) for p in text.split(";") if p.strip()]
    if not found or not all(found):
        raise Problem(f'--at: places in pixels, such as "2391,979; 1150,4138", not {text}')
    return "; ".join(f"{m[1]},{m[2]}" for m in found)


def settle(process, given):
    """The settings given, checked, without those that are at their defaults or don't matter."""
    declared = {s["key"]: s for s in PROCESSES[process]["settings"]}
    for k in given:
        if k not in declared:
            raise Problem(f"{PROCESSES[process]['title']} has no setting {k}")
    out = {}
    for k, s in declared.items():
        need = s.get("needs")
        if k not in given or given[k] is None or (need and not given.get(need, default_of(declared[need]))):
            continue
        v = value_of(s, given[k])
        if v != default_of(s):
            out[k] = v
    if "at" in out:
        out["at"] = places(out["at"])
    if process == "gradient-color":
        full = complete(process, out)
        if not any(full[k] for k in ("solve", "correctBlur", "haRemoval", "spfc", "mgc", "spcc")):
            raise Problem("--no-solve, --no-bxt, --no-spfc, --no-mgc and --no-spcc: nothing to do")
    return out


def complete(process, settings):
    """All of a process's settings, those not given at their defaults."""
    return {s["key"]: settings.get(s["key"], default_of(s)) for s in PROCESSES[process]["settings"]}


def step_args(step):
    """A step's settings as its script's options."""
    out = []
    for s in PROCESSES[step["process"]]["settings"]:
        if s["key"] in step["settings"]:
            v = step["settings"][s["key"]]
            out += [s["option"]] if s["type"] in ("on", "off") else [s["option"], str(v)]
    return out


# --- targets ------------------------------------------------------------------

def bandwidths(text, name="--bandwidth"):
    m = re.match(r"^ *(\d+(?:\.\d+)?)(?: *[, ] *(\d+(?:\.\d+)?))? *$", text)
    if not m:
        raise Problem(f'{name}: nanometres, one number or two (Ha then OIII, such as "15 35"), not {text}')
    return float(m[1]), float(m[2] or m[1])


def config_bandwidths():
    text = os.environ.get("PI_DUO_BANDWIDTH", "")
    if not text.strip():
        return None
    if not re.match(r"^ *\d+(\.\d+)? +\d+(\.\d+)? *$", text):
        raise Problem(f'PI_DUO_BANDWIDTH: two bandwidths in nm, Ha then OIII, such as "15 35", not {text}')
    return bandwidths(text)


def split_image(a):
    """An image as written: (view, "dual", "broad" or "", bandwidths or "")."""
    view, _, rest = a.partition(":")
    kind, _, own = rest.partition(":")
    if not VIEW.match(view):
        raise Problem(f"not an image identifier: {view} (letters, digits and _)")
    if a.endswith(":") or (rest and kind not in ("dual", "broad")) or (own and kind == "broad"):
        raise Problem(f"{a}: after the image's name, :broad, :dual or :dual:HA,OIII")
    if own:
        bandwidths(own, a)
    return view, kind, own


def target_of(a, obj, narrowband=False, widths=None):
    """The target core.js takes for an image as written; narrowband, widths: for one that doesn't say."""
    view, kind, own = split_image(a)
    t = {"view": view, "narrowband": kind == "dual" or (not kind and narrowband), "object": obj}
    if t["narrowband"]:
        w = bandwidths(own, a) if own else widths or config_bandwidths()
        if w:
            t["haWidth"], t["oiiiWidth"] = w
    return t


def targets_of(args, narrowband, bandwidth, obj):
    """The images a single process works on."""
    out, widths = [], bandwidths(bandwidth) if bandwidth is not None else None
    for a in args:
        t = target_of(a, obj, narrowband, widths)
        if any(o["view"] == t["view"] for o in out):
            raise Problem(f"{t['view']} is given twice")
        out.append(t)
    if widths and not any(t["narrowband"] for t in out):
        raise Problem("--bandwidth is for --narrowband")
    return out


# --- stacking -----------------------------------------------------------------

def image_name(filt):
    """The name in the project of the master of a filter's frames: as imageName in pjsr/wbpp-load.js."""
    name = re.sub(r"[^A-Za-z0-9_]+", "_", filt.strip()).strip("_")
    if name in ("", "NoFilter"):
        return "master"
    return "_" + name if name[0].isdigit() else name


def stack_images(folder):
    """The images WBPP should make of the frames in a session or project folder, by the frames' headers.
    pi-wbpp.sh compares them with WBPP's own groups before it runs."""
    spec = importlib.util.spec_from_file_location("select_lights", os.path.join(ROOT, "lib", "select-lights.py"))
    lights = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(lights)
    if not os.path.isdir(folder):
        raise Problem(f"no such folder: {folder}")
    # The folders that pi-wbpp.sh loads: see pis_find_scope.
    top = up = os.path.realpath(folder)
    while up != "/" and not SESSION.search(up):
        up = os.path.dirname(up)
    tops = [up] if up != "/" else sorted(e.path for e in os.scandir(top) if e.is_dir() and SESSION.search(e.name)) or [top]
    found = {}
    try:
        for t in tops:
            for path, h in lights.images(t, lights.EXTS["fit"] + lights.EXTS["xisf"]):
                if lights.is_light(path, h):
                    found.setdefault(image_name(h.get("FILTER", "")), set()).add(
                        lights.number(h.get("EXPTIME") or h.get("EXPOSURE")) or 0)
    except (OSError, ValueError, lights.ET.ParseError) as e:
        raise Problem(f"could not read the frames in {folder}: {e}")
    if not found:
        raise Problem(f"no light frames in {folder}")
    for name, exposures in found.items():
        if max(exposures) - min(exposures) > 2:    # WBPP's own tolerance
            raise Problem(f"{name}: frames of {words(f'{e:g} s' for e in sorted(exposures))} are stacked separately, "
                          "and a batch can't tell two images of one filter apart; choose one session")
    return sorted(found)


def stack_mismatch(expected, got):
    """What is wrong when WBPP is about to make the images got; "" when they are those a step expects."""
    twice = sorted({g for g in got if got.count(g) > 1})
    if twice:
        return f"WBPP would make more than one image {words(twice)}, and the batch's later steps can't tell them apart"
    if set(got) != set(expected):
        return (f"WBPP would make {words(sorted(got)) if got else 'no image'} of these frames, but the batch's step says "
                f"{words(expected)}; open the step with Edit and press Update")
    return ""


def describe_stack(settings):
    """A stacking run's settings, in words."""
    s = complete(STACK, settings)
    parts = ["no drizzle" if s["drizzle"] == "none" else f"drizzle {s['drizzle']}x"]
    parts += [text for on, text in [(s["gradient"], "gradient correction"), (not s["reject"], "rejected frames too"),
                                    (s["rawFlats"], "raw flats too"), (s["template"] != "CC", f"icon {s['template']}"),
                                    (s["icons"], f"icons from {s['icons']}"), (not s["learn"], "timings not learned")] if on]
    return ", ".join(parts)


def stacked(job, add, level, text):
    """The job after its stacking run: the masters to add, without the steps on images that weren't made."""
    stack, have = job["stack"], {a["id"] for a in add}
    gone, steps, left = set(stack["images"]) - have, [], []
    stack.update(level=level, text=text, images=sorted(have), missing=sorted(gone))
    for s in job["steps"]:
        if s["target"]["view"] in gone:
            left.append(f"{s['title']} on {s['target']['view']}")
            gone.update(s["makes"])
        else:
            steps.append(s)
    job.update(add=add, steps=steps, left=left, copies=len(add) + sum(copies(s) for s in steps))


# --- options and batch files --------------------------------------------------

def parse(process, args):
    """A script's arguments: (its settings, the common options, what is left). process: None for
    pi-batch.sh, whose steps say themselves what their images are."""
    by_option = {s["option"]: s for s in PROCESSES[process]["settings"]} if process else {}
    given, common, rest = {}, {"narrowband": False, "bandwidth": None, "object": "nebula", "timeout": None, "dry": False}, []
    args, images = list(args), process not in (None, STACK)
    while args:
        a = args.pop(0)
        s = by_option.get(a)
        if s and s["type"] in ("on", "off"):
            given[s["key"]] = s["type"] == "off"
        elif s or a == "--timeout" or (images and a in ("--bandwidth", "--object")):
            if not args:
                raise Problem(f"option {a} needs a value")
            if s:
                given[s["key"]] = args.pop(0)
            else:
                common[a[2:]] = args.pop(0)
        elif images and a == "--narrowband":
            common["narrowband"] = True
        elif a in ("-n", "--dry-run"):
            common["dry"] = True
        elif a.startswith("-"):
            raise Problem(f"unknown option: {a}", usage=True)
        else:
            rest.append(a)
    if common["object"] not in OBJECTS:
        raise Problem(f"--object: one of {words(OBJECTS)}, not {common['object']}")
    if common["timeout"] is not None:
        if not re.match(r"^[1-9]\d*$", common["timeout"]):
            raise Problem(f"--timeout: a number of seconds, not {common['timeout']}")
        common["timeout"] = int(common["timeout"])
    return settle(process, given) if process else {}, common, rest


def check_stack(s):
    """A batch file's stacking step, checked."""
    folder, images = s.get("folder"), s.get("images")
    if not isinstance(folder, str) or not folder.startswith("/") or "\n" in folder:
        raise Problem("folder: the full path of a session or project")
    if not isinstance(images, list) or not images or not all(isinstance(i, str) and VIEW.match(i) for i in images) \
            or len(set(images)) < len(images):
        raise Problem('images: the names of the images it makes, after their filters, such as ["duo", "ircut"]')
    return {"process": STACK, "folder": folder, "images": images, "settings": settle(STACK, s.get("settings", {})),
            "on": s.get("on", True) is not False}


def check_step(s):
    """A step of a batch file, checked."""
    if s["process"] == STACK:
        return check_stack(s)
    image, obj, process = s.get("image"), s.get("object", "nebula"), s["process"]
    if not isinstance(image, str) or not image:
        raise Problem("it has no image")
    view, kind, _ = split_image(image)
    if obj not in OBJECTS:
        raise Problem(f"object: one of {words(OBJECTS)}, not {obj}")
    settings = settle(process, s.get("settings", {}))
    if process == "gradient-color":
        if not kind:
            raise Problem(f"say what {view} is, since this depends on it: {view}:broad or {view}:dual")
        if kind == "broad" and settings.get("haRemoval"):
            raise Problem(f"Ha removal is only for dual-band images, and {view} is broadband")
    return {"process": process, "image": image, "object": obj, "settings": settings, "on": s.get("on", True) is not False}


def check_batch(doc):
    """A batch file's contents, checked: {"name", "steps": [{process, image, object, settings, on}]}; a
    stacking step has folder and images in place of image and object."""
    if not isinstance(doc, dict) or doc.get("pyx_batch") not in (1, 2) or not isinstance(doc.get("steps"), list):
        raise Problem("not a pyx batch file")
    if doc["pyx_batch"] == 1:
        raise Problem("this batch is from before each step had its own image; put it together again")
    steps = []
    for n, s in enumerate(doc["steps"], 1):
        if not isinstance(s, dict) or s.get("process") not in PROCESSES or not isinstance(s.get("settings", {}), dict):
            raise Problem(f"step {n} is not one of pyx's processes")
        try:
            steps.append(check_step(s))
            if n > 1 and s["process"] == STACK:
                raise Problem("there can be only one" if steps[0]["process"] == STACK else "it must be the first step")
        except Problem as e:
            raise Problem(f"step {n}, {PROCESSES[s['process']]['title']}: {e}")
    return {"pyx_batch": 2, "name": str(doc.get("name") or ""), "steps": steps}


def read_batch(path):
    try:
        with open(path) as f:
            doc = json.load(f)
    except (OSError, UnicodeDecodeError, ValueError) as e:
        raise Problem(f"could not read the batch file {path}: {e}")
    try:
        return check_batch(doc)
    except Problem as e:
        raise Problem(f"{path}: {e}")


def batch_path(name):
    """A batch given as a file, or by the name it was saved under on the page."""
    if "/" in name or name.endswith(".json"):
        return name
    saved = os.path.join(os.environ.get("PIS_CONFIG_DIR", ""), "batches")
    path = os.path.join(saved, name + ".json")
    if not os.path.isfile(path):
        have = sorted(f[:-5] for f in os.listdir(saved) if f.endswith(".json")) if os.path.isdir(saved) else []
        raise Problem(f"no saved batch {name}; " + (f"the saved ones: {', '.join(have)}" if have else "none is saved"))
    return path


def makes(process, view, settings):
    """The names of the images a step adds to the project (when it has none of that name yet)."""
    if process != "star-removal":
        return []
    s = complete(process, settings)
    return ([] if s["replace"] else [view + "_starless"]) + ([view + "_stars"] if s["starsImage"] else [])


def step_warnings(steps):
    """What is odd in the steps, each (view, process, settings): their order on each image, and stars
    that would be kept nowhere but in an image's history."""
    out = []
    title = {p: d["title"] for p, d in PROCESSES.items()}
    for n, (view, p, settings) in enumerate(steps):
        before = [q for v, q, _ in steps[:n] if v == view]
        if p in before:
            out.append(f"{view}: {title[p]} is in it twice")
        late = [q for q in before if PROCESSES[q]["rank"] > PROCESSES[p]["rank"]]
        if late:
            out.append(f"{view}: {title[p]} works best before {title[late[0]]}")
        if p == "star-removal":
            s = complete(p, settings)
            if s["replace"] and not s["starsImage"]:
                out.append(f"{view}: its stars won't be saved in an image of their own; only its history will have them")
    return list(dict.fromkeys(out))


def missing_image(job, have):
    """What is wrong with the job's images, given those the project has; "" when nothing is."""
    have, made = set(have), {}
    if job.get("stack"):
        s = job["stack"]
        old = [i for i in s["images"] if i in have]
        if old:
            return (f"the project already has {'an image' if len(old) == 1 else 'images'} {words(old)}, so step {s['number']}, "
                    f"{s['title']}, can't add a new one of that name; delete or rename the old one in PixInsight first")
        have.update(s["images"])
        made.update({i: s["number"] for i in s["images"]})
    used = [s["target"]["view"] for s in job["steps"]]
    for i, s in enumerate(job["steps"]):
        view, step = s["target"]["view"], f"step {s['number']}, {s['title']}"
        if view not in have:
            later = next((o["number"] for o in job["steps"][i:] if view in o["makes"]), None)
            return f"the project has no image {view}" + (f" ({step})" if job["batch"] else "") + (
                f": step {later} makes it, but comes later" if later else "")
        for m in s["makes"]:
            # The new image would get another name, and the later step would work on the old one.
            if m in have and m in used[i + 1:]:
                old = f"step {made[m]} makes" if m in made else "the project already has"
                return f"{old} an image {m}, so {step}, can't make it for the later step that uses it; " + (
                    "take one of them out" if m in made else "delete or rename the old one in PixInsight first")
            have.add(m)
            made.setdefault(m, s["number"])
    return ""


def job_of(process, args):
    """The job for core.js, with what the wrapper needs beside it; process None: pi-batch.sh."""
    settings, common, rest = parse(process, args)
    name, stack = "", None
    if process:
        # Ha removal is only for dual-band images, so asking for it says that the image is one.
        common["narrowband"] = common["narrowband"] or bool(settings.get("haRemoval"))
        if not rest:
            raise Problem("give at least one image identifier", usage=True)
        targets = targets_of(rest, common["narrowband"], common["bandwidth"], common["object"])
        todo = [(1, process, settings, t) for t in targets]
    else:
        if len(rest) != 1:
            raise Problem("give one batch" + ("; its steps say which images they work on" if rest else ""), usage=True)
        batch = read_batch(batch_path(rest[0]))
        name, first = batch["name"], batch["steps"][:1]
        if first and first[0]["process"] == STACK and first[0]["on"]:
            stack = dict(first[0], number=1, title=PROCESSES[STACK]["title"])
        todo = [(n, s["process"], s["settings"], target_of(s["image"], s["object"]))
                for n, s in enumerate(batch["steps"], 1) if s["on"] and s["process"] != STACK]
        if not todo and not stack:
            raise Problem("the batch has no steps that are on")
    steps = [{"number": n, "process": p, "title": PROCESSES[p]["title"], "target": t, "settings": complete(p, s),
              "makes": makes(p, t["view"], s)} for n, p, s, t in todo]
    # Their places among the steps that are run; "number" counts the batch's steps that are off too.
    for n, s in enumerate([stack] * bool(stack) + steps, 1):
        s["position"] = n
    return {"add": [], "steps": steps, "stack": stack, "name": name, "batch": not process, "dry": common["dry"],
            "count": len(steps) + bool(stack),
            "timeout": common["timeout"] or sum(PROCESSES[s["process"]]["timeout"] for s in steps + [stack] * bool(stack)),
            "copies": sum(copies(s) for s in steps) + len(stack["images"] if stack else [])}


# --- what a job would do ------------------------------------------------------

def copies(step):
    """About how many images of its size a step adds to the project: the image as it was before each
    change is kept in its history."""
    s = step["settings"]
    if s.get("reportOnly"):
        return 0
    if step["process"] == "gradient-color":
        return max(1, sum(bool(s[k]) for k in ("correctBlur", "haRemoval", "mgc", "spcc")))
    if step["process"] == "star-removal":
        return 1 if s["replace"] and not s["starsImage"] else 3
    return 1


def engine_name(key):
    return {"bxt": "BlurXTerminator", "nxt": "NoiseXTerminator", "sxt": "StarXTerminator"}.get(key, key)


def describe(step, target):
    """A step on an image, in words."""
    s, dual, parts = step["settings"], target["narrowband"], []
    auto = lambda k: "automatic" if s[k] is None else num(s[k])
    if step["process"] == "gradient-color":
        mode = ", narrowband" if dual else ", broadband"
        if s["solve"]:
            parts.append("ImageSolver")
        if s["correctBlur"]:
            parts.append(f"{engine_name(s['engine'])} (correct only)")
        if s["haRemoval"] and dual:
            parts.append("Ha removal (" + (f"{s['haStrength']}%" if s["haStrength"] else "automatic strength") + ")")
        if s["spfc"]:
            widths = f" (Ha {num(target['haWidth'])} nm, OIII {num(target['oiiiWidth'])} nm)" if dual and "haWidth" in target else ""
            parts.append("SPFC" + mode + widths)
        if s["mgc"]:
            parts.append(f"MGC{', dual narrowband' if dual else ''} (scale {s['mgcScale']})")
        if s["spcc"]:
            parts.append("SPCC" + mode)
        return ", then ".join(parts) or "nothing (Ha removal is only for dual-band images)"
    if step["process"] == "sharpen":
        text = f"Sharpen Stars {auto('stars')}, Adjust Star Halos {auto('halos')}, Sharpen Nonstellar {auto('nebula')}"
        if s["stars"] is None:
            text += f"; stars no smaller than {num(s['minStar'])} pixels"
        if target["object"] == "cluster":
            text += "; star cluster"
    elif step["process"] == "denoise":
        text = f"intensity {auto('intensity')}, color {auto('color')}"
        if s["intensity"] is None or s["color"] is None:
            text += f"; {s['strength']}"
    elif step["process"] == "halo-removal":
        text = f"the stars at {words(s['at'].split('; '))}" if s["at"] else "the stars whose halo stands out"
    else:
        text = engine_name(s["engine"]) + (
            ", replacing the image with its starless version" + (", and a new image of the stars" if s["starsImage"] else "") if s["replace"]
            else ", as " + ("two new images, starless and stars" if s["starsImage"] else "a new starless image"))
        if s["starsImage"] and s["unscreen"]:
            text += "; stars unscreened"
        if not s["smoothHalos"]:
            text += "; speckles where halos were removed left"
    return text + ("; report only" if s.get("reportOnly") else "")


def plan_lines(job, dry):
    """What the job would do, or is about to: for a batch, its steps in order; for one process, the
    images with the same plan together."""
    does, after = "Would run" if dry else "Running", "then save the project" if job["copies"] else ""
    if job["batch"]:
        first = job.get("stack")
        rows = [f"  {first['position']}. {first['title']} on {first['folder']}: {describe_stack(first['settings'])}; "
                f"adds {words(first['images'])} to the project."] if first else []
        return [f"{does}, in this order{', ' + after if after else ''}:"] + rows + [
            f"  {s['position']}. {s['target']['view']}: {s['title']}: {describe(s, s['target'])}." for s in job["steps"]]
    rows = {}
    for s in job["steps"]:
        title = "" if s["process"] == "gradient-color" else s["title"] + ": "
        rows.setdefault(title + describe(s, s["target"]), []).append(s["target"]["view"])
    return [f"{does} on {', '.join(views)}: {plan}{'; ' + after if after else ''}." for plan, views in rows.items()]


def card_steps(job):
    """The steps for the list on pyx's job card, which "@step POSITION STATE" lines then bring up to date."""
    first = job.get("stack")
    rows = [(first, f"{first['title']} on {os.path.basename(first['folder'].rstrip('/'))}")] if first else []
    rows += [(s, f"{s['target']['view']}: {s['title']}") for s in job["steps"]]
    return [{"n": s["position"], "text": text} for s, text in rows]


# --- what a job did -----------------------------------------------------------

def console(log):
    print("PixInsight's console, last lines:\n" + log, file=sys.stderr)


def sharpen_trials(rows, before):
    """The trials of a sharpening search, one a line, in the order they were run."""
    print("    trial  stars  halos  nebula  star size  haze left  nebula detail  sky noise  ring  result")
    for n, t in enumerate(rows, 1):
        haze = f"{100 * t['haze'] / before['haze']:.0f}%" if before and before["haze"] else "-"
        detail = f"{1e6 * t['detail']:.3f}" if t.get("detail") is not None else "-"
        print(f"    {n:5}  {t['stars']:5g}  {t['halos']:5g}  {t['nebula']:6g}  {t['fwhm']:6.2f} px  {haze:>9}  {detail:>13}  "
              f"{100 * t['noise']:+8.1f}%  {100 * t['ring']['depth']:3.0f}%  {t['verdict'] or 'passed'}")
    print("    (star size: FWHM; nebula detail: in millionths; ring: the deepest new dark ring around a star, 100% being the limit, 1.5 times the sky's noise)")


def report_step(s):
    """Print what one step did to one image."""
    extra = f" ({', '.join(s['filters'])}; catalog {s.get('catalog')})" if s.get("filters") else ""
    print(f"  {s['view']}: {s['name']}, {s['seconds']:.0f} s{extra}", flush=True)
    for name, c in s.get("ha", {}).items():
        print(f"    {name}: weight {c['weight']:.3f}, {c['strength']:.0f}% of it applied, {c['applied']:.3f}; middle half of the "
              f"{c['tiles']} areas measured: {c['low']:.2f} to {c['high']:.2f}")
        chosen = c.get("chosen")
        if chosen:
            print(f"      {c['strength']:.0f}% is " + ("all of it: it leaves no dark hole in bright nebula"
                  if c["strength"] == 100 else "the least pyx applies" if chosen["holes"] else
                  "the most that leaves no dark hole in bright nebula"))
            if chosen["spots"]:
                print(f"      ignored: {chosen['spots']} dark spot{'s' * (chosen['spots'] > 1)} in faint nebula, "
                      f"{100 * chosen['area']:.2f}% of the image")
            if chosen["holes"]:
                print(f"    warning: {name} still has {chosen['holes']} dark hole{'s' * (chosen['holes'] > 1)} in "
                      "bright nebula; look at it, and give a lower strength if it shows", file=sys.stderr)
        if c["wide"]:
            print(f"    warning: {name}'s weights differ a lot over the image (OIII along with the Ha, or uneven "
                  "dust), so no single one is right for all of it", file=sys.stderr)
    if s.get("redStars"):
        n = s["redStars"]
        print(f"    {n} bright red star{'s' * (n > 1)} kept {'their' if n > 1 else 'its'} own light: only the Ha of the "
              "nebula around was taken out there")
    if s.get("sharpen"):
        c = s["sharpen"]
        if c["trials"]:
            sharpen_trials(c["trials"], c["before"])
        def how(k): return " (given)" if k in c["given"] else ""
        print(f"    {'used' if c['applied'] else 'would use'}: Sharpen Stars {c['stars']:g}{how('stars')}, Adjust Star Halos "
              f"{c['halos']:g}{how('halos')}, Sharpen Nonstellar {c['nebula']:g}{how('nebula')}; PSF {c['psf']}")
        best = [t for t in c["trials"] if t["verdict"] == "chosen"]
        if best:
            print(f"    star size {c['before']['fwhm']:.2f} to {best[0]['fwhm']:.2f} pixels")
    for c in s.get("mgc", []):
        print(f"    {c['channel']} ({c['filter']}): scale factor {c['scale']:.3f}, "
              f"correlation with MARS {c['correlation']:.3f}")
    if s.get("skipped"):
        print(f"    skipped: {s['skipped']}")
    if s.get("spcc"):
        c = s["spcc"]
        def levels(a): return " / ".join(f"{1e6 * v:.0f}" for v in a)
        print(f"    white reference: {c['white']}; factors red / green / blue: {' / '.join(c['factors'])}")
        print(f"    background: {c['size']} x {c['size']} pixels at x {c['x']}, y {c['y']}; red / green / blue, in "
              f"millionths: {levels(c['before'])} before, {levels(c['after'])} after")
    for w in s.get("warnings", []):
        print(f"    warning: {w}", file=sys.stderr)
    for n in s.get("notes", []):
        print(f"    {n}")


def report(r):
    """Print a result of core.js; False when the job as a whole failed."""
    if not r.get("ok"):
        print(f"error: {r.get('error')}", file=sys.stderr)
        return False
    for a in r["added"]:
        print(f"  {a['id']}: added from {os.path.basename(a['path'])}")
    for s in r["steps"]:
        report_step(s)
    if r.get("gaia"):
        print(f"  Gaia databases, as in the usual PixInsight: {', '.join(r['gaia'])}")
    for f in r["failed"]:
        if f.get("trials"):
            print(f"  {f['view']}: the trials")
            sharpen_trials(f["trials"], None)
        print(f"failed: {f['title']} on {f['view']}: {f['error']}", file=sys.stderr)
        if f["left"]:
            print(f"  not run after that: {', '.join(f['left'])}", file=sys.stderr)
        console(f["log"])
    return True


def outcome(r, job):
    """How a job that wasn't thrown away went: (level, text)."""
    done = {}
    for s in r["steps"]:
        done.setdefault(s["view"], []).append(s)
    parts = []
    for view, steps in done.items():
        said = [s["summary"] for s in steps if s.get("summary")]
        if not job["batch"] and said:
            parts.append(f"{view}: {'; '.join(said)}")
        else:
            titles = dict.fromkeys(PROCESSES[s["process"]]["title"] for s in steps)
            parts.append(f"{view}: {', '.join(titles)}")
    parts += [f"{f['view']}: {f['title']} failed ({f['error']})" for f in r["failed"]]
    stack, left, level = job.get("stack"), job.get("left"), "warn" if r["failed"] else "ok"
    if stack:
        parts = [stack["text"]] + ([f"added {words(a['id'] for a in r['added'])}"] if r["added"] else []) + parts
        if stack["missing"]:
            parts.append(f"no master for {words(stack['missing'])}")
        if left:
            parts.append(f"not run: {', '.join(left)}")
        if stack["missing"] or stack["level"] != "ok":
            level = "warn"
    only = all(s["settings"].get("reportOnly") for s in job["steps"])
    parts.append("project saved" if r["changed"] else "report only, nothing changed" if only else "nothing changed")
    return level, "; ".join(parts)


def load(path):
    with open(path) as f:
        return json.load(f)


def main(args):
    """job PROCESS|batch FILE ARGS...: write the job, print "dry timeout copies"
    missing FILE: read the project's images, one a line, and say if one the job needs isn't there; plan FILE dry|run: what it would do; report RESULT;
    outcome RESULT FILE: "level text".
    For a stacking step: stack FILE: its folder and pi-wbpp.sh's options, each ended by a NUL (nothing when there
    is no such step); stack-check FILE LOADED: what is wrong with the images WBPP is about to make; stacked FILE
    MASTERS OUTCOME: put its masters in the job and take out the steps that can't be run, "copies steps left"."""
    sys.stdout.reconfigure(line_buffering=True)   # in order with what goes to stderr
    what, for_page = args[0], os.environ.get("PI_PROGRESS") == "lines"
    if what == "job":
        try:
            job = job_of(None if args[1] == "batch" else args[1], args[3:])
        except Problem as e:
            print(e, file=sys.stderr)
            return USAGE if e.usage else 1
        with open(args[2], "w") as f:
            json.dump(job, f)
        print("true" if job["dry"] else "false", job["timeout"], job["copies"])
        for w in step_warnings([(s["target"]["view"], s["process"], s["settings"]) for s in job["steps"]]):
            print(f"warning: {w}", file=sys.stderr)
    elif what == "missing":
        print(missing_image(load(args[1]), sys.stdin.read().split()))
    elif what == "plan":
        job = load(args[1])
        print("\n".join(plan_lines(job, args[2] == "dry")))
        if args[2] != "dry" and for_page:
            print("@steps " + json.dumps(card_steps(job)))
    elif what == "report":
        return 0 if report(load(args[1])) else 1
    elif what == "stack":
        stack = load(args[1])["stack"]
        for a in [stack["folder"]] + step_args(stack) if stack else []:
            print(a, end="\0")
    elif what == "stack-check":
        print(stack_mismatch(load(args[1])["stack"]["images"], [i["id"] for i in load(args[2])["images"]]))
    elif what == "stacked":
        job, level, text = load(args[1]), "bad", "WBPP gave no result"
        add = load(args[2])["add"] if os.path.exists(args[2]) else []
        if os.path.exists(args[3]):
            with open(args[3]) as f:
                level, text = f.read().strip().split(" ", 1)
        stacked(job, add, level, text)
        with open(args[1], "w") as f:
            json.dump(job, f)
        if for_page:
            kept = {s["position"] for s in job["steps"]}
            print(f"@step 1 {'failed' if level == 'bad' else 'ok'}", file=sys.stderr)
            for n in range(2, job["count"] + 1):
                if n not in kept:
                    print(f"@step {n} left", file=sys.stderr)
        for x in job["left"]:
            print(f"not run, as its image wasn't made: {x}", file=sys.stderr)
        print(job["copies"], len(add) + len(job["steps"]))
    elif what == "outcome":
        print(*outcome(load(args[1]), load(args[2])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
