#!/usr/bin/env bash
# pi-wbpp.sh — run WBPP (WeightedBatchPreprocessing) on the current session or project.
#
# Usage: pi-wbpp.sh [options] [FOLDER]
#   FOLDER               a session, or a project folder: all its sessions together
#                        (default: the folder it's run in)
#   -i, --icons FILE     process icon file (.xpsm) holding the CosmeticCorrection icon
#                        (default: PI_WBPP_ICONS from the config file, else the
#                        repository's pjsr/cosmetic-correction.xpsm)
#   -t, --template NAME  name of that icon (default CC)
#       --all            load raw flats even where a master flat already exists
#       --no-reject      load the frames pi-reject-subframes.sh rejected as well
#       --gradient       correct the gradients of each group's local normalization reference with
#                        the MARS sky survey, which takes them out of every frame (see below)
#       --drizzle SCALE  drizzle every light group at this scale: 2, 1 or none (default 2); with
#                        none, WBPP makes only the normal masters
#       --to-project     when WBPP is done, put each filter's autocropped master in the
#                        PixInsight project, named after the filter (see below)
#       --correct        with --to-project: run ImageSolver, BlurXTerminator (correct only) and
#                        SPFC on the images it adds, as pi-mgc.sh does, without MGC (not on pyx's form for now)
#   -g, --gui            open WBPP in a PixInsight window with the files loaded; press Run there
#   -n, --dry-run        load the files headless, print the groups and exit
#       --timeout SEC    stop PixInsight after SEC seconds (default: no limit)
#   -v, --verbose        show the time estimate step by step
#       --no-learn       don't learn step times from this run (an unusual run)
#       --learn LOG...   learn step times from finished WBPP logs, then exit
#   -h, --help
#
# WBPP runs headless with its default settings, except:
#   - every light group uses the CosmeticCorrection template, not Automatic cosmetic correction
#   - grouping keywords are on, with SESS (pre-processing), read from the "-sess-DATE" folder
#   - every light group drizzles: scale 2 (--drizzle), drop shrink 1.0, Square kernel
# WBPP's stored settings are not changed.
#
# With --gradient, WBPP plate solves and flux calibrates the image it integrates as a group's
# local normalization reference, corrects its gradients (MultiscaleGradientCorrection), and
# normalizes the group's frames to that. Dual-band groups (filter duo and the like) are treated
# as Ha and OIII, with the bandwidths in PI_DUO_BANDWIDTH; the others as red, green and blue, so
# a project with both kinds takes one run. It needs a MARS database that covers the target and
# a Gaia database with spectra, both chosen in the usual PixInsight, and at least 3 frames in
# the group. WBPP itself goes on without the correction where it isn't possible; this then says
# which group and why, and ends with exit code 2.
#
# With --to-project, each filter group's autocropped master from this run (the drizzled one, else
# the one that isn't) is opened, cloned, and closed again; the clone, named after the filter (duo,
# ircut; duo1 when the project has a duo), is what the project keeps. It has the master's history,
# header data and astrometric solution, and doesn't depend on the results folder. The project is
# the one chosen at the top of pyx's page (PI_PROJECT; see config.example). It is saved as a new
# copy, which takes the old one's place only when that worked, so close it in PixInsight first.
# With --correct, SPFC is narrowband for the dual-band groups (with PI_DUO_BANDWIDTH) and
# broadband for the others; an image on which a step fails is added without the corrections. The
# results folder keeps everything either way.
#
# Inside a session folder (NAME-sess-YYYYMMDD, or a folder in it) the whole session is loaded
# and the output goes to its results/ folder. In a folder holding sessions, all of them are
# loaded and the output goes to its own results/ folder; images outside the session folders
# (the processed images at the project's top level, say) are not loaded. Elsewhere, FOLDER is loaded and the
# output goes to FOLDER/results. The output always goes to that results/ folder, so
# pi-archive.sh's check that results/ is empty covers it. "results" folders are never loaded, nor, where masters/
# holds a master flat, the flats/ folder beside it. Nor are the frames listed in a session's
# analysis/rejected_*.txt (written by pi-reject-subframes.sh), unless --no-reject is given.
#
# Once the files are loaded it prints how long the run should take, from a timing model
# (PI_TIMINGS, default ~/.config/pyx/timings.json; seeded from the repository's
# timings.example.json). After a headless run that succeeds, it learns each step's time from
# WBPP's log, so the estimates follow your computer and PixInsight version. While it runs,
# the progress bar follows the estimate.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 some files or WBPP steps failed (or a
# group's gradients were not corrected, or the project didn't get every master, corrected if
# asked), 3 no result.

