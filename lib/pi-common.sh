# shellcheck shell=bash
# pi-common.sh — shared helpers for the Pyx bash tools. Source it; don't run it.
#
# Settings, each from the environment, else from the config file, else the default:
#   PI_EXE               PixInsight launcher      (default /opt/PixInsight/bin/PixInsight.sh)
#   PI_LIBRARY_ROOT      folder holding the master libraries (no default)
#   PI_BIAS_LIBRARY      bias masters             (default $PI_LIBRARY_ROOT/BiasLibrary)
#   PI_DARK_LIBRARY      dark masters             (default $PI_LIBRARY_ROOT/DarkLibrary)
#   PI_DARKFLAT_LIBRARY  dark-flat masters        (default $PI_LIBRARY_ROOT/DarkFlatsLibrary)
#   PI_WBPP_ICONS        process icon file with the CosmeticCorrection icon, for pi-wbpp.sh and
#                        pi-reject-subframes.sh (default: the repository's
#                        pjsr/cosmetic-correction.xpsm)
#   PI_SITE_MIDNIGHT     site local midnight, UTC hour (default: from the frames' SITELONG)
#   PI_WORK_DIR          pi-reject-subframes.sh work folder (default: the session's
#                        results/.sfs-work)
#   PI_TIMINGS           pi-wbpp.sh's timing model (default: timings.json beside the config file)
#   PI_PROCESS_DEFAULTS  pi-process-history.sh's cache of PixInsight's process defaults (default:
#                        process-defaults.json beside the config file)
#   PI_ARCHIVE_DIR       where pi-archive.sh builds a project's work copy (no default)
#   PI_BACKUP_DIR        pi-archive.sh --bu: the backup drive's archive folder (no default)
#   PI_B2_REMOTE         pi-archive.sh --b2: rclone remote and bucket, e.g. b2:bucket (no default)
#   PI_ARCHIVE_CATALOG   pi-archive.sh's catalog of manifests (default: archive-catalog/ beside
#                        the config file)
#   (pi-restore-archive.sh restores from the first three, and checks against the catalog)
#   PI_TARGETS_DIR       folder holding the projects, for pi-new-session.sh (no default)
#   PI_ASIAIR_DIR        pi-live-copy.sh: the ASIAIR's image share (default: found under
#                        /run/user/UID/gvfs, else /mnt/asiair, else pi-mount-asiair.sh's)
#   PI_ASIAIR_URL        pi-mount-asiair.sh: the share to mount (default
#                        smb://asiair@asiair.local/Udisk Images)
#   PI_ASIAIR_LINK       pi-mount-asiair.sh: a link it points at the mounted share (default
#                        ~/cloud/asiair; empty: no link)
#   PI_LIVE_STACK_DIR    pi-live-copy.sh: the folder a live stack watches (no default)
#   PI_DUO_BANDWIDTH     the dual-band filter's bandwidths in nm, Ha then OIII, e.g. "15 35", for
#                        pi-wbpp.sh --gradient and pi-mgc.sh --narrowband (default:
#                        PixInsight's, 3 nm for both)
#   PI_PROJECT           the PixInsight project (.pxiproject folder) that the project scripts
#                        (pi-mgc.sh, pi-wbpp.sh --to-project) work on, by view identifier
#                        (default: the one chosen at the top of pyx's page, kept in the file "project" beside the config file)
# Config file: $PIS_CONFIG, default ${XDG_CONFIG_HOME:-~/.config}/pyx/config (or the folder's
# old name, pixinsight-scripts, while there's no pyx folder), a bash file of VAR=value lines
# (see config.example).

# shellcheck disable=SC2034  # used by the scripts that source this file
PIS_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
if [[ -z ${PIS_CONFIG:-} ]]; then
  PIS_CONFIG=${XDG_CONFIG_HOME:-$HOME/.config}/pyx
  [[ ! -d $PIS_CONFIG && -d ${PIS_CONFIG%/pyx}/pixinsight-scripts ]] && PIS_CONFIG=${PIS_CONFIG%/pyx}/pixinsight-scripts
  PIS_CONFIG+=/config
