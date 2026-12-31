#!/usr/bin/env bash
# pi-halos.sh — take the wide halos of very bright stars out of images in the PixInsight project. It finds the
# stars whose halo stands out clearly, measures each halo, subtracts it, and fills in the star itself.
#
# Usage: pi-halos.sh [options] VIEW...
#   VIEW...                the images' identifiers in the project, as in PixInsight's view list
#                          (e.g. MasterLight_duo). An image can say what it is itself, and so differ
#                          from the others: VIEW:broad, VIEW:dual, or VIEW:dual:15,35 with its bandwidths
#       --narrowband       as for pi-mgc.sh; it changes nothing here
#       --bandwidth NM     as for pi-mgc.sh; it changes nothing here
#       --object TYPE      what the images are of: nebula, galaxy or cluster (default nebula);
#                          it changes nothing here
#       --at PLACES        treat the stars at these places instead of looking for them: "X,Y; X,Y", in pixels
#                          from the image's top left corner, each within 30 pixels of its star
#       --report-only      find and measure the halos and print them; the project is only read
#       --timeout S        give PixInsight up to S seconds (default 1800 an image)
#   -n, --dry-run          check the project and the images, and say what would be done
#   -h, --help
#
# Run it on the linear image with its stars in, after pi-mgc.sh and before pi-sharpen.sh. The star
# goes with its halo, and what was behind it is made up from what is around it: take the star from another image,
# such as the broadband one, when you put the stars back. It stops on an image that looks stretched, or whose
# stars have been taken out.
#
# Where a halo was, streaks and speckles stay. pi-sharpen.sh leaves the nebula alone there, and pi-stars.sh smooths
# them in the starless image, after noise reduction.
#
# It prints the stars it took, as a list for --at: to leave one out or to add one, run it again on the
# image as it was with that list changed. A star close to a corner or an edge may have to be added that way. A halo that can't be told from the nebula around it is left as it is.
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example). It is saved
# beside the old one, which it then replaces: that needs as much free space again on its drive (not with
# --report-only). Close the project in PixInsight first: saving it there later would undo this. If an image fails,
# it is left as it was, and the others go on.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 it failed (the project is
# left as it was), 4 it failed on some images, and the project is saved with the others done.

#gui title "Halo removal"
#gui order 53
#gui pxproject
#gui nocwd
#gui target
#gui option --at fresh "label=Only the stars at (X,Y; X,Y)"
#gui option --report-only fresh "label=Report only; don't change the project"
#gui option --timeout "label=Timeout (s)"

{  # read in full before running, so editing this file can't change a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_process halo-removal "$@"
# shellcheck disable=SC2317  # pis_process exits; this is in case it ever returns
exit
}
