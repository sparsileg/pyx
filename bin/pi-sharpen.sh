#!/usr/bin/env bash
# pi-sharpen.sh — sharpen an image in the PixInsight project with BlurXTerminator, with the settings
# found to suit that image: it tries them on copies of the image in memory, measures each result, and
# runs BlurXTerminator once on the image VIEW with the best.
#
# Usage: pi-sharpen.sh [options] VIEW
#   VIEW                   the image's identifier in the project, as in PixInsight's view list
#                          (e.g. MasterLight_ircut)
#       --cluster          the image is of a star cluster: Sharpen Stars 0.25 at most
#       --min-star PX      the smallest star size to allow (the stars' FWHM, in pixels): 1.4, 1.5, 1.8 or
#                          2.0 (default 1.5); smaller is tighter. With --stars: ignored
#       --stars N          use this Sharpen Stars, 0 to 0.7 (default: found by trials)
#       --halos N          use this Adjust Star Halos, -0.5 to 0.5 (default: found by trials)
#       --nebula N         use this Sharpen Nonstellar, 0 to 1 (default: found by trials)
#       --report-only      find the settings and print them; the project is only read
#       --timeout S        give PixInsight up to S seconds (default 3600)
#   -n, --dry-run          check the project and the image, and say what would be done
#   -h, --help
#
# Run it on the linear image with its stars in, after pi-mgc.sh and before noise reduction, star removal
# and the stretch. It stops on an image that looks stretched, or that BlurXTerminator has
# sharpened already (correct only doesn't count).
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example). A hidden
# PixInsight loads it and runs the trials, which leave nothing in the image's history. PixInsight can
# save only a whole project, so it is saved beside the old one and takes its place only when everything
# worked: that needs as much free space again on its drive (not with --report-only). Close the
# project in PixInsight first: saving it there later would undo this.
#
# The search changes one setting at a time, in steps of 0.1:
#   Adjust Star Halos      down from 0 while each step takes out at least 1% of the light around the
#                          bright stars
#   Sharpen Stars          the most that leaves the stars no smaller than --min-star
#   Sharpen Nonstellar     up from 0.3 while each step adds at least a tenth to the nebula detail
# A trial is rejected if it makes a dark ring around a star (looked for in each channel) or raises the
# sky's noise by over 5%. If even the gentlest settings are rejected, the project is left as it was.
# BlurXTerminator measures the PSF itself, unless some part of the image has too few stars for that:
# then it is given the star size measured over the whole image.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 PixInsight
# or the sharpening failed (the project is left as it was).

#gui title "Sharpening"
#gui order 53
#gui pxproject
#gui nocwd
#gui arg VIEW view "label=Image"
#gui option --cluster ask "label=Star cluster"
#gui option --min-star default=1.5 "choices=1.4:1.4 (tightest),1.5:1.5 (tight),1.8:1.8 (softer),2.0:2.0 (softest)" "label=Smallest star size (FWHM, pixels)"
#gui option --stars fresh "label=Sharpen Stars (empty: automatic)"
#gui option --halos fresh "label=Adjust Star Halos (empty: automatic)"
#gui option --nebula fresh "label=Sharpen Nonstellar (empty: automatic)"
#gui option --report-only fresh "label=Report only, change nothing"
#gui option --timeout "label=Timeout (s)"