#gui title "Run WBPP"
#gui order 50
#gui arg FOLDER folder "label=Session or project" cwd
#gui option --icons file default=$PI_WBPP_ICONS "label=Icon file"
#gui option --no-learn fresh invert "label=Learn timings from this run"
# --correct is off the form while pi-mgc.sh does these steps on its own; to bring it back, put
# in its place: #gui option --correct "label=ImageSolve + BXT + SPFC on them"
#gui omit --learn --correct
#gui option --gui "label=Open in a PixInsight window"
#gui task "Run WBPP with rejections"
#gui task "Run WBPP with every frame (no rejections)" --no-reject
#gui option --template "label=Icon name"
#gui option --all "label=Raw flats too"
#gui option --no-reject "label=Use rejected frames"
#gui option --gradient "label=Gradient correction"
#gui option --drizzle "choices=none:None,1:1x,2:2x" default=2 "label=Drizzle"
#gui option --to-project "label=Add masters to the project"
#gui pxproject --to-project
#gui option --timeout "label=Timeout (s)"
#gui option --verbose "label=Show the estimate's steps"

{  # read in full before any of it runs, so editing this file can't break a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_load_config

usage() { sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; }

icons=$PI_WBPP_ICONS template=CC all=false reject=true mode=run timeout=0 args=()
verbose=() learn=true started="" gradient=false ha_width="" oiii_width=""
drizzle=2 to_project=false correct=false
# Set when this is a batch's stacking step (pis_process in pi-common.sh): the batch's job file. The masters
# then go to stacked.json beside it, for the batch to put in the project with its other steps.
batch_job=${PIS_BATCH_JOB:-}
while (($#)); do
  case "$1" in
    -i|--icons)    pis_need_value "$@"; icons=$2; shift 2 ;;
    -t|--template) pis_need_value "$@"; template=$2; shift 2 ;;
    --all)         all=true; shift ;;
    --no-reject)   reject=false; shift ;;
    --gradient)    gradient=true; shift ;;
    --drizzle)     pis_need_value "$@"; drizzle=$2; shift 2 ;;
    --to-project)  to_project=true; shift ;;
    --correct)     correct=true; shift ;;
    -g|--gui)      mode=gui; shift ;;
    -n|--dry-run)  mode=check; shift ;;
    --timeout)     pis_need_value "$@"; timeout=$2; shift 2 ;;
    -v|--verbose)  verbose=(--verbose); shift ;;
    --no-learn)    learn=false; shift ;;
    --learn)       mode=learn; shift ;;
    -h|--help)     usage; exit 0 ;;
    -*)            usage >&2; pis_die "unknown option: $1" ;;
    *)             args+=("$1"); shift ;;
  esac
