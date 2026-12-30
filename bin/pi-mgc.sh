#!/usr/bin/env bash
# pi-mgc.sh — correct an image's gradients and colours in the PixInsight project, with the steps that come
# first: ImageSolver, BlurXTerminator (correct only), Ha removal if asked for,
# SpectrophotometricFluxCalibration, MultiscaleGradientCorrection, then
# SpectrophotometricColorCalibration, run on the image VIEW, and the project saved with them in the
# image's history.
#
# Usage: pi-mgc.sh [options] VIEW
#   VIEW                   the image's identifier in the project, as in PixInsight's view list
#                          (e.g. MasterLight_ircut)
#       --no-solve         skip ImageSolver (a new astrometric solution)
#       --no-bxt           skip BlurXTerminator (correct only)
#       --ha-removal       take the Ha out of green and blue (see below); implies --narrowband
#       --ha-strength PCT  with --ha-removal: apply this much of the weights found, in percent
#                          (default: chosen for green and blue each, see below). Without
#                          --ha-removal: ignored
#       --no-spfc          skip SpectrophotometricFluxCalibration
#       --narrowband       the image is from a dual-band filter: SPFC and SPCC in narrowband mode, for Ha
#                          (656.3 nm) and OIII (500.7 nm); otherwise broadband, with PixInsight's
#                          default filters (the Sony colour sensor curves with a UV/IR-cut filter)
#       --bandwidth NM     with --narrowband: the filter's bandwidths, Ha then OIII ("15 35"), or
#                          one for both (default: the two in PI_DUO_BANDWIDTH, see
#                          config.example, else PixInsight's, 3)
#       --no-mgc           skip MultiscaleGradientCorrection
#       --scale PX         MultiscaleGradientCorrection's gradient scale, in pixels: 128, 192, 256,
#                          384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144 or 8192 (default 1024);
#                          less follows finer gradients, but can take out real nebulosity.
#                          With --no-mgc: ignored
#       --no-spcc          skip SpectrophotometricColorCalibration and the stretch on screen
#       --timeout S        give PixInsight up to S seconds (default 1800)
#   -n, --dry-run          check the project and the image, and say what would be done
#   -h, --help
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example), so
# the command names only the image. A hidden PixInsight loads the project, runs the steps on the
# image, and saves the project beside the old one; only when everything worked does the new copy
# take the old one's place. So the project needs as much free space again on its drive while
# this runs. Close the project in PixInsight first: if it is open there, saving it there later
# would undo this. ImageSolver starts from the image's own coordinates and scale; SPFC needs the
# solution, so with --no-solve the image must have one already (WBPP's masters do).
#
# MultiscaleGradientCorrection compares the image with the MARS sky survey and finds the scale
# factors itself. It needs SPFC's calibration: with --no-spfc the image must have one already. With
# --narrowband it runs in dual narrowband mode, red as Ha, green and blue as OIII. The MARS files
# are those chosen in the usual PixInsight's MultiscaleGradientCorrection.
#
# SpectrophotometricColorCalibration measures the stars' colours against the Gaia catalogue. Its
# background reference is a 50 x 50 pixel patch of dark sky with few stars, which pyx finds and
# prints with its levels before and after. The white reference is Average Spiral Galaxy, or Photon
# Flux with --narrowband. The image then gets a linked stretch on screen (its data stay linear). It
# too needs the astrometric solution; an image that isn't in colour is left as it is.
#
# A dual-band filter's Ha also reaches the green and blue pixels, along with Hb, which looks the
# same. --ha-removal measures how much, on the image itself (it must be linear), and takes it out
# with PixelMath: G - (R - med(R))*weight, and the same for blue. It measures many small areas of
# nebula, and says how far they agree. Where OIII follows the Ha everywhere it can't tell them
# apart, and the weights come out high. Without a clear answer it stops, with the project as it was.
# It then applies as much of each weight, from 100% down to 60% in steps of 5, as leaves no dark
# hole in bright nebula, and says what it chose and which dark spots it ignored: small ones in
# faint nebula, and bright red stars.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 PixInsight
# or one of the steps failed (the project is left as it was).

#gui title "Gradient and color correction"
#gui order 52
#gui section "Process"
#gui pxproject
#gui nocwd
#gui arg VIEW view "label=Image"
#gui option --no-solve invert "label=ImageSolve"
#gui option --no-bxt invert "label=BlurXTerminator (correct only)"
#gui option --narrowband ask "label=Dual-band image"
#gui option --ha-removal needs=--narrowband "label=Ha removal"
#gui option --ha-strength needs=--ha-removal "label=Ha removal strength (%, empty: automatic)"
#gui option --no-spfc invert "label=SPFC"
#gui option --bandwidth needs=--narrowband "default=$PI_DUO_BANDWIDTH|3" "label=Filter bandwidth: Ha, OIII (nm)"
#gui option --no-mgc invert "label=MGC"
#gui option --scale needs=--no-mgc default=1024 "choices=128,192,256,384,512,768,1024,1536,2048,3072,4096,6144,8192" "label=MGC gradient scale (pixels)"
#gui option --no-spcc invert "label=SPCC"
#gui option --timeout "label=Timeout (s)"

