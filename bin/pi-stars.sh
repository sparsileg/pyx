#!/usr/bin/env bash
# pi-stars.sh — take the stars out of images in the PixInsight project with StarXTerminator. Each image VIEW
# stays as it is; the project gets VIEW_starless, without its stars, and VIEW_stars, with the stars alone.
# With --replace, VIEW itself becomes the starless image, and keeps its name and history.
#
# Usage: pi-stars.sh [options] VIEW...
#   VIEW...                the images' identifiers in the project, as in PixInsight's view list
#                          (e.g. MasterLight_ircut). An image can say what it is itself, and so differ
#                          from the others: VIEW:broad, VIEW:dual, or VIEW:dual:15,35 with its bandwidths
#       --narrowband       as for pi-mgc.sh; it changes nothing here
#       --bandwidth NM     as for pi-mgc.sh; it changes nothing here
#       --object TYPE      what the images are of: nebula, galaxy or cluster (default nebula);
#                          it changes nothing here
#       --engine NAME      what takes out the stars; for now only sxt, StarXTerminator
#       --replace          take the stars out of VIEW itself instead of making VIEW_starless. Its history
#                          goes on in the one image, and the image with its stars can be had back there
#       --no-stars-image   don't make VIEW_stars
#       --unscreen         turn on if this image is already stretched. For a linear image, leave it off
#       --no-smooth-halos  leave the speckles and faint circles that pi-halos.sh left where it took halos out.
#                          Otherwise they are smoothed and evened out in the starless image; it does nothing on
#                          images without that
#       --timeout S        give PixInsight up to S seconds (default 1800 an image)
#   -n, --dry-run          check the project and the images, and say what would be done
#   -h, --help
#
# Run it after pi-sharpen.sh and pi-denoise.sh. StarXTerminator makes the stars image itself: the image less
# the starless one, or with --unscreen, the stars unscreened, as its own "Unscreen stars" does. pyx warns when
# that doesn't seem to fit the image. The new images have the image's header data and astrometric solution,
# but not its history, which stays with VIEW. With --replace, read VIEW for VIEW_starless in this.
# If the project has images of those names already, the new ones get a number.
#
# A very bright star can leave a glow in the starless image. pyx looks at the 60 brightest, and says which
# did: those are for you to touch up.
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example). It is saved
# beside the old one, which it then replaces: that needs as much free space again on its drive.
# Close the project in PixInsight first: saving it there later would undo this. If an image fails, it is
# left as it was, and the others go on.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 it failed (the project is
# left as it was), 4 it failed on some images, and the project is saved with the others done.

#gui title "Star removal"
#gui order 56
#gui pxproject
#gui nocwd
#gui target
#gui option --engine default=sxt "choices=sxt:StarXTerminator" "label=Tool"
#gui option --replace "label=Replace the image with its starless version"
#gui option --no-stars-image invert "label=Make an image of the stars alone too"
#gui option --unscreen needs=--no-stars-image "label=Unscreen stars"
#gui option --no-smooth-halos invert "label=Smooth the speckles where halos were removed"
#gui option --timeout "label=Timeout (s)"

{  # read in full before running, so editing this file can't change a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_process star-removal "$@"
# shellcheck disable=SC2317  # pis_process exits; this is in case it ever returns
exit
}