fi

pis_load_config() {
  local v vars=(PI_EXE PI_LIBRARY_ROOT PI_BIAS_LIBRARY PI_DARK_LIBRARY PI_DARKFLAT_LIBRARY
                PI_WBPP_ICONS PI_SITE_MIDNIGHT PI_WORK_DIR PI_TIMINGS PI_ARCHIVE_DIR
                PI_ARCHIVE_CATALOG PI_BACKUP_DIR PI_B2_REMOTE PI_TARGETS_DIR PI_ASIAIR_DIR
                PI_LIVE_STACK_DIR PI_PROCESS_DEFAULTS PI_ASIAIR_URL PI_ASIAIR_LINK PI_PROJECT
                PI_DUO_BANDWIDTH)
  local -A env_set=()
  for v in "${vars[@]}"; do [[ -n ${!v+x} ]] && env_set[$v]=${!v}; done
  # shellcheck source=/dev/null
  [[ -f $PIS_CONFIG ]] && source "$PIS_CONFIG"
  for v in "${!env_set[@]}"; do printf -v "$v" '%s' "${env_set[$v]}"; done
  PI_EXE=${PI_EXE:-/opt/PixInsight/bin/PixInsight.sh}
  PI_WBPP_ICONS=${PI_WBPP_ICONS:-$PIS_ROOT/pjsr/cosmetic-correction.xpsm}
  PI_TIMINGS=${PI_TIMINGS:-$(dirname "$PIS_CONFIG")/timings.json}
  PI_PROCESS_DEFAULTS=${PI_PROCESS_DEFAULTS:-$(dirname "$PIS_CONFIG")/process-defaults.json}
  PI_ARCHIVE_CATALOG=${PI_ARCHIVE_CATALOG:-$(dirname "$PIS_CONFIG")/archive-catalog}
  # The project chosen on pyx's page wins over the config file's (not over the environment's).
  if [[ -z ${env_set[PI_PROJECT]:-} && -s $(dirname "$PIS_CONFIG")/project ]]; then
    IFS= read -r PI_PROJECT <"$(dirname "$PIS_CONFIG")/project" || true
  fi
  if [[ -n ${PI_LIBRARY_ROOT:-} ]]; then
    PI_BIAS_LIBRARY=${PI_BIAS_LIBRARY:-$PI_LIBRARY_ROOT/BiasLibrary}
    PI_DARK_LIBRARY=${PI_DARK_LIBRARY:-$PI_LIBRARY_ROOT/DarkLibrary}
    PI_DARKFLAT_LIBRARY=${PI_DARKFLAT_LIBRARY:-$PI_LIBRARY_ROOT/DarkFlatsLibrary}
  fi
}

# For a batch's stacking run, the reason goes to the batch too (pis_process).
pis_die() {
  [[ -z ${PIS_BATCH_JOB:-} ]] || echo "$*" >"$PIS_BATCH_JOB.error"
  echo "error: $*" >&2
  exit 1
}