done
timings=$PIS_ROOT/lib/wbpp-timings.py
if [[ $mode == learn ]]; then
  ((${#args[@]})) || pis_die "--learn wants WBPP log files"
  code=0
  for f in "${args[@]}"; do python3 -I "$timings" learn "$PI_TIMINGS" "$f" || code=2; done
  exit "$code"
fi
((${#args[@]} <= 1)) || { usage >&2; exit 1; }
[[ $timeout =~ ^[0-9]+$ ]] || pis_die "--timeout wants whole seconds: $timeout"
case $drizzle in
  none)  drizzle=0 ;;
  1|2)   ;;
  *)     pis_die "--drizzle wants none, 1 or 2: $drizzle" ;;
esac
[[ $correct == false || $to_project == true ]] || pis_die "--correct is for the images --to-project adds: give both"
[[ $to_project == false || $mode != gui ]] || pis_die "--to-project doesn't go with --gui: a run in a window isn't followed to its end"
[[ -f $icons ]] || pis_die "no such icon file: $icons"
icons=$(realpath "$icons")
dir=$(realpath "${args[0]:-.}"); [[ -d $dir ]] || pis_die "no such folder: ${args[0]}"
[[ $gradient == false && $correct == false ]] || pis_duo_bandwidth
pis_require
$to_project && { pis_project; pis_project_check; }
bpp=$(dirname "$(dirname "$PI_EXE")")/src/scripts/BatchPreprocessing
[[ -f $bpp/BPP-Main.js ]] || pis_die "WBPP not found in $bpp"

# --- session or project -------------------------------------------------------
pis_find_scope "$dir"
dir=$scope_dir
[[ $scope_kind == folder ]] || echo "${scope_kind^}: $dir" >&2
output=$dir/results     # always: the project's or session's results/, never elsewhere

# --- which files --------------------------------------------------------------
declare -A skipped_flats=() rejected=()
# Rejection lists: a path per line, relative to the session (two up from the list), then
# an optional "  # reason".
if $reject; then
  while IFS= read -r -d '' list; do
    session=$(dirname "$(dirname "$list")")
    while IFS= read -r line; do
      line=${line%%  #*}
      [[ -z ${line// } || $line == \#* ]] && continue
      rejected[$session/$line]=$list
    done <"$list"
  done < <(find "$dir" -name '.*' -prune -o -path '*/analysis/rejected_*.txt' -type f -print0)
fi
declare -A rejected_from=()
files=() outside=()
sess_re='^/[^/]*-sess-[0-9]{8}/'
while IFS= read -r -d '' f; do
  [[ $f == "$output"/* ]] && continue
  rel=/${f#"$dir"/}
  [[ $rel == */results/* ]] && continue
  # In a project, only the sessions hold frames: the processed images and anything else
  # outside them are not loaded.
  if [[ $scope_kind == project && ! $rel =~ $sess_re ]]; then outside+=("${rel#/}"); continue; fi
  if ! $all && [[ $f == */flats/* ]]; then
    session=${f%/flats/*}
    if compgen -G "$session/masters/MasterFlat*" >/dev/null; then
      skipped_flats[$session/flats]=1
      continue
    fi
  fi
  if [[ -n ${rejected[$f]:-} ]]; then
    rejected_from[${rejected[$f]}]=$((${rejected_from[${rejected[$f]}]:-0} + 1))
    continue
  fi
  files+=("$f")
done < <(find "$dir" -name '.*' -prune -o -type f \( -iname '*.fit' -o -iname '*.fits' -o -iname '*.xisf' \) -print0 | sort -z)
((${#files[@]})) || pis_die "no FITS or XISF images in $dir"

echo "Loading ${#files[@]} files" >&2
for f in "${!rejected_from[@]}"; do echo "note: not loading ${rejected_from[$f]} frames rejected in $f (--no-reject to load them)" >&2; done
for f in "${!skipped_flats[@]}"; do echo "note: not loading $f (its master flat exists; --all to load it)" >&2; done
if ((${#outside[@]})); then
  echo "note: not loading ${#outside[@]} image(s) outside the session folders:" >&2
  printf '  %s\n' "${outside[@]}" >&2
fi
echo "Output:  $output" >&2
if $to_project; then
  echo "PixInsight project: $PI_PROJECT" >&2
  [[ $mode == check ]] || pis_project_open_note
fi

# --- job ----------------------------------------------------------------------
tmp=$(mktemp -d "${TMPDIR:-/tmp}/pi-wbpp.XXXXXX")
pid=""
# shellcheck disable=SC2329  # run by trap, which ShellCheck misses inside { }
cleanup() { if [[ -n $pid && $mode != gui ]]; then kill "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; pis_project_cleanup; }
trap cleanup EXIT
trap 'echo >&2; exit 130' INT TERM
result=$tmp/result.json loaded=$tmp/loaded.json progress=$tmp/progress job=$tmp/job.js log=$tmp/pixinsight.log
{
  echo '#engine v8'
  printf '%s\0' "${files[@]}" | python3 -I -c '
import json, sys
files = [f for f in sys.stdin.buffer.read().decode("utf-8", "surrogateescape").split("\0") if f]
result, loaded, progress, icons, template, output, mode, gradient, ha, oiii, scale = sys.argv[1:]
print("var CFG = " + json.dumps({
    "files": files, "resultPath": result, "loadedPath": loaded, "progressPath": progress,
    "icons": icons, "template": template, "outputDir": output, "mode": mode,
    "keywords": ["SESS"], "drizzle": {"scale": int(scale), "dropShrink": 1.0},
    "gradient": {"ha": float(ha or 0), "oiii": float(oiii or 0)} if gradient == "true" else None}) + ";")' \
    "$result" "$loaded" "$progress" "$icons" "$template" "$output" "$mode" "$gradient" "$ha_width" "$oiii_width" "$drizzle"
  printf '#include "%s"\n' "$bpp/BPP-Main.js"
  cat "$PIS_ROOT/pjsr/slot1-databases.js" "$PIS_ROOT/pjsr/wbpp-load.js"
} > "$job"
# Files named on PixInsight's command line are opened after its -r scripts have run, so a
# command script opens the icons first and then runs the job.
printf 'open "%s"\nrun -x "%s"\n' "$icons" "$job" >"$tmp/start.scp"

# Print the groups from loaded.json; returns 2 if loading failed.
print_groups() {
  python3 -I - "$1" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
if not r["ok"]:
    print("error: " + r["error"], file=sys.stderr)
    sys.exit(2)
for f in r["failed"]:
    print("not loaded: " + f, file=sys.stderr)
for g in r["groups"]:
    what = ("master " if g["master"] else "") + g["type"]
    extra = [x for x in (g["filter"] if g["type"] in ("flat", "light") else "", g["keywords"],
                         "CC: " + g["cc"] if g["cc"] else "") if x]
    print(f'  {what:13} {g["exposure"]:>7g}s  {g["frames"]:4} file(s)  {", ".join(extra)}', file=sys.stderr)
for d in r.get("drizzle", []):
    print("  drizzle " + d, file=sys.stderr)
for d in r.get("gradient", []):
    print("  gradient correction " + d, file=sys.stderr)
sys.exit(2 if r["failed"] else 0)
PY
}

# --- run ----------------------------------------------------------------------
pis_swap_note
# A headless WBPP creates its output folder, but its window refuses to run without one.
[[ $mode == check ]] || mkdir -p "$output" || pis_die "cannot create the output folder: $output"
if [[ $mode == gui ]]; then
  echo "Starting PixInsight..." >&2
  setsid "$PI_EXE" -n -r="$tmp/start.scp" >"$log" 2>&1 </dev/null &
  pid=$!
else
  started=$(date +%s)
  limit=()
  ((timeout > 0)) && limit=(timeout "$timeout")
  QT_QPA_PLATFORM=offscreen "${limit[@]}" "$PI_EXE" -n --automation-mode --no-startup-scripts \
    -r="$tmp/start.scp" --force-exit >"$log" 2>&1 </dev/null &
  pid=$!
fi

# Wait for the files to load, then print the groups.
while [[ ! -s $loaded ]] && kill -0 "$pid" 2>/dev/null; do sleep 0.5; done
if [[ ! -s $loaded ]]; then
  echo "error: PixInsight stopped before loading the files; its output:" >&2
  cat "$log" >&2
  exit 3
fi
code=0
print_groups "$loaded" || code=$?
# What the project will get, and the room for it, before the long run: each master at its full
# size before the autocrop, and as much again for BlurXTerminator's undo state.
if $to_project && [[ $(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["ok"])' "$loaded") == True ]]; then
  copies=0
  if [[ -n $batch_job ]]; then
    wrong=$(python3 -I "$PIS_ROOT/lib/batch.py" stack-check "$batch_job" "$loaded")
    [[ -z $wrong ]] || pis_die "$wrong"
    copies=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["copies"])' "$batch_job")
  fi
  bytes=$(python3 -I - "$loaded" "$drizzle" "$correct" "$copies" <<'PY'
import json, sys
r, scale, correct = json.load(open(sys.argv[1])), max(int(sys.argv[2]), 1), sys.argv[3] == "true"
copies = int(sys.argv[4]) or len(r["images"]) * (2 if correct else 1)   # a batch counts its own
images, est = r["images"], r["estimate"]
for i in images:
    print(f'  to the project: {i["group"]} as {i["id"]}'
          + (", with ImageSolver, BlurXTerminator (correct only) and SPFC, "
             + ("narrowband" if i["narrowband"] else "broadband") if correct else ""), file=sys.stderr)
print(est["width"] * est["height"] * scale ** 2 * 12 * copies)
PY
)
  pis_project_room "$bytes" || pis_die "$room_error"
fi
# The estimate; it never stops the run.
at=()
[[ $mode == run ]] && at=(--start "$started")
estimate=$(python3 -I "$timings" estimate "$PI_TIMINGS" "$loaded" "${verbose[@]}" "${at[@]}") || estimate=""
[[ $estimate =~ ^[0-9]+$ ]] || estimate=""
case $mode in
  gui)   echo "WBPP is open in PixInsight; check the groups and press Run." >&2; exit "$code" ;;
  check) exit "$code" ;;   # the exit trap stops PixInsight
esac

# Run: a progress bar when on a terminal, else PixInsight's console output. With an
# estimate the bar follows the time, else WBPP's steps.
if pis_want_progress; then
  spin="|/-\\" n=0 pct=0 label="starting WBPP" step=""
  while kill -0 "$pid" 2>/dev/null; do
    if [[ -s $progress ]] && read -r p l <"$progress" && [[ $p =~ ^[0-9]+$ ]]; then pct=$p step=$l label=$l; fi
    if [[ -n $estimate ]] && ((estimate > 0)); then
      elapsed=$(($(date +%s) - started)) left=$((estimate - elapsed))
      pct=$((elapsed * 100 / estimate)); ((pct > 99)) && pct=99
      if ((left > 0)); then label="${step:-starting WBPP} (about $(((left + 59) / 60)) min left)"
      else label="${step:-starting WBPP} (past the estimate)"
      fi
    fi
    pis_draw_progress "$pct" "$label" "${spin:n++%4:1}"
    sleep 0.2
  done
  pis_progress_lines || printf '\r\033[K' >&2
else
  tail -n +1 --pid="$pid" -f "$log" >&2
fi
ended=0
wait "$pid" 2>/dev/null || ended=$?
pid=""
wall=$(($(date +%s) - started))

if [[ ! -s $result ]]; then
  why=$(pis_stopped "$ended" "$started" "$timeout")
  if [[ -n $why ]]; then
    [[ -z $batch_job ]] || echo "$why" >"$batch_job.error"
    pis_result bad "Not stacked: $why"
    echo "error: $why. WBPP's log is in $output/logs." >&2
    exit 3
  fi
  echo "error: no result from PixInsight; the end of its output ($log is removed on exit):" >&2
  tail -n 40 "$log" >&2
  exit 3
fi
# Learn the step times; never fails the run.
if $learn; then
  wlog=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get("log", ""))' "$result" 2>/dev/null) || wlog=""
  if [[ -f $wlog ]]; then
    python3 -I "$timings" learn "$PI_TIMINGS" "$wlog" --wall "$wall" --result "$result" || true
  fi
fi
# The report; the outcome for the GUI's job card goes to a file, as the project's part follows.
code2=0
python3 -I - "$result" "$mode" "$code" "$output" "${started:-0}" "$tmp/outcome" <<'PY' || code2=$?
import glob, json, os, sys
r, mode, code = json.load(open(sys.argv[1])), sys.argv[2], int(sys.argv[3])
output, started = sys.argv[4], int(sys.argv[5])
# This run's master lights: WBPP never overwrites, it adds "_(1)" and so on to a name it finds.
masters = sorted(p for p in glob.glob(os.path.join(output, "master", "masterLight*.xisf"))
                 if os.path.getmtime(p) >= started - 1)
if mode == "run":
    if r.get("log"):
        print("WBPP log: " + r["log"], file=sys.stderr)
        report = r["log"][:-len(".log")] + "_SmartReport.txt" if r["log"].endswith(".log") else ""
        if os.path.isfile(report):
            print("WBPP report: " + report, file=sys.stderr)
    for s in r.get("failedSteps", []):
        print("failed step: " + s, file=sys.stderr)
    for g in r.get("gradient", []):
        print(f'Gradient correction, {g["group"]}: '
              + ("corrected" + (f' ({g["detail"]})' if g["detail"] else "") if g["corrected"]
                 else "NOT corrected: " + g["detail"]), file=sys.stderr)
uncorrected = [g["group"] for g in r.get("gradient", []) if not g["corrected"]]
if not r["ok"]:
    print("error: " + r.get("error", "WBPP failed"), file=sys.stderr)
    sys.exit(2)
if mode == "run":
    print(f"Master lights, in {os.path.join(output, 'master')}:" if masters
          else "No master light was written.", file=sys.stderr)
    for p in masters:
        print("  " + os.path.basename(p), file=sys.stderr)
    print(f'WBPP finished: {r["steps"]} steps, {len(r["failedSteps"])} failed', file=sys.stderr)
    nf = len(r["failedSteps"])
    with open(sys.argv[6], "w") as f:
        print(f'{"bad" if nf or not masters else "warn" if uncorrected else "ok"} WBPP finished: {r["steps"]} steps'
              f'{f", {nf} failed" if nf else ""}'
              f'{"; gradients not corrected: " + ", ".join(uncorrected) if uncorrected else ""}; {len(masters)} master light(s) in '
              f'{os.path.relpath(os.path.join(output, "master"), os.path.dirname(os.path.dirname(output)))}',
              file=f)
    code = max(code, 2 if r["failedSteps"] or uncorrected else 0)
sys.exit(code)
PY
code=$code2 level="" outcome=""
[[ ! -s $tmp/outcome ]] || read -r level outcome <"$tmp/outcome"

# --- the project --------------------------------------------------------------
if $to_project && [[ -n $level ]]; then
  # The masters of this run, in a job as core.js takes it, and their size; a group without one is told.
  python3 -I - "$result" "$tmp/job.json" "$correct" "$ha_width" "$oiii_width" "$PIS_ROOT/lib" >"$tmp/bytes" <<'PY'
import json, os, sys
masters = json.load(open(sys.argv[1]))["masters"]
have = [m for m in masters if m["path"]]
for m in masters:
    print(f'{m["group"]}: ' + (f'{m["kind"]} master, {os.path.basename(m["path"])}' if m["path"]
                               else "no autocropped master, so nothing to add to the project"), file=sys.stderr)
correct, ha, oiii = sys.argv[3] == "true", sys.argv[4], sys.argv[5]
sys.path.insert(0, sys.argv[6])
import batch
def row(m):
    widths = {"haWidth": float(ha), "oiiiWidth": float(oiii)} if m["narrowband"] and ha else {}
    return {"id": m["id"], "path": m["path"], "narrowband": m["narrowband"], "object": "nebula", **widths}
step = {"process": "gradient-color", "title": "Corrections",
        "settings": batch.complete("gradient-color", {"mgc": False, "spcc": False})}
json.dump({"add": [row(m) for m in have], "steps": [step] if correct else []},
          open(sys.argv[2], "w"))
print(sum(os.path.getsize(m["path"]) for m in have), len(have), len(masters) - len(have))
PY
  read -r bytes have missing <"$tmp/bytes"
  if [[ -n $batch_job ]]; then
    to=$(dirname "$batch_job")
    python3 -I -c '
import json, os, sys
for a in json.load(open(sys.argv[1]))["add"]: print(os.path.getsize(a["path"]))' "$tmp/job.json" >"$to/bytes"
    [[ $level != ok ]] || ((code == 0)) || level=warn
    echo "$level $outcome" >"$to/stacked.outcome"
    mv "$tmp/job.json" "$to/stacked.json"
    exit "$code"
  fi
  $correct && bytes=$((bytes * 2))
  project_error="" bad=0
  if ((have == 0)); then project_error="there is no autocropped master"
  # the project may have changed during the run
  elif ! project_error=$( (pis_project; pis_project_check) 2>&1); then project_error=${project_error#error: }
  elif ! pis_project_room "$bytes"; then project_error=$room_error
  else
    echo "Adding to the project: $PI_PROJECT" >&2
    if pis_project_job "$tmp" 7200 "$tmp/job.json" >&2; then
      bad=$project_failed
      added=$(python3 -I -c '
import json, sys
print(", ".join(a["id"] for a in json.load(open(sys.argv[1]))["added"]))' "$tmp/project.json")
    fi
  fi
  if [[ -n $project_error ]]; then
    echo "error: nothing added, the project is as it was: $project_error" >&2
    level=bad outcome+="; nothing added to the project: $project_error"
  else
    echo "Saved the project, with $added added." >&2
    outcome+="; $added added to the project"
    if ((bad)); then outcome+=", $bad without the corrections"
    elif $correct; then outcome+=" and corrected"; fi
    ((missing == 0)) || outcome+=", $missing group(s) without a master"
    [[ $level != ok ]] || ((bad + missing == 0)) || level=warn
  fi
  [[ -z $project_error ]] && ((bad + missing == 0)) || code=2
fi
[[ -z $level ]] || pis_result "$level" "$outcome"
exit "$code"
}
