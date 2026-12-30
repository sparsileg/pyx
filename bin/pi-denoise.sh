#!/usr/bin/env bash
# pi-denoise.sh — take the noise out of images in the PixInsight project with NoiseXTerminator, as much
# of it as each image can take: it measures on copies in memory how much of the faintest stars and nebula
# each setting leaves, and runs NoiseXTerminator once on the image VIEW with the best.
#
# Usage: pi-denoise.sh [options] VIEW...
#   VIEW...                the images' identifiers in the project, as in PixInsight's view list
#                          (e.g. MasterLight_ircut). An image can say what it is itself, and so differ
#                          from the others: VIEW:broad, VIEW:dual, or VIEW:dual:15,35 with its bandwidths
#       --narrowband       as for pi-mgc.sh; it changes nothing here
#       --bandwidth NM     as for pi-mgc.sh; it changes nothing here
#       --object TYPE      what the images are of: nebula, galaxy or cluster (default nebula);
#                          it changes nothing here
#       --engine NAME      what takes out the noise; for now only nxt, NoiseXTerminator
#       --strength HOW     how much faint light may go for less noise: gentle, normal or strong
#                          (default normal; see below). With --intensity and --color: ignored
#       --intensity N      use this Denoise Intensity, 0 to 1 (default: found by trials)
#       --color N          use this Denoise Color, 0 to 1 (default: found by trials); a gray image has none
#       --report-only      find the settings and print them; the project is only read
#       --timeout S        give PixInsight up to S seconds (default 3600 an image)
#   -n, --dry-run          check the project and the images, and say what would be done
#   -h, --help
#
# Run it on the linear image with its stars in, after pi-sharpen.sh and before star removal and the
# stretch. It stops on an image that looks stretched, or that NoiseXTerminator has been run on already.
#
# Noise reduction can't tell the faintest stars and nebula from noise, so it dims them too. To see how
# much, pyx adds made-up ones of known brightness to a copy of the image, in empty places, runs the same
# settings on the copy and on the image, and compares: stars 10 times as high as the noise, and patches
# of nebula as faint as the noise, or twice that in red only, as faint Ha is. It then takes the most
# intensity, and the most color, in steps of 0.1, that leave at least this much of their light:
#             stars and gray nebula    red nebula
#   gentle            85%                  75%
#   normal            75%                  65%
#   strong            65%                  55%
# Intensity takes out noise in brightness, and dims faint stars and nebula of any color. Color takes out
# noise in color, and takes the red out of faint Ha nebula. The trials of an image over 3072 pixels wide or
# high are on its middle.
#
# The project is the one chosen at the top of pyx's page (PI_PROJECT; see config.example). It is saved
# beside the old one, which it then replaces: that needs as much free space again on its drive (not with
# --report-only).
# Close the project in PixInsight first: saving it there later would undo this. If an image fails, it is
# left as it was, and the others go on.
#
# Exit codes: 0 ok, 1 usage/environment error, 2 the project has no such image, 3 it failed (the project is
# left as it was), 4 it failed on some images, and the project is saved with the others done.

#gui title "Noise reduction"
#gui order 54
#gui pxproject
#gui nocwd
#gui target
#gui option --engine default=nxt "choices=nxt:NoiseXTerminator" "label=Tool"
#gui option --strength default=normal "choices=gentle:Gentle (keeps the most faint detail),normal:Normal,strong:Strong (least noise)" "label=Strength"
#gui option --intensity fresh "label=Denoise Intensity (empty: automatic)"
#gui option --color fresh "label=Denoise Color (empty: automatic)"
#gui option --report-only fresh "label=Report only, change nothing"
#gui option --timeout "label=Timeout (s)"

{  # read in full before running, so editing this file can't change a run
set -euo pipefail
# shellcheck source=../lib/pi-common.sh
source "$(dirname "$(realpath "$0")")/../lib/pi-common.sh"
pis_process denoise "$@"
# shellcheck disable=SC2317  # pis_process exits; this is in case it ever returns
exit
}