{  # read in full before running, so editing this file can't change a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_load_config

usage() { sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; }

solve=true bxt=true ha=false strength="" spfc=true narrowband=false bandwidth="" mgc=true scale=1024 spcc=true timeout=1800 dry=false args=()
while (($#)); do
  case "$1" in
    --no-solve)    solve=false; shift ;;
    --no-bxt)      bxt=false; shift ;;
    --ha-removal)  ha=true; shift ;;
    --ha-strength) pis_need_value "$@"; strength=$2; shift 2 ;;
    --no-spfc)     spfc=false; shift ;;
    --narrowband)  narrowband=true; shift ;;
    --bandwidth)   pis_need_value "$@"; bandwidth=$2; shift 2 ;;
    --no-mgc)      mgc=false; shift ;;
    --scale)       pis_need_value "$@"; scale=$2; shift 2 ;;
    --no-spcc)     spcc=false; shift ;;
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
[[ $solve == true || $bxt == true || $ha == true || $spfc == true || $mgc == true || $spcc == true ]] \
  || pis_die "--no-solve, --no-bxt, --no-spfc, --no-mgc and --no-spcc: nothing to do"
if [[ $ha == true ]]; then narrowband=true; else strength=""; fi
if [[ -n $strength ]]; then
  [[ $strength =~ ^[1-9][0-9]?$|^100$ ]] || pis_die "--ha-strength: a percentage from 1 to 100, not $strength"
fi
[[ $mgc == false || $scale =~ ^(128|192|256|384|512|768|1024|1536|2048|3072|4096|6144|8192)$ ]] \
  || pis_die "--scale: one of 128, 192, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144 and 8192, not $scale"
[[ $timeout =~ ^[1-9][0-9]*$ ]] || pis_die "--timeout: a number of seconds, not $timeout"
ha_width="" oiii_width=""
if [[ -n $bandwidth ]]; then
  [[ $narrowband == true ]] || pis_die "--bandwidth is for --narrowband"
  [[ $bandwidth =~ ^\ *([0-9]+(\.[0-9]+)?)(\ *[,\ ]\ *([0-9]+(\.[0-9]+)?))?\ *$ ]] \
    || pis_die "--bandwidth: nanometres, one number or two (Ha then OIII, such as \"15 35\"), not $bandwidth"
  ha_width=${BASH_REMATCH[1]} oiii_width=${BASH_REMATCH[4]:-${BASH_REMATCH[1]}}
elif [[ $narrowband == true ]]; then
  pis_duo_bandwidth
fi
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

steps=()
[[ $solve == true ]] && steps+=("ImageSolver")
[[ $bxt == true ]] && steps+=("BlurXTerminator (correct only)")
[[ $ha == true ]] && steps+=("Ha removal (${strength:-automatic strength}${strength:+%})")
if [[ $spfc == true ]]; then
  if [[ $narrowband == true ]]; then steps+=("SPFC, narrowband${ha_width:+ (Ha $ha_width nm, OIII $oiii_width nm)}")
  else steps+=("SPFC, broadband"); fi
fi
if [[ $mgc == true ]]; then
  if [[ $narrowband == true ]]; then steps+=("MGC, dual narrowband (scale $scale)")
  else steps+=("MGC (scale $scale)"); fi
fi
if [[ $spcc == true ]]; then
  if [[ $narrowband == true ]]; then steps+=("SPCC, narrowband"); else steps+=("SPCC, broadband"); fi
fi
plan=$(printf '%s, then ' "${steps[@]}"); plan=${plan%, then }

# BlurXTerminator, Ha removal, MGC and SPCC each keep the image as it was in the history: about as much
# again as the project's largest file.
largest=$(find "$PI_PROJECT" -type f -printf '%s\n' | sort -n | tail -1)
kept=0
for on in "$bxt" "$ha" "$mgc" "$spcc"; do [[ $on == false ]] || kept=$((kept + 1)); done
pis_project_room "$((largest * (kept > 0 ? kept : 1)))" || pis_die "$room_error"

if [[ $dry == true ]]; then
  echo "Would run on $view: $plan; then save the project."
  pis_result ok "Dry run: $view is in the project; would run $plan"
  exit 0
fi

pis_project_open_note
tmp=$(mktemp -d "${TMPDIR:-/tmp}/correct.XXXXXX")
trap 'rm -rf "$tmp"; pis_project_cleanup' EXIT

echo "Running on $view: $plan."
if ! pis_project_job "$tmp" "$timeout" "[]" "[{\"view\": \"$view\", \"narrowband\": $narrowband}]" \
     solve "$solve" bxt "$bxt" haRemoval "$ha" haStrength "$strength" spfc "$spfc" haWidth "$ha_width" oiiiWidth "$oiii_width" \
     mgc "$mgc" mgcScale "$scale" spcc "$spcc"; then
  echo "error: not done, the project is as it was: $project_error" >&2
  pis_result bad "Not done, the project is as it was: $project_error"
  exit 3
fi
echo "Saved the project, with $plan in $view's history."
pis_result ok "$view: $plan; project saved"
exit 0
}
