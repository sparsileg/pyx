#!/usr/bin/env bash
# pi-batch.sh — run several of pyx's processes, one after another, on images of the PixInsight project: a
# batch, put together and saved on pyx's page (Add to batch) or written by hand. The project is opened
# and saved once for all of it.
#
# Usage: pi-batch.sh [options] BATCH VIEW...
#   BATCH                  a batch saved on the page, by its name, or the path of a batch file
#   VIEW...                the images' identifiers in the project, as in PixInsight's view list
#                          (e.g. MasterLight_ircut). An image can say what it is itself, and so differ
#                          from the others: VIEW:broad, VIEW:dual, or VIEW:dual:15,35 with its bandwidths
#       --narrowband       the images are from a dual-band filter (Ha and OIII); otherwise broadband
#       --bandwidth NM     with --narrowband: the filter's bandwidths, Ha then OIII ("15 35"), or
#                          one for both (default: the two in PI_DUO_BANDWIDTH, see
#                          config.example, else PixInsight's, 3)
#       --object TYPE      what the images are of: nebula, galaxy or cluster (default nebula)
#       --timeout S        give PixInsight up to S seconds (default: the sum of the steps' own)
#   -n, --dry-run          check the batch, the project and the images, and say what would be done
#   -h, --help
#
# Each image goes through the batch's steps in turn, each step with its own settings. A setting left
# automatic is worked out for each image. Steps for dual-band images only, such as Ha removal, are left
# out on broadband ones; so a batch with gradient and color correction in it needs to be told each
# image's type, with VIEW:broad or VIEW:dual or with --narrowband for all.
#
# If a step fails on an image, that step is undone, the image's later steps are left out, and the
# other images go on. What worked is saved, and is in each image's history, where it can be undone.
#
# A batch file is JSON, and names no images:
#   { "pyx_batch": 1, "name": "My usual", "steps": [
#       { "process": "gradient-color", "settings": { "haRemoval": true } },
#       { "process": "sharpen", "settings": { "minStar": 1.8 } } ] }
# The processes, and the settings each takes, are in pjsr/processes.json. Settings left out are at
# their defaults, and "on": false in a step leaves the step out. Saved batches are in
# ~/.config/pyx/batches.
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example). It is
# saved beside the old one, which it then replaces: that needs as much free space again on its drive.
# Close the project in PixInsight first: saving it there later would undo this.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 it failed (the project is
# left as it was), 4 it failed on some images, and the project is saved with the others done.

#gui title "Batch"
#gui order 56
#gui pxproject
#gui nocwd
#gui target
#gui batch
#gui option --timeout "label=Timeout (s)"

{  # read in full before running, so editing this file can't change a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_process batch "$@"
# shellcheck disable=SC2317  # pis_process exits; this is in case it ever returns
exit
}