{  # read in full before running, so editing this file can't change a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_load_config

usage() { sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; }

# number OPTION VALUE LOW HIGH — VALUE must be a number from LOW to HIGH.
number() {
  if ! [[ $2 =~ ^-?([0-9]+(\.[0-9]+)?|\.[0-9]+)$ ]] || ! awk -v v="$2" -v a="$3" -v b="$4" 'BEGIN { exit !(v >= a && v <= b) }'; then
    pis_die "$1: a number from $3 to $4, not $2"
  fi
}

cluster=false min_star=1.5 stars="" halos="" nebula="" report=false timeout=3600 dry=false args=()
while (($#)); do
  case "$1" in
    --cluster)     cluster=true; shift ;;
    --min-star)    pis_need_value "$@"; min_star=$2; shift 2 ;;
    --stars)       pis_need_value "$@"; number "$1" "$2" 0 0.7; stars=$2; shift 2 ;;
    --halos)       pis_need_value "$@"; number "$1" "$2" -0.5 0.5; halos=$2; shift 2 ;;
    --nebula)      pis_need_value "$@"; number "$1" "$2" 0 1; nebula=$2; shift 2 ;;
    --report-only) report=true; shift ;;
    --timeout)     pis_need_value "$@"; timeout=$2; shift 2 ;;
    -n|--dry-run)  dry=true; shift ;;
    -h|--help)     usage; exit 0 ;;
    -*)            usage >&2; pis_die "unknown option: $1" ;;
    *)             args+=("$1"); shift ;;
  esac
done
((${#args[@]} == 1)) || { usage >&2; pis_die "give one image identifier"; }
view=${args[0]}
[[ $view =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || pis_die "not an image identifier: $view (letters, digits and _)"
[[ $min_star =~ ^(1\.4|1\.5|1\.8|2|2\.0)$ ]] || pis_die "--min-star: one of 1.4, 1.5, 1.8 and 2.0, not $min_star"
[[ $timeout =~ ^[1-9][0-9]*$ ]] || pis_die "--timeout: a number of seconds, not $timeout"
pis_require
pis_project
pis_project_check

echo "Project: $PI_PROJECT"
mapfile -t views < <(pis_project_views)
found=false
for v in "${views[@]}"; do [[ $v == "$view" ]] && found=true; done
if [[ $found != true ]]; then
  echo "error: the project has no image $view; its images:" >&2
  printf '  %s\n' "${views[@]}" >&2
  pis_result bad "The project has no image $view"
  exit 2
fi

plan="Sharpen Stars ${stars:-automatic}, Adjust Star Halos ${halos:-automatic}, Sharpen Nonstellar ${nebula:-automatic}"
[[ -n $stars ]] || plan+="; stars no smaller than $min_star pixels"
[[ $cluster == false ]] || plan+="; star cluster"

if [[ $report == false ]]; then
  # BlurXTerminator keeps the image as it was in the history: at most the project's largest file.
  pis_project_room "$(find "$PI_PROJECT" -type f -printf '%s\n' | sort -n | tail -1)" || pis_die "$room_error"
  after="then save the project"
else
  after="report only"
fi
if [[ $dry == true ]]; then
  echo "Would sharpen $view: $plan; $after."
  pis_result ok "Dry run: $view is in the project; would sharpen it ($plan; $after)"
  exit 0
fi

[[ $report == true ]] || pis_project_open_note
tmp=$(mktemp -d "${TMPDIR:-/tmp}/sharpen.XXXXXX")
trap 'rm -rf "$tmp"; pis_project_cleanup' EXIT

echo "Sharpening $view: $plan; $after."
# shellcheck disable=SC2034  # used by pis_project_job
[[ $report == false ]] || project_save=false
if ! pis_project_job "$tmp" "$timeout" "[]" "[{\"view\": \"$view\", \"narrowband\": false}]" \
     sharpen true cluster "$cluster" minStar "$min_star" stars "$stars" halos "$halos" nebula "$nebula" reportOnly "$report"; then
  echo "error: not done, the project is as it was: $project_error" >&2
  pis_result bad "Not done, the project is as it was: $project_error"
  exit 3
fi
settings=$(python3 -I -c '
import json, sys
s = json.load(open(sys.argv[1]))["steps"][0]["sharpen"]
print("Sharpen Stars {stars:g}, Adjust Star Halos {halos:g}, Sharpen Nonstellar {nebula:g}".format(**s))' "$tmp/project.json")
if [[ $report == true ]]; then
  echo "Nothing was changed. For $view: $settings."
  pis_result ok "$view: $settings (report only, nothing changed)"
else
  echo "Saved the project, with $view sharpened: $settings."
  pis_result ok "$view: $settings; project saved"
fi
exit 0
}