# pis_need_value "$@" — inside an option loop: the option in $1 must be followed by a value.
pis_need_value() { (($# >= 2)) || pis_die "option $1 needs a value"; }

# pis_duo_bandwidth — set ha_width and oiii_width from PI_DUO_BANDWIDTH, or both to nothing
# (PixInsight's own default) when it isn't set.
# shellcheck disable=SC2034  # used by the scripts that source this file
pis_duo_bandwidth() {
  local n='([0-9]+(\.[0-9]+)?)'
  ha_width="" oiii_width=""
  [[ -n ${PI_DUO_BANDWIDTH:-} ]] || return 0
  [[ $PI_DUO_BANDWIDTH =~ ^\ *$n\ +$n\ *$ ]] \
    || pis_die "PI_DUO_BANDWIDTH: two bandwidths in nm, Ha then OIII, such as \"15 35\", not $PI_DUO_BANDWIDTH"
  ha_width=${BASH_REMATCH[1]} oiii_width=${BASH_REMATCH[3]}
}

# pis_project — check PI_PROJECT, the PixInsight project the project scripts work on, and set
# PI_PROJECT to its full path without a trailing slash.
pis_project() {
  [[ -n ${PI_PROJECT:-} ]] || pis_die "no PixInsight project chosen: choose one at the top of pyx's page, or set PI_PROJECT"
  PI_PROJECT=${PI_PROJECT%/}
  [[ -d $PI_PROJECT ]] || pis_die "the PixInsight project is not there: $PI_PROJECT"
  [[ -f $PI_PROJECT/project.xosm ]] || pis_die "not a PixInsight project (no project.xosm in it): $PI_PROJECT"
  PI_PROJECT=$(cd "$PI_PROJECT" && pwd -P)
}

# pis_project_views — the identifiers of the images (main views) in PI_PROJECT, one a line.
pis_project_views() {
  { grep -o '<MainView id="[^"]*"' "$PI_PROJECT/project.xosm" || true; } | sed 's/^<MainView id="//; s/"$//'
}

# pis_project_check — before a project script starts: its path can be used, and no earlier run left
# the project moved aside.
pis_project_check() {
  local old
  [[ $PI_PROJECT != *'"'* ]] || pis_die "the project's path has a \" in it, which PixInsight's commands can't take"
  old=$(dirname "$PI_PROJECT")/.$(basename "$PI_PROJECT" .pxiproject).pyx-old.pxiproject
  [[ ! -e $old ]] || pis_die "an earlier run left $old: look in it, and remove it or put it back"
}

# pis_project_room [BYTES] — 0 when the project's drive has room for a new copy of it with
# BYTES more in it; otherwise 1, with the reason in room_error.
pis_project_room() {
  local size free need
  size=$(du -sb "$PI_PROJECT" | cut -f1)
  free=$(df -B1 --output=avail "$(dirname "$PI_PROJECT")" | tail -1 | tr -d ' ')
  need=$((size + size / 10 + ${1:-0} + 100 * 1024 * 1024))
  ((free < need)) || return 0
  room_error="not enough room beside the project: saving it needs about $((need / 1048576)) MiB free on its drive ($((free / 1048576)) MiB are)"
  return 1
}

# pis_project_open_note — say so when PixInsight is open.
pis_project_open_note() {
  local slot
  slot=$(pis_find_slot)
  [[ -n $slot ]] || return 0
  echo "Note: PixInsight is open (slot $slot). If this project is open in it, close it without saving" >&2
  echo "      before this saves the project, then open it again; saving it there would undo this." >&2
}

# pis_project_job DIR TIMEOUT_S JOB_JSON — run a job (as pjsr/core.js describes it) on PI_PROJECT in a hidden
# PixInsight, with DIR for its files. The project is saved beside the old one, and takes its place only
# when the job changed something in it and every image is in it; otherwise the project is left as it was.
# Prints what was done. Returns 0 ok, even when a step failed on an image if something else worked
# (project_failed: how many), and 3 when the project was not changed, with the reason in project_error.
# A job that only reports leaves the project alone too, and returns 0. The job's result is DIR/project.json.
pis_project_job() {
  local dir=$1 timeout=$2 parent name new old id n i cfg result by job changed saves
  project_error="" project_failed=0
  parent=$(dirname "$PI_PROJECT") name=$(basename "$PI_PROJECT" .pxiproject)
  new=$parent/.$name.pyx-new.pxiproject old=$parent/.$name.pyx-old.pxiproject
  result=$dir/project.json
  by=$(basename "$0")
  job=$dir/pyx-${by%.sh}.js   # an image's history names it, for the ImageSolver step
  rm -rf -- "$new"   # left by a run that was stopped
  project_new=$new   # for the caller's exit trap: pis_project_cleanup
  cfg=$(python3 -I -c '
import json, sys
job = json.load(open(sys.argv[1]))
job.update(runBy="pyx, " + sys.argv[2], resultPath=sys.argv[3], progressPath=sys.argv[4])
print("#engine v8\nvar CFG = " + json.dumps(job) + ";")' "$3" "$by" "$result" "$dir/project-progress")
  { echo "$cfg"; cat "$PIS_ROOT/pjsr/open-images.js"; } >"$dir/open.js"
  { echo "$cfg"
    (cd "$PIS_ROOT/pjsr" && cat slot1-databases.js ha-removal.js background.js halos.js sharpen.js noise.js \
       engines.js core.js process/*.js run-batch.js); } >"$job"
  # How many images it adds, and whether it can change the project: not when every step only reports.
  read -r n saves < <(python3 -I -c '
import json, sys
j = json.load(open(sys.argv[1]))
print(len(j["add"]), "false" if not j["add"] and all(s["settings"].get("reportOnly") for s in j["steps"]) else "true")' "$3")
  # PixInsight's own commands: load the project, run the job, save it as a new copy. The copy is
  # saved even when the job fails (a command script can't stop part way); it is then thrown away.
  { printf 'project load "%s"\n' "$PI_PROJECT"
    ((n == 0)) || printf 'run "%s"\n' "$dir/open.js"
    for ((i = 0; i < n; i++)); do echo "duplicate -i=pyx_new_$i pyx_src_$i"; done
    printf 'run "%s"\n' "$job"
    [[ $saves == false ]] || printf 'project save "%s"\n' "$new"; } >"$dir/project.scp"
  if ! pis_run_pjsr "$dir/project.scp" "$result" "$timeout" "" "$dir/project.log" "$dir/project-progress"; then
    project_error=${pis_run_error:-PixInsight gave no result}
  elif ! python3 -I "$PIS_ROOT/lib/batch.py" report "$result"; then
    project_error=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get("error"))' "$result")
  else
    { read -r changed project_failed; IFS= read -r project_error; } < <(python3 -I -c '
import json, sys
r = json.load(open(sys.argv[1]))
print("true" if r["changed"] else "false", len(r["failed"]))
print(r["failed"][0]["title"] + " on " + r["failed"][0]["view"] + ": " + " ".join(r["failed"][0]["error"].split())
      if r["failed"] and not r["changed"] else "")' "$result")
    if [[ $changed == false ]]; then
      pis_project_cleanup
      [[ -z $project_error ]] || return 3
      return 0
    fi
    while IFS= read -r id; do
      [[ -f $new/project.xosm ]] && grep -q "<MainView id=\"$id\"" "$new/project.xosm" \
        || project_error="PixInsight didn't save the project"
    done < <({ pis_project_views; python3 -I -c '
import json, sys
r = json.load(open(sys.argv[1]))
for i in [a["id"] for a in r["added"]] + r["created"]: print(i)' "$result"; })
  fi
  if [[ -z $project_error ]]; then
    if mv -- "$PI_PROJECT" "$old"; then
      if mv -- "$new" "$PI_PROJECT"; then rm -rf -- "$old"
      else mv -- "$old" "$PI_PROJECT"; project_error="could not put the new copy in place"; fi
    else project_error="could not move the old copy aside"; fi
  fi
  pis_project_cleanup
  [[ -z $project_error ]] || return 3
}
project_new="" project_failed=0
pis_project_cleanup() { [[ -z $project_new || ! -d $project_new ]] || rm -rf -- "$project_new"; }

# pis_process PROCESS "$@" — the whole of a script that runs one of pyx's processes (its name in
# pjsr/processes.json), or, with "batch", a batch of them, on images of the project: options, checks,
# dry run, job and report. The script itself has only its help and the page's hints.
# A batch's stacking step is run first, by pi-wbpp.sh: PIS_BATCH_JOB tells that which images to expect,
# and it leaves its masters and its outcome beside that file for the project's part.
pis_process() {
  local process=$1 a dry timeout copies line largest tmp code=0 level outcome missing stack=() todo
  shift
  usage() { sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; }
  for a in "$@"; do [[ $a != -h && $a != --help ]] || { usage; exit 0; }; done
  pis_load_config
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/pyx-process.XXXXXX")
  # shellcheck disable=SC2064  # tmp is local: its value now
  trap "rm -rf '$tmp'; pis_project_cleanup" EXIT
  batch() { PIS_CONFIG_DIR=$(dirname "$PIS_CONFIG") PI_DUO_BANDWIDTH=${PI_DUO_BANDWIDTH:-} python3 -I "$PIS_ROOT/lib/batch.py" "$@"; }
  line=$(batch job "$process" "$tmp/job.json" "$@" 2>"$tmp/error") || code=$?
  ((code != 64)) || usage >&2
  ((code == 0)) || pis_die "$(<"$tmp/error")"
  cat "$tmp/error" >&2
  read -r dry timeout copies <<<"$line"
  pis_require
  pis_project
  pis_project_check

  echo "Project: $PI_PROJECT"
  missing=$(pis_project_views | batch missing "$tmp/job.json")
  if [[ -n $missing ]]; then
    echo "error: $missing; the project's images:" >&2
    pis_project_views | sed 's/^/  /' >&2
    pis_result bad "${missing^}"
    exit 2
  fi
  # An image is at most about as large as the project's largest file, or the largest master being added.
  room() {
    ((copies > 0)) || return 0
    largest=$({ find "$PI_PROJECT" -type f -printf '%s\n'; [[ ! -f $tmp/bytes ]] || cat "$tmp/bytes"; } | sort -n | tail -1)
    pis_project_room $((largest * copies))
  }
  room || pis_die "$room_error"
  mapfile -d '' -t stack < <(batch stack "$tmp/job.json")
  if [[ $dry == true ]]; then
    level=ok
    if ((${#stack[@]})); then
      pis_stack_step "$tmp/job.json" "${stack[@]}" --dry-run || code=$?
      ((code == 0 || code == 2)) || pis_stack_refused "$tmp/job.json" "$code"
      ((code == 0)) || level=warn   # it has said what is wrong
    fi
    batch plan "$tmp/job.json" dry
    pis_result "$level" "Dry run: $(batch plan "$tmp/job.json" dry | paste -sd ' ')"
    [[ $level == ok ]] || exit 4
    exit 0
  fi

  batch plan "$tmp/job.json" run
  if ((${#stack[@]})); then
    pis_event "@step 1 running"
    pis_event "step 1 started: stacking"
    pis_stack_step "$tmp/job.json" "${stack[@]}" || code=$?
    ((code != 1 && code != 130)) || pis_stack_refused "$tmp/job.json" "$code"
    pis_event "step 1 ended: stacking"
    read -r copies todo < <(batch stacked "$tmp/job.json" "$tmp/stacked.json" "$tmp/stacked.outcome")
    if ((todo == 0)); then
      missing="WBPP gave no master to work on"
      [[ ! -s $tmp/job.json.error ]] || missing="Not stacked: $(<"$tmp/job.json.error")"
      echo "error: nothing to add to the project, which is as it was" >&2
      pis_result bad "$missing; the project is as it was"
      exit 3
    fi
    # That took a while, and the project may have changed.
    missing=$( (pis_project; pis_project_check) 2>&1) || true
    missing=${missing#error: }
    [[ -n $missing ]] || missing=$(pis_project_views | batch missing "$tmp/job.json")
    [[ -n $missing ]] || room || missing=$room_error
    if [[ -n $missing ]]; then
      echo "error: the project is as it was: $missing. What WBPP made is in its results folder." >&2
      pis_result bad "Stacked, but the project is as it was: $missing"
      exit 3
    fi
  fi
  ((copies == 0)) || pis_project_open_note
  if ! pis_project_job "$tmp" "$timeout" "$tmp/job.json"; then
    echo "error: not done, the project is as it was: $project_error" >&2
    pis_result bad "Not done, the project is as it was: $project_error"
    exit 3
  fi
  read -r level outcome < <(batch outcome "$tmp/project.json" "$tmp/job.json")
  echo "Done. $outcome."
  pis_result "$level" "$outcome"
  [[ $level == ok ]] || exit 4
  exit 0
}

# pis_stack_step JOB_JSON FOLDER [OPTION...] — a batch's stacking step: pi-wbpp.sh, in its folder.
pis_stack_step() (
  job=$1 folder=$2
  shift 2
  cd "$folder" 2>/dev/null || PIS_BATCH_JOB=$job pis_die "no such folder: $folder"
  PIS_BATCH_JOB=$job PI_PROJECT=$PI_PROJECT "$PIS_ROOT/bin/pi-wbpp.sh" --to-project "$@"
)
# pis_stack_refused JOB_JSON CODE — end the batch there: the stacking didn't start, or was stopped.
pis_stack_refused() {
  local why="see above"
  (($2 != 130)) || exit 130
  [[ ! -s $1.error ]] || why=$(<"$1.error")
  echo "Nothing was run, and the project is as it was." >&2
  pis_result bad "Nothing was run: $why"
  exit "$2"
}

pis_require() {
  [[ -x $PI_EXE ]] || pis_die "PixInsight not found at $PI_EXE (set PI_EXE)"
  command -v python3 >/dev/null || pis_die "python3 is required"
}

# Where a session or project script works, from DIR (its starting folder):
#   inside an imaging session (NAME-sess-YYYYMMDD, or a folder in it): that session
#   in a folder holding sessions (a project): that folder
#   elsewhere: DIR itself
# Sets scope_dir and scope_kind (session|project|folder).
pis_find_scope() {
  local d=$1 re='-sess-[0-9]{8}$'
  while [[ $d != / && ! ${d##*/} =~ $re ]]; do d=$(dirname "$d"); done
  if [[ ${d##*/} =~ $re ]]; then
    scope_dir=$d scope_kind=session
  elif compgen -G "$1/*-sess-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]/" >/dev/null; then
    scope_dir=$1 scope_kind=project
  else
    scope_dir=$1 scope_kind=folder
  fi
}

# Print the slot number of the first live PixInsight instance, or nothing.
pis_find_slot() {
  local s pid
  while read -r s pid; do
    if kill -0 "$pid" 2>/dev/null; then echo "$s"; return; fi
  done < <("$PI_EXE" -e 2>/dev/null | awk '$1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ {print $1, $2}')
}

# Choose where to run: prints a slot number (live) or nothing (headless).
# $1 = auto | live | headless
pis_choose_slot() {
  local mode=$1 slot=""
  [[ $mode != headless ]] && slot=$(pis_find_slot)
  [[ $mode == live && -z $slot ]] && pis_die "--live given but no PixInsight instance is running"
  echo "$slot"
}

# Write a PJSR line "var CFG = {...};" to stdout. Arguments are key value pairs; the values
# "true" and "false" become booleans, everything else stays a string.
pis_cfg_line() {
  python3 -I -c '
import json, sys
a = sys.argv[1:]
d = {k: {"true": True, "false": False}.get(v, v) for k, v in zip(a[0::2], a[1::2])}
print("var CFG = " + json.dumps(d) + ";")' "$@"
}

# A progress bar is drawn only when stderr is a terminal that understands ANSI codes, so
# nothing is added to output that is piped, redirected or captured by another script.
# PI_PROGRESS=0 turns it off.
# pis_archive_lock PROJECT — one pi-archive.sh or pi-restore-archive.sh run at a time per
# project name, which sets the archive copy, the backup folder and the B2 folder. Takes a lock
# on file descriptor 9, outside the project and the copies; it is let go when the script (and
# anything it runs) exits.
pis_archive_lock() {
  local lock
  command -v flock >/dev/null || pis_die "flock is required (the util-linux package)"
  lock=${XDG_RUNTIME_DIR:-${TMPDIR:-/tmp}}/pi-archive-$(printf '%s' "$1" | sha256sum | cut -c1-16).lock
  exec 9>>"$lock" || pis_die "could not open the lock file $lock"
  flock -n 9 || pis_die "another pi-archive.sh or pi-restore-archive.sh run for project $1 is going; wait for it to end"
}

# Progress: a bar on a terminal; PI_PROGRESS=0 turns it off. PI_PROGRESS=lines (set by
# pyx) writes "@progress PERCENT LABEL" lines to stderr instead, one per change.
pis_progress_lines() { [[ ${PI_PROGRESS:-} == lines ]]; }
pis_want_progress() {
  pis_progress_lines || [[ -t 2 && ${TERM:-dumb} != dumb && ${PI_PROGRESS:-1} != 0 ]]
}
# pis_result ok|warn|bad TEXT — the run's outcome in one line, for the GUI's job card. Only
# with PI_PROGRESS=lines (pyx), as "@result LEVEL TEXT" on stderr; a terminal gets
# nothing, so print the outcome normally as well. Python parts write the same line.
pis_result() { pis_progress_lines && printf '@result %s %s\n' "$1" "$2" >&2; return 0; }
# pis_event LINE — something that happened in a run, as it happens. "@step POSITION running|ok|failed|left" is for the
# list of steps on pyx's job card only; any other line is for people, and gets the time in front.
pis_event() {
  pis_want_progress || return 0
  if [[ $1 == @* ]]; then
    if pis_progress_lines; then printf '%s\n' "$1" >&2; fi
    return 0
  fi
  pis_progress_lines || printf '\r\033[K' >&2   # over the progress bar
  printf '%(%H:%M:%S)T  %s\n' -1 "$1" >&2
}
# The progress meters of 7z, rsync and rclone: on a terminal only.
pis_want_tool_progress() { ! pis_progress_lines && pis_want_progress; }

# pis_draw_progress PERCENT LABEL SPINNER
pis_last_progress=""
pis_draw_progress() {
  local pct=$1 width=30 full=# empty=- bar="" i
  if pis_progress_lines; then
    [[ "$pct $2" == "$pis_last_progress" ]] && return 0
    pis_last_progress="$pct $2"
    printf '@progress %s %s\n' "$pct" "$2" >&2
    return 0
  fi
  [[ ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} == *[Uu][Tt][Ff]* ]] && { full=█; empty=░; }
  for ((i = 0; i < width; i++)); do
    if ((i < pct * width / 100)); then bar+=$full; else bar+=$empty; fi
  done
  printf '\r\033[K\033[32m%s\033[0m %3d%%  %s %s' "$bar" "$pct" "$2" "$3" >&2
}

# Pass on the lines of FILE after the first events_seen. A line still being written is left for the next time.
pis_relay_events() {
  local l n=0
  [[ -s $1 ]] || return 0
  while IFS= read -r l; do
    n=$((n + 1))
    ((n > events_seen)) || continue
    events_seen=$n
    pis_event "$l"
  done <"$1"
}

# Redraw from FILE ("PERCENT LABEL", written by the PJSR job), and pass on what it tells in FILE.events, until
# FILE.end is there or the caller is gone. The spinner shows it is alive during steps that report nothing
# until they finish.
pis_watch_progress() {
  local file=$1 pct=0 label="starting PixInsight" p l spin="|/-\\" n=0 events_seen=0 end=false
  while kill -0 $$ 2>/dev/null; do
    [[ ! -e $file.end ]] || end=true   # before reading, so that the last lines are read too
    pis_relay_events "$file.events"
    ! $end || return 0
    if [[ -s $file ]] && read -r p l <"$file" && [[ $p =~ ^[0-9]+$ ]]; then pct=$p label=$l; fi
    pis_draw_progress "$pct" "$label" "${spin:n++%4:1}"
    sleep 0.2
  done
}

# pis_stopped CODE SINCE TIMEOUT_S — why a hidden PixInsight that gave no result ended, from its exit
# code; nothing when it ended by itself. SINCE: when it was started, in seconds since 1970.
pis_stopped() {
  case $1 in
    124) echo "PixInsight was still working after ${3} s, the time limit, and was stopped"; return ;;
    137 | 143) ;;
    *) return 0 ;;
  esac
  # earlyoom and the kernel both say in the journal which program they stopped.
  if journalctl -q -o cat --since "@$2" 2>/dev/null \
      | grep -E 'sending SIG(TERM|KILL) to process .*PixInsight|Out of memory: Killed process .*PixInsight' >/dev/null; then
    echo "the computer ran out of memory, and PixInsight was stopped to free some"
  else
    echo "PixInsight was stopped from outside, perhaps because the computer ran out of memory"
  fi
}

# Tell of swap files that a stopped PixInsight left in the temporary folder, when that is in memory.
pis_swap_note() {
  local dir=${TMPDIR:-/tmp} n bytes
  [[ $(stat -f -c %T "$dir" 2>/dev/null) == tmpfs ]] || return 0
  read -r n bytes < <(find "$dir" -maxdepth 1 -type f -user "$(id -u)" -name '~PI~*.swp' -printf '%s\n' 2>/dev/null \
    | awk '{s += $1} END {printf "%d %.0f\n", NR, s}')
  ((bytes >= 200000000)) || return 0
  echo "warning: $n PixInsight swap file(s) in $dir take up $(numfmt --to=si --suffix=B "$bytes") of memory. If no PixInsight" \
       "is open, they are left over from one that was stopped, and can be deleted: $dir/~PI~*.swp" >&2
}

# Run a PJSR script and wait for the JSON result it writes.
#   pis_run_pjsr SCRIPT RESULT TIMEOUT_S SLOT LOG [PROGRESS_FILE]
# SLOT empty = new hidden instance (Qt "offscreen" platform, so that no window appears). Returns 0 when RESULT exists, 3 on timeout or failure
# (pis_run_error: why, when PixInsight was stopped).
pis_run_pjsr() {
  local watcher="" code=0
  if [[ -n ${6:-} ]] && pis_want_progress; then
    [[ -n $4 ]] && echo "Sending job to the open PixInsight (slot $4)." >&2
    rm -f "$6.end" "$6.events"
    pis_watch_progress "$6" &
    watcher=$!
  fi
  pis_run_job "$@" || code=$?
  if [[ -n $watcher ]]; then
    : >"$6.end" || kill "$watcher" 2>/dev/null || true
    wait "$watcher" 2>/dev/null || true
    if pis_progress_lines; then ((code != 0)) || pis_draw_progress 100 "finished" ""
    elif ((code == 0)); then pis_draw_progress 100 "finished" ""; echo >&2
    else printf '\r\033[K' >&2
    fi
  fi
  return "$code"
}

pis_run_job() {
  local js=$1 result=$2 timeout=$3 slot=$4 log=$5 i code=0 since
  pis_run_error=""
  rm -f "$result"
  if [[ -n $slot ]]; then
    [[ -n ${watcher:-} ]] || echo "Sending job to the open PixInsight (slot $slot); watch its Process Console." >&2
    "$PI_EXE" -x="$slot:$js" >"$log" 2>&1 || { echo "error: could not send the job to slot $slot" >&2; return 3; }
    for ((i = 0; i < timeout * 2; i++)); do
      [[ -s $result ]] && return 0
      sleep 0.5
    done
    echo "error: no result from PixInsight after ${timeout}s" >&2
    return 3
  fi
  [[ -n ${watcher:-} ]] || echo "Running PixInsight headless..." >&2
  since=$(date +%s)
  QT_QPA_PLATFORM=offscreen timeout "$timeout" "$PI_EXE" -n --automation-mode --no-startup-scripts -r="$js" --force-exit >"$log" 2>&1 || code=$?
  [[ -s $result ]] && return 0
  pis_run_error=$(pis_stopped "$code" "$since" "$timeout")
  [[ -z $pis_run_error ]] || { echo "error: $pis_run_error" >&2; return 3; }
  echo "error: PixInsight produced no result; its output:" >&2
  cat "$log" >&2
  return 3
}
