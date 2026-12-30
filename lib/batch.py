#!/usr/bin/env python3
"""batch.py — the jobs of pyx's processes on a PixInsight project's images: read their options, or a batch
file of several processes, into the job pjsr/core.js runs; say what it would do; and report what it did.
Every process script (pis_process in pi-common.sh) and the page (gui/server.py) uses it, so all read the
same settings: those in pjsr/processes.json.

A batch is a JSON file: {"pyx_batch": 1, "name": "...", "steps": [{"process": "sharpen", "settings":
{"stars": 0.5}, "on": true}, ...]}. It holds the settings that differ from the defaults, and no images.
An image to work on is written VIEW, VIEW:broad, VIEW:dual or VIEW:dual:HA,OIII (bandwidths in nm)."""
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
VIEW = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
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
    if NUMBER.match(str(text)) and not isinstance(text, bool):
        v = float(text)
        if s["min"] <= v <= s["max"] and not (s.get("whole") and v != int(v)):
            return int(v) if v == int(v) else v
    raise Problem(f"{name}: a {'whole ' if s.get('whole') else ''}number from {num(s['min'])} to {num(s['max'])}, not {text}")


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


def targets_of(args, narrowband, bandwidth, obj, typed):
    """The images to work on. typed: each must say its type, since a step depends on it."""
    out, widths = [], bandwidths(bandwidth) if bandwidth is not None else None
    for a in args:
        view, _, rest = a.partition(":")
        kind, _, own = rest.partition(":")
        if not VIEW.match(view):
            raise Problem(f"not an image identifier: {view} (letters, digits and _)")
        if rest and (kind not in ("dual", "broad") or (own and kind == "broad") or a.endswith(":")):
            raise Problem(f"{a}: after the image's name, :broad, :dual or :dual:HA,OIII")
        if any(t["view"] == view for t in out):
            raise Problem(f"{view} is given twice")
        if typed and not kind and not narrowband:
            raise Problem(f"say what {view} is, since the batch depends on it: {view}:broad or {view}:dual")
        t = {"view": view, "narrowband": kind == "dual" or (not kind and narrowband), "object": obj}
        if t["narrowband"]:
            w = bandwidths(own, a) if own else widths or config_bandwidths()
            if w:
                t["haWidth"], t["oiiiWidth"] = w
        out.append(t)
    if widths and not any(t["narrowband"] for t in out):
        raise Problem("--bandwidth is for --narrowband")
    return out


# --- options and batch files --------------------------------------------------

def parse(process, args):
    """A script's arguments: (its settings, the common options, what is left). process: None for
    pi-batch.sh, which has only the common ones."""
    by_option = {s["option"]: s for s in PROCESSES[process]["settings"]} if process else {}
    given, common, rest = {}, {"narrowband": False, "bandwidth": None, "object": "nebula", "timeout": None, "dry": False}, []
    args = list(args)
    while args:
        a = args.pop(0)
        s = by_option.get(a)
        if s and s["type"] in ("on", "off"):
            given[s["key"]] = s["type"] == "off"
        elif s or a in ("--bandwidth", "--object", "--timeout"):
            if not args:
                raise Problem(f"option {a} needs a value")
            if s:
                given[s["key"]] = args.pop(0)
            else:
                common[a[2:]] = args.pop(0)
        elif a == "--narrowband":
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


def check_batch(doc):
    """A batch file's contents, checked: {"name", "steps": [{process, settings, on}]}."""
    if not isinstance(doc, dict) or doc.get("pyx_batch") != 1 or not isinstance(doc.get("steps"), list):
        raise Problem("not a pyx batch file")
    steps = []
    for n, s in enumerate(doc["steps"], 1):
        if not isinstance(s, dict) or s.get("process") not in PROCESSES or not isinstance(s.get("settings", {}), dict):
            raise Problem(f"step {n} is not one of pyx's processes")
        try:
            steps.append({"process": s["process"], "settings": settle(s["process"], s.get("settings", {})), "on": s.get("on", True) is not False})
        except Problem as e:
            raise Problem(f"step {n}, {PROCESSES[s['process']]['title']}: {e}")
    return {"pyx_batch": 1, "name": str(doc.get("name") or ""), "steps": steps}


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


def order_warnings(steps):
    """What is odd in the order of the steps that are on."""
    out, on = [], [s["process"] for s in steps if s["on"]]
    title = {p: d["title"] for p, d in PROCESSES.items()}
    for n, p in enumerate(on):
        if p in on[:n]:
            out.append(f"{title[p]} is in it twice")
        late = [q for q in on[:n] if PROCESSES[q]["rank"] > PROCESSES[p]["rank"]]
        if late:
            out.append(f"{title[p]} works best before {title[late[0]]}")
    return list(dict.fromkeys(out))


