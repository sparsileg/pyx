#!/usr/bin/env bash
# pi-batch.sh — run several of pyx's processes, one after another, on images of the PixInsight project: a
# batch, put together and saved on pyx's page (Add to batch) or written by hand. The project is opened
# and saved once for all of it.
#
# Usage: pi-batch.sh [options] BATCH
#   BATCH                  a batch saved on the page, by its name, or the path of a batch file
#       --timeout S        give PixInsight up to S seconds for the image steps (default: the sum of the
#                          steps' own); stacking has no limit
#   -n, --dry-run          check the batch, the project and the images, and say what would be done
#   -h, --help
#
# Each step is one process on one image, with its own settings, and the steps run as they are listed, in
# that order. Only a setting that a step leaves automatic is worked out from the image. Before anything
# is run, every image the batch names must be in the project, or be one that an earlier step makes
# (star removal makes IMAGE_starless and IMAGE_stars; with "replace", which takes the stars out of IMAGE
# itself, only IMAGE_stars).
#
# The first step can be a stacking run, "stack": pi-wbpp.sh on a session or project folder. It is run
# before the project is opened, and its masters are added to the project for the steps after it, named after
# their filters (duo, ircut). The step says which images those are. Nothing is run when the project already has
# an image of such a name, or when WBPP, once it has loaded the frames, would make other images than
# those. If an image gets no master, the steps on it are left out, and the others go on. Reject bad
# frames before you start the batch (pi-reject-subframes.sh), so that you can look at what it rejects.
#
# If a step fails, it is undone, and the later steps on its image, or on one it would have made, are left
# out; the steps on other images go on. What worked is saved, and is in each image's
# history, where it can be undone.
#
# A batch file is JSON:
#   { "pyx_batch": 2, "name": "My usual", "steps": [
#       { "process": "stack", "folder": "/mnt/work/targets/M37", "images": ["duo", "ircut"],
#         "settings": { "gradient": true } },
#       { "process": "gradient-color", "image": "duo:dual:15,35", "settings": { "haRemoval": true } },
#       { "process": "sharpen", "image": "ircut:broad", "object": "galaxy", "settings": { "minStar": 1.8 } } ] }
# An image is its identifier in the project, as in PixInsight's view list, with what it is: IMAGE:broad,
# IMAGE:dual (from a dual-band filter, Ha and OIII), or IMAGE:dual:15,35 with the filter's bandwidths in nm
# (without them: the two in PI_DUO_BANDWIDTH, see config.example, else PixInsight's, 3). "object" is what
# it is of: nebula, galaxy or cluster (nebula when left out). The processes, and the settings each takes, are in
# pjsr/processes.json. Settings left out are at their defaults, and "on": false in a step leaves the step out. Saved batches are in
# ~/.config/pyx/batches.
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example). It is
# saved beside the old one, which it then replaces: that needs as much free space again on its drive.
# Close the project in PixInsight first: saving it there later would undo this.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 it failed (the project is
# left as it was), 4 it failed on some images or part of the stacking did (or a dry
# run found something wrong with it), and the project is saved with the rest done.

#gui title "Batch"
#gui order 56
#gui pxproject
#gui nocwd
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
