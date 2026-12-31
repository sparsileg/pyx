#!/usr/bin/env bash
# pi-sharpen.sh — sharpen images in the PixInsight project with BlurXTerminator, with the settings
# found to suit each image: it tries them on copies of the image in memory, measures each result, and
# runs BlurXTerminator on the image VIEW with the best.
#
# Usage: pi-sharpen.sh [options] VIEW...
#   VIEW...                the images' identifiers in the project, as in PixInsight's view list
#                          (e.g. MasterLight_ircut). An image can say what it is itself, and so differ
#                          from the others: VIEW:broad, VIEW:dual, or VIEW:dual:15,35 with its bandwidths
#       --narrowband       the images are from a dual-band filter (Ha and OIII); otherwise broadband
#       --bandwidth NM     with --narrowband: the filter's bandwidths, Ha then OIII ("15 35"), or
#                          one for both (default: the two in PI_DUO_BANDWIDTH, see
#                          config.example, else PixInsight's, 3)
#       --object TYPE      what the images are of: nebula, galaxy or cluster (default nebula).
#                          For a cluster, Sharpen Stars is 0.25 at most
#       --engine NAME      what sharpens; for now only bxt, BlurXTerminator
#       --min-star PX      the smallest star size to allow (the stars' FWHM, in pixels): 1.4, 1.5, 1.8 or
#                          2.0 (default 1.5); smaller is tighter. With --stars: ignored
#       --stars N          use this Sharpen Stars, 0 to 0.7 (default: found by trials)
#       --halos N          use this Adjust Star Halos, -0.5 to 0.5 (default: found by trials)
#       --nebula N         use this Sharpen Nonstellar, 0 to 1 (default: found by trials)
#       --report-only      find the settings and print them; the project is only read
#       --timeout S        give PixInsight up to S seconds (default 3600 an image)
#   -n, --dry-run          check the project and the images, and say what would be done
#   -h, --help
#
# Run it on the linear image with its stars in, after pi-mgc.sh and pi-halos.sh and before noise reduction, star removal
# and the stretch. It stops on an image that looks stretched, or that BlurXTerminator has
# sharpened already (correct only doesn't count). It does the same whatever the filter.
#
# Where pi-halos.sh took halos out, the nebula is left unsharpened: BlurXTerminator would dig dark rings into the
# speckles there. Those places come from a second run without Sharpen Nonstellar. Crop the image after
# this, not between the two: then the places are no longer known, and it warns you.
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
# A trial is rejected if it makes a dark ring around a star (looked for in each channel) deeper than 1.5
# times the sky's noise, or raises that noise by over 5%. If even the gentlest settings are rejected, the project is left as it was.
# BlurXTerminator measures the PSF itself, unless some part of the image has too few stars for that:
# then it is given the star size measured over the whole image.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 it failed (the project is
# left as it was), 4 it failed on some images, and the project is saved with the others done.

#gui title "Sharpening"
#gui order 54
#gui pxproject
#gui nocwd
#gui target
#gui option --engine default=bxt "choices=bxt:BlurXTerminator" "label=Tool"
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
pis_process sharpen "$@"
# shellcheck disable=SC2317  # pis_process exits; this is in case it ever returns
exit
}
