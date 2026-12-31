#!/usr/bin/env bash
# pi-mgc.sh — correct an image's gradients and colours in the PixInsight project, with the steps that come
# first: ImageSolver, BlurXTerminator (correct only), Ha removal if asked for,
# SpectrophotometricFluxCalibration, MultiscaleGradientCorrection, then
# SpectrophotometricColorCalibration, run on each image VIEW, and the project saved with them in the
# image's history.
#
# Usage: pi-mgc.sh [options] VIEW...
#   VIEW...                the images' identifiers in the project, as in PixInsight's view list
#                          (e.g. MasterLight_ircut). An image can say what it is itself, and so differ
#                          from the others: VIEW:broad, VIEW:dual, or VIEW:dual:15,35 with its bandwidths
#       --narrowband       the images are from a dual-band filter (Ha and OIII); otherwise broadband
#       --bandwidth NM     with --narrowband: the filter's bandwidths, Ha then OIII ("15 35"), or
#                          one for both (default: the two in PI_DUO_BANDWIDTH, see
#                          config.example, else PixInsight's, 3)
#       --object TYPE      what the images are of: nebula, galaxy or cluster (default nebula)
#       --no-solve         skip ImageSolver (a new astrometric solution)
#       --no-bxt           skip BlurXTerminator (correct only)
#       --engine NAME      what corrects the blur; for now only bxt, BlurXTerminator
#       --ha-removal       take the Ha out of green and blue (see below); implies --narrowband. An
#                          image given as VIEW:broad is left out of it
#       --ha-strength PCT  with --ha-removal: apply this much of the weights found, in percent
#                          (default: chosen for green and blue each, see below). Without
#                          --ha-removal: ignored
#       --no-spfc          skip SpectrophotometricFluxCalibration
#       --no-mgc           skip MultiscaleGradientCorrection
#       --scale PX         MultiscaleGradientCorrection's gradient scale, in pixels: 128, 192, 256,
#                          384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144 or 8192 (default 1024);
#                          less follows finer gradients, but can take out real nebulosity.
#                          With --no-mgc: ignored
#       --no-spcc          skip SpectrophotometricColorCalibration and the stretch on screen
#       --timeout S        give PixInsight up to S seconds (default 1800 an image)
#   -n, --dry-run          check the project and the images, and say what would be done
#   -h, --help
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example), so
# the command names only the images. A hidden PixInsight loads the project, runs the steps on the
# images, and saves the project beside the old one; only when that worked does the new copy
# take the old one's place. So the project needs as much free space again on its drive while
# this runs. Close the project in PixInsight first: if it is open there, saving it there later
# would undo this. ImageSolver starts from the image's own coordinates and scale; SPFC needs the
# solution, so with --no-solve the image must have one already (WBPP's masters do). With
# --narrowband, SPFC and SPCC run in narrowband mode, for Ha (656.3 nm) and OIII (500.7 nm); otherwise in
# broadband, with PixInsight's default filters (the Sony colour sensor curves with a UV/IR-cut filter).
# If a step fails on an image, that image is put back as it was, and the others go on.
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
# hole in bright nebula, and says what it chose and which small dark spots in faint nebula it
# ignored. A star so red that this would leave it darker than the sky keeps its own light: around
# it, only the Ha of the nebula there is taken out.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 it failed (the project is
# left as it was), 4 it failed on some images, and the project is saved with the others done.

#gui title "Gradient and color correction"
#gui order 52
#gui section "Process"
#gui pxproject
#gui nocwd
#gui target
#gui option --no-solve invert "label=ImageSolve"
#gui option --no-bxt invert "label=Blur correction"
#gui option --engine needs=--no-bxt default=bxt "choices=bxt:BlurXTerminator" "label=Blur correction tool"
#gui option --ha-removal "label=Ha removal (dual-band images only)"
#gui option --ha-strength needs=--ha-removal "label=Ha removal strength (%, empty: automatic)"
#gui option --no-spfc invert "label=SPFC"
#gui option --no-mgc invert "label=MGC"
#gui option --scale needs=--no-mgc default=1024 "choices=128,192,256,384,512,768,1024,1536,2048,3072,4096,6144,8192" "label=MGC gradient scale (pixels)"
#gui option --no-spcc invert "label=SPCC"
#gui option --timeout "label=Timeout (s)"

{  # read in full before running, so editing this file can't change a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_process gradient-color "$@"
# shellcheck disable=SC2317  # pis_process exits; this is in case it ever returns
exit
}