def job_of(process, args):
    """The job for core.js, with what the wrapper needs beside it; process None: pi-batch.sh."""
    settings, common, rest = parse(process, args)
    name = ""
    if process:
        steps = [{"process": process, "settings": settings, "on": True}]
        # Ha removal is only for dual-band images, so asking for it says that the image is one.
        common["narrowband"] = common["narrowband"] or bool(settings.get("haRemoval"))
    else:
        if not rest:
            raise Problem("give a batch, and the images to run it on", usage=True)
        batch = read_batch(batch_path(rest.pop(0)))
        name, steps = batch["name"], [s for s in batch["steps"] if s["on"]]
        if not steps:
            raise Problem("the batch has no steps that are on")
    if not rest:
        raise Problem("give at least one image identifier", usage=True)
    targets = targets_of(rest, common["narrowband"], common["bandwidth"], common["object"],
                         typed=not process and any(s["process"] == "gradient-color" for s in steps))
    steps = [{"process": s["process"], "title": PROCESSES[s["process"]]["title"], "settings": complete(s["process"], s["settings"])} for s in steps]
    seconds = common["timeout"] or len(targets) * sum(PROCESSES[s["process"]]["timeout"] for s in steps)
    return {"add": [], "targets": targets, "processAdded": False, "steps": steps, "name": name, "batch": not process,
            "dry": common["dry"], "timeout": seconds, "copies": len(targets) * sum(copies(s) for s in steps)}


# --- what a job would do ------------------------------------------------------

def copies(step):
    """About how many images of its size a step adds to the project: the image as it was before each
    change is kept in its history."""
    s = step["settings"]
    if s.get("reportOnly"):
        return 0
    if step["process"] == "gradient-color":
        return max(1, sum(bool(s[k]) for k in ("correctBlur", "haRemoval", "mgc", "spcc")))
    return 3 if step["process"] == "star-removal" else 1


def engine_name(key):
    return {"bxt": "BlurXTerminator", "nxt": "NoiseXTerminator", "sxt": "StarXTerminator"}.get(key, key)


def describe(step, target=None):
    """A step in words; target: with what depends on the image."""
    s, dual, parts = step["settings"], bool(target and target["narrowband"]), []
    auto = lambda k: "automatic" if s[k] is None else num(s[k])
    if step["process"] == "gradient-color":
        mode = "" if target is None else ", narrowband" if dual else ", broadband"
        if s["solve"]:
            parts.append("ImageSolver")
        if s["correctBlur"]:
            parts.append(f"{engine_name(s['engine'])} (correct only)")
        if s["haRemoval"] and (dual or target is None):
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
        if target and target["object"] == "cluster":
            text += "; star cluster"
    elif step["process"] == "denoise":
        text = f"intensity {auto('intensity')}, color {auto('color')}"
        if s["intensity"] is None or s["color"] is None:
            text += f"; {s['strength']}"
    else:
        text = f"{engine_name(s['engine'])}, as " + ("two new images, starless and stars" if s["starsImage"] else "a new starless image")
    return text + ("; report only" if s.get("reportOnly") else "")


def plan_lines(job):
    """[(images, what is done to them)], the images with the same plan together."""
    rows = []
    for t in job["targets"]:
        plan = "; then ".join((f"{s['title']}: " if job["batch"] or s["process"] != "gradient-color" else "") + describe(s, t) for s in job["steps"])
        for r in rows:
            if r[1] == plan:
                r[0].append(t["view"])
                break
        else:
            rows.append(([t["view"]], plan))
    return [(", ".join(v), p) for v, p in rows]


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
    print("    (star size: FWHM; nebula detail: in millionths; ring: the deepest new dark ring around a star, 100% being the limit)")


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
            left = []
            if chosen["spots"]:
                left.append(f"{chosen['spots']} dark spot{'s' * (chosen['spots'] > 1)} in faint nebula, "
                            f"{100 * chosen['area']:.2f}% of the image")
            if chosen["stars"]:
                left.append(f"{chosen['stars']} bright red star{'s' * (chosen['stars'] > 1)} gone dark")
            if left:
                print("      ignored: " + "; ".join(left))
            if chosen["holes"]:
                print(f"    warning: {name} still has {chosen['holes']} dark hole{'s' * (chosen['holes'] > 1)} in "
                      "bright nebula; look at it, and give a lower strength if it shows", file=sys.stderr)
        if c["wide"]:
            print(f"    warning: {name}'s weights differ a lot over the image (OIII along with the Ha, or uneven "
                  "dust), so no single one is right for all of it", file=sys.stderr)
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
            print(f"  not run on it after that: {', '.join(f['left'])}", file=sys.stderr)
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
    parts.append("project saved" if r["changed"] else "report only, nothing changed")
    return "warn" if r["failed"] else "ok", "; ".join(parts)


def load(path):
    with open(path) as f:
        return json.load(f)


def main(args):
    """job PROCESS|batch FILE ARGS...: write the job, print "dry timeout copies"
    views FILE: the images it works on; plan FILE dry|run: what it would do; report RESULT;
    outcome RESULT FILE: "level text"."""
    sys.stdout.reconfigure(line_buffering=True)   # in order with what goes to stderr
    what = args[0]
    if what == "job":
        try:
            job = job_of(None if args[1] == "batch" else args[1], args[3:])
        except Problem as e:
            print(e, file=sys.stderr)
            return USAGE if e.usage else 1
        with open(args[2], "w") as f:
            json.dump(job, f)
        print("true" if job["dry"] else "false", job["timeout"], job["copies"])
        for w in order_warnings([dict(s, on=True) for s in job["steps"]]):
            print(f"warning: {w}", file=sys.stderr)
    elif what == "views":
        print("\n".join(t["view"] for t in load(args[1])["targets"]))
    elif what == "plan":
        job = load(args[1])
        after = "; then save the project" if job["copies"] else ""
        for views, plan in plan_lines(job):
            print(f"{'Would run' if args[2] == 'dry' else 'Running'} on {views}: {plan}{after}.")
    elif what == "report":
        return 0 if report(load(args[1])) else 1
    elif what == "outcome":
        print(*outcome(load(args[1]), load(args[2])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
