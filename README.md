# Pyx

Scripts and external tools to use [PixInsight](https://pixinsight.com/) more effectively.

They drive PixInsight from the command line: a bash wrapper generates a PixInsight JavaScript
(PJSR) job, runs it, and reads the result back. A job goes to your **open PixInsight** if one is
running, so you can watch it work in the Process Console, or to a **hidden (headless) instance**
if not.

## Tools

| Tool | What it does |
|---|---|
| [`bin/pi-new-session.sh`](bin/pi-new-session.sh) | Makes an imaging session's folder (`lights/`, `flats/`, `masters/`, `analysis/`) under its project and copies in the matching master dark from the library. |
| [`bin/pi-live-copy.sh`](bin/pi-live-copy.sh) | During capture, copies each finished light frame from the ASIAIR into the session's `lights/` and the folder a live stack watches. |
| [`bin/pi-mount-asiair.sh`](bin/pi-mount-asiair.sh) | Mounts the ASIAIR's image share as a local folder through KDE's kio-fuse (no sudo) and prints the folder. |
| [`bin/pi-make-master.sh`](bin/pi-make-master.sh) | Builds a library master (bias, dark, dark flat) or an imaging session's master flat, and files it under a consistent name. |
| [`bin/pi-compare-rejection.sh`](bin/pi-compare-rejection.sh) | Compares ImageIntegration's pixel-rejection algorithms on your own calibration subs and reports which gives the best master. |
| [`bin/pi-reject-subframes.sh`](bin/pi-reject-subframes.sh) | Calibrates each session's lights into a work folder, measures them with SubframeSelector and lists the clearly bad frames in the session's `analysis/rejected_FILTER.txt`. |
| [`bin/pi-wbpp.sh`](bin/pi-wbpp.sh) | Runs WBPP headless on a session or project, leaving out the rejected frames; WBPP does the weighting. Can correct gradients with the MARS sky survey (`--gradient`), and put the masters in the chosen PixInsight project (`--to-project`). Estimates how long the run will take, and learns from each run. |
| [`bin/pi-mgc.sh`](bin/pi-mgc.sh) | Corrects an image's gradients and colours: runs ImageSolver, BlurXTerminator (correct only), Ha removal (dual-band, if asked for), SpectrophotometricFluxCalibration, MultiscaleGradientCorrection, then SpectrophotometricColorCalibration, each optional, on an image in the chosen PixInsight project, named by its identifier, and saves the project with the steps in the image's history. |
| [`bin/pi-sharpen.sh`](bin/pi-sharpen.sh) | Sharpens an image in the chosen PixInsight project with BlurXTerminator: tries settings on copies of the image in memory, measures each result, and runs it once with the ones that suit that image. |
| [`bin/pi-denoise.sh`](bin/pi-denoise.sh) | Takes the noise out of an image in the chosen PixInsight project with NoiseXTerminator, as much of it as the image can take: measures how much faint light each setting costs, on made-up stars and nebula added to a copy in memory. |
| [`bin/pi-stars.sh`](bin/pi-stars.sh) | Takes the stars out of an image in the chosen PixInsight project with StarXTerminator, into two new images: one without its stars and one of the stars alone. |
| [`bin/pi-batch.sh`](bin/pi-batch.sh) | Runs several of these processes, one after another, on images of the project: a batch put together and saved on pyx's page. |
| [`bin/pi-process-history.sh`](bin/pi-process-history.sh) | Writes a project's processing history as readable text, `processing-history.md`, from the process icon files (`.xpsm`) saved in it: each image's steps in order, with their masks and the settings changed from PixInsight's defaults. |
| [`bin/pi-archive.sh`](bin/pi-archive.sh) | Checks that a finished project is ready to archive (results folders looked through, final images and processing history saved), then compresses it (each session folder and `.xisf` file in its own tested 7z, the rest as it is), copies it to the backup drive and/or uploads it to B2, and deletes its work copy. |
| [`bin/pi-restore-archive.sh`](bin/pi-restore-archive.sh) | Restores a project, or some of its sessions and files, from the backup drive, B2 or a work copy, checking every file against the manifest before and after. |
| [`bin/pi-run.sh`](bin/pi-run.sh) | Runs any PJSR script in the open or a headless PixInsight, optionally waiting for a result file. |
| [`bin/pyx`](bin/pyx) | Opens a page in the browser with a form for each script, built from its help, and runs them as jobs in the background, with their progress and output. |

### pyx

```
pyx            # start the server in the background (if it isn't running) and open a tab
pyx --quit     # stop it; asks first if jobs are running
```

The page lists the scripts in `bin/`. Each script's form (its arguments, options, defaults and
exit codes) is read from the script's own help, so a new or changed script shows up without any
change to the page. A few `#gui` lines after a script's help add what the help can't say: a
Task dropdown of common settings, folder pickers, choices, options of which exactly one is
needed, and questions to ask before running (see [docs/gui-design.md](docs/gui-design.md)).
The command line under the form is what runs; you can edit it and the form follows.

The server listens on 127.0.0.1 only and runs the scripts in `bin/`, nothing else, without a
shell. Closing the tab doesn't stop it or its jobs: run `pyx` again to get a tab back. Only
one job at a time runs on a project. Each job's output is kept in
`~/.cache/pyx/jobs/`.

### pi-new-session.sh and pi-live-copy.sh

Before a night's imaging, make the session's folder. A project is always named OBJECT-NAME
(`IC410-Tadpoles`), and its sessions OBJECT-FILTER-sess-DATE, with the object taken from the
project's name; there's no way around it, so every script can rely on it. The date is the date
of the night's astronomical dusk, even for frames taken after midnight (the default: today, or
before noon, yesterday):

```
pi-new-session.sh -e 300 -T -20 IC410-Tadpoles ircut     # PI_TARGETS_DIR/IC410-Tadpoles/IC410-ircut-sess-YYYYMMDD
pi-new-session.sh -d 20261208 -e 20 -T -20 IC410-Tadpoles ircut   # add a 20s dark to that session
```

It copies the master dark for that exposure and set point (newest year) into `masters/`. No
dark flat or bias is copied: `pi-make-master.sh` takes the matching dark flat from the library
when it makes the session's master flat.

While the ASIAIR captures, from the session folder (it mounts the ASIAIR's share itself with
`pi-mount-asiair.sh`, `smb://asiair@asiair.local/Udisk Images` unless `PI_ASIAIR_URL` says
otherwise; or set `PI_ASIAIR_DIR`):

```
pi-live-copy.sh --autorun          # or --plan: one is required; Ctrl-C or --until 05:30 stops
pi-live-copy.sh --plan --once      # after the night: copy whatever is still missing
```

Each frame is copied once it's whole (its size has stopped changing), to `lights/` and, if
`PI_LIVE_STACK_DIR` is set, to the folder EZ Live Stack watches. Nothing on the ASIAIR is changed.
The frames copied are listed in `analysis/live-copied.txt`, so a frame deleted from `lights/` is
never copied back. The ASIAIR's target must be named exactly as the session's object (`IC410`,
not the ASIAIR's default `IC 410`); a misnamed target is refused with a reminder to rename it.
It warns when no frame has come for 15 minutes (`--idle`). Renaming and
moving the ASIAIR's folder to its archive folder after the session (`--finish`) is not done yet.

### pi-wbpp.sh --gradient

```
pi-wbpp.sh --gradient -n     # the groups, and how each one's gradients would be corrected
pi-wbpp.sh --gradient        # in pyx: the Gradient correction checkbox
```

WBPP (3.4.0 and later) can take the gradients out of a group's local normalization reference by
comparing it with the MARS sky survey (MultiscaleGradientCorrection); normalizing the frames to
that reference takes the gradients out of them too. It's off unless asked for. Each group gets
the channels that suit its filter: Ha and OIII for the dual-band ones (`duo`), with the
bandwidths in `PI_DUO_BANDWIDTH`, and red, green and blue for the others. WBPP's own window has
one dual-band setting for the whole run; here a project with both kinds of filter takes one run.

It needs a MARS database that covers the target and a Gaia database with spectra, both chosen
in the usual PixInsight, and at least 3 frames in the group. The run stops at the start when a
database is missing. If a group's correction fails later on, WBPP finishes without it, and the
script says which group and why and exits with code 2.

### pi-wbpp.sh --drizzle

`--drizzle 2` (the default), `1` or `none` sets the drizzle scale for every light group; with
`none`, WBPP makes only the normal masters. The drop shrink is always 1.0 with a Square kernel.
The time estimate learns each choice separately.

### pi-wbpp.sh --to-project

```
pi-wbpp.sh --to-project              # in pyx: Add masters to the project
pi-wbpp.sh --to-project --correct    # and ImageSolver, BXT (correct only) and SPFC on them (not in pyx)
```

When WBPP is done, each filter's autocropped master from that run goes in the PixInsight project
chosen in pyx (`PI_PROJECT`; see [`config.example`](config.example)): the drizzled one, or the one
that isn't when there is no drizzled one. The master is opened, cloned and closed, and the clone is
named after its filter: `duo`, `ircut`. If the project has an image of that name already, it stays
as it is and the new one is `duo1`. The project then has its own copy, with the master's history,
header data and astrometric solution, and doesn't need the results folder.

`--correct` runs what `pi-mgc.sh` runs, up to SPFC, on each image added, with narrowband SPFC for the
dual-band filters (`PI_DUO_BANDWIDTH`) and broadband for the others. If a step fails on an image,
that image is added without any of the corrections, the job says so, and `pi-mgc.sh` can be run
on it later.

Close the project in PixInsight first. It's saved as a new copy, which replaces the old one only
when that worked; whatever happens, WBPP's results are kept. It doesn't go with `--gui`.

### pi-mgc.sh

The project scripts work inside a PixInsight project. Choose the project once, with the
**Project** button at the top of pyx's page (or `PI_PROJECT`, see `config.example`); after
that the commands name only an image, by its identifier in PixInsight's view list:

```
pi-mgc.sh MasterLight_ircut                  # ImageSolver, BXT (correct only), SPFC, MGC, then SPCC, broadband
pi-mgc.sh --narrowband MasterLight_duo       # SPFC, MGC and SPCC for a dual-band filter (Ha and OIII)
pi-mgc.sh ircut:broad duo:dual:15,35         # two images, each with what it is (and its filter's bandwidths)
pi-mgc.sh --no-solve --no-spfc --no-mgc --no-spcc MasterLight_ircut   # BXT only
pi-mgc.sh --no-solve --no-bxt --no-spfc --no-spcc MasterLight_ircut   # MGC only, on an image SPFC has calibrated
```

A hidden PixInsight loads the project, runs the steps and saves it as a new copy beside it; only
if every step worked does the copy take the project's place, so a failure leaves the project as
it was. Close the project in PixInsight first (saving it there afterwards would undo this). ImageSolver
solves the image afresh, starting from the solution or header it has; SPFC needs that (or, with
`--no-solve`, the one WBPP gave the master). Both use the Gaia databases set up in the
usual PixInsight. Broadband SPFC uses PixInsight's default filters, the Sony colour sensor
curves with a UV/IR-cut filter. Narrowband SPFC takes the filter's bandwidths from
`PI_DUO_BANDWIDTH`, Ha then OIII (`"15 35"`); `--bandwidth` gives others, two in the same order or
one for both.

```
pi-mgc.sh --ha-removal duo     # narrowband SPFC, and Ha removal, between BXT and SPFC
```

`--ha-removal` takes out the Ha that reaches green and blue through a dual-band filter, and the Hβ
that looks the same: `G - (R - med(R))*weight`, and the same for blue. It measures the weights on
the image itself, which must be linear, in many small areas of nebula, and prints them with how far
the areas agree. It then picks how much of each to apply, for green and blue apart: from 100% down
to 60% in steps of 5, the most that leaves no dark hole in bright nebula. It prints its choice and
the dark spots in faint nebula that it ignored. If 60% still leaves a hole
it applies that and warns. A star so red that this would leave it darker than the sky keeps its own
light: around it, `R` counts only up to the level of the nebula there. PixelMath applies the result, so the image's history has the formula. Where OIII
follows the Ha everywhere, the two can't be told apart and the weights come out high;
`--ha-strength 90` applies 90% of both instead of choosing. Without a clear answer it stops and the project stays as it
was. Run it before SPFC, not after: it changes the stars' colours, which SPFC measures.

MGC compares the image with the MARS sky survey, using the MARS files chosen in the usual
PixInsight, and finds its scale factors itself. It needs SPFC's flux calibration: with `--no-spfc`
the image must have one already, else nothing is changed. It prints each channel's scale factor and
its correlation with MARS, and MGC's own warnings.
`--scale` is the gradient scale in pixels (default 1024): less follows finer gradients, but can take
out real nebulosity.

SPCC, the last step, calibrates the colours on the stars. Its background reference is a 50 x 50 pixel
patch of dark sky with few stars, which the script finds; it prints where, the patch's levels before
and after, and the colour factors. The white reference is Average Spiral Galaxy, or Photon Flux with
`--narrowband`, and the filters are SPFC's. The image then gets a linked stretch on screen; its data
stay linear. `--no-spcc` leaves both out. An image that isn't in colour is left as it is.

### pi-sharpen.sh

Sharpens an image with BlurXTerminator, with settings found for that image. Run it on the linear image
with its stars in, after `pi-mgc.sh` and before noise reduction, star removal and the stretch:

```
pi-sharpen.sh ircut                    # find the settings, sharpen with them, save the project
pi-sharpen.sh --report-only ircut      # only find and print them; nothing is saved
pi-sharpen.sh --min-star 1.8 ircut     # leave the stars a little larger
pi-sharpen.sh --stars 0.5 ircut        # this Sharpen Stars; the other two are found
pi-sharpen.sh --object cluster M37     # a star cluster: Sharpen Stars 0.25 at most
```

It runs BlurXTerminator on copies of the image in memory, one setting changed at a time, and measures
each result. Adjust Star Halos goes down from 0 while each step of 0.1 takes out at least 1% of the
light around the bright stars. Sharpen Stars is the most that leaves the stars no smaller than
`--min-star` (their FWHM: 1.4, 1.5, 1.8 or 2.0 pixels; default 1.5). Sharpen Nonstellar goes up from
0.3 while each step adds at least a tenth to the nebula detail. A trial that makes a dark ring around
a star, in any channel, deeper than 1.5 times the sky's noise, or raises that noise by over 5%, is rejected. If nothing passes, the project
stays as it was.

It prints every trial with its figures and why it was passed over. The image's history gets one
BlurXTerminator step, with the chosen settings. `--stars`, `--halos` and `--nebula` give a setting
yourself. It takes about ten trials: some three minutes for a 2900 x 2850 colour image on an RTX 3050.

It stops on an image that looks stretched or that BlurXTerminator has sharpened already (correct
only doesn't count). The limits were set on two images of one nebula, so look at the result on other kinds of
target, star clusters above all.

The trials copy only the image. Saving is another matter: PixInsight can save only a whole project, so,
as with `pi-mgc.sh`, the project is saved as a new copy that then replaces the old one, and its drive needs
the room. `--report-only` saves nothing and needs none.

### pi-denoise.sh

Run it after sharpening, on the linear image with its stars in:

```
pi-denoise.sh ircut                        # find the settings, run NoiseXTerminator with them, save the project
pi-denoise.sh --strength gentle ircut      # keep more of the faint light; or strong, for less noise
pi-denoise.sh --report-only ircut          # only find and print them; nothing is saved
```

Noise reduction can't tell the faintest stars and nebula from noise, so it dims them too. The script adds
made-up ones of known brightness to a copy of the image in memory, in empty places, and compares what
NoiseXTerminator leaves of them. It takes the most Denoise Intensity, and the most Denoise Color, that
leave at least 75% of the light of faint stars and gray nebula and 65% of faint red nebula's (85% and 75% with
`gentle`, 65% and 55% with `strong`). It prints every trial with its figures. `--intensity` and `--color` give
a setting yourself.

### pi-stars.sh

```
pi-stars.sh ircut duo        # adds ircut_starless, ircut_stars, duo_starless and duo_stars
pi-stars.sh --replace duo    # takes the stars out of duo itself, and adds duo_stars
```

The image itself stays as it is, unless you give `--replace` (**Replace the image with its starless version** on
pyx's page): then it becomes the starless image, under its own name, and its history goes on in that one image. In
a batch, the later steps then work on the image itself, as there is no `_starless` one. On a linear image the two new ones add up to it again; on a stretched one
the stars are unscreened instead. The script looks at the 60 brightest stars and says which left a glow in
the starless image, for you to touch up.

### pi-batch.sh

A batch is a list of steps, each one of these processes on one image, with its settings. The steps run exactly as
listed, from top to bottom, and the project is opened and saved once for all of them. Put one together on pyx's
page: under **Target**, at the top, tick an image and say what it is; then set up a process and press **Add to
batch**. Then tick the other image, or set up the next process, and so on. (With two images ticked, a step is
added for each.) What is ticked later doesn't change the steps already there. The batch's
own form reorders, edits, switches off and removes steps, and saves the batch by name:

```
pi-batch.sh "My usual"
```

**Run WBPP** can be the first step: set it up, and press **Add to batch** there. The images it will make are worked
out from the frames' filters (`duo`, `ircut`) and are listed under **Target** at once, so the steps for them can be
added before they exist. In the batch, pyx runs WBPP, and then opens the project once, to add the masters and
do the other steps. The batch doesn't start when the project already has an image of one of those names (outside a
batch the new one would be `duo1`), so that no step works on an old image by mistake. If a filter gets no
master, the steps on that image are left out. **Reject Subframes** is not a step: run it first, and look at its list.

A step can also work on an image that an earlier one makes, such as `duo_starless`: it is listed under **Target**
as soon as the step that makes it is in the batch. Nothing is run unless every image the batch names is there. A
setting left automatic is worked out from the image; one that is given is used as it is. If a step fails, the
later steps on that image are left out, and the others go on. `pi-batch.sh --help` has the file format.

The processes that work on images are JavaScript modules in `pjsr/process/`. They and the stacking step are
listed with their settings in `pjsr/processes.json`; a script such as `pi-sharpen.sh` runs a batch of one. The tools they can use (now
BlurXTerminator, NoiseXTerminator and StarXTerminator) are in `pjsr/engines.js`, and `--engine` chooses one.

### pi-process-history.sh

When an image is finished, save each image's history in PixInsight as a process container (drag
it from the History Explorer to the workspace) and save the process icons into the project
folder. Then:

```
pi-process-history.sh /mnt/work/targets/M37-Salt-and-Pepper-Cluster      # writes processing-history.md
pi-process-history.sh -n /mnt/work/targets/M37-Salt-and-Pepper-Cluster   # prints it instead
```

Every `.xpsm` at the project's top level is read, and `processing-history.md` is written there
again from scratch. Each process container becomes a section, in the order the images were
processed; each step lists its mask and only the settings that differ from the process's
defaults (curves as their points, PixelMath as its expressions, scripts by name). Filter and QE
curve names are always listed. The defaults come from PixInsight itself: the first time a
process is seen, or once a file is saved by a newer PixInsight, a hidden PixInsight reads them (a
few seconds), and they are kept in `PI_PROCESS_DEFAULTS`. `--no-defaults` lists every setting
without asking PixInsight.

### pi-archive.sh

When a project is finished, `pi-archive.sh` checks it, compresses it into a work copy in
`PI_ARCHIVE_DIR`, and with `--bu` copies that to the backup drive (`PI_BACKUP_DIR`, or
`--backup-dir DIR` for one run) and/or with `--b2` uploads it to Backblaze B2 (`PI_B2_REMOTE`, an
rclone remote and bucket); set them in the config file. In pyx the form's *Backup folder*
starts as `PI_BACKUP_DIR`; the work folder is only in the config file.

```
pi-archive.sh -n --bu /mnt/work/targets/IC410-Tadpoles    # checks only, and what would be done
pi-archive.sh --bu /mnt/work/targets/IC410-Tadpoles       # compress, copy to the backup drive
pi-archive.sh --b2 /mnt/work/targets/IC410-Tadpoles       # later: upload the backup drive's copy
```

The work copy is deleted once every copy asked for is made and checked (`--keep` keeps it); after
a failure it is kept, so that running again only finishes the job. Later runs work from the
backup drive's copy: `--b2` uploads it as it is (each file read back and checked against the
manifest first), and a project changed since has only its changed sessions or files compressed
again, which `--bu` then copies over the backup drive's copy (give `--bu` with `--b2` then, so
the backup drive's copy is brought up to date before it is uploaded). A project archived with
`--b2` alone is compressed again in full for a later `--bu`, so `--bu` first is the cheaper
order.

It stops, with nothing written, if there is a `flats` folder anywhere in the project (make the raw
flats into a master flat in the session's `masters/`, then delete them; no option skips this), if
a `results/` folder in the project or in a session has anything in it (look through it first;
`--ignore-results` goes on anyway), or if the top level lacks at least 2 `.xisf` files (the
stack's masters and the final image), 1 `.xpsm` (the processing history), 2 JPEGs (the final
image and an annotated copy) and `processing-history.md` (the processing history as text, written
by `pi-process-history.sh`); `--allow-incomplete` goes on without them.

The archive keeps the project's folder: each session (and any other folder) becomes `SESSION.7z` and
each top-level `.xisf` becomes `NAME.xisf.7z`, and the other files are copied as they are, so a
single session or the final image can be taken from the backup on its own. Each 7z is tested
before it is kept. 7z compresses raw FITS frames to about a third of their size, stacked and
processed `.xisf` files (32-bit floating point) by only about a quarter. The project folder is
only read; delete it once the copies are safe.

The copy also holds `archive.json`, a manifest for later automation or restores: each item with
its size and SHA-256, every file in each 7z with its size and CRC32, a fingerprint of each item's
source files (names, sizes and times), the *archive digest* (one SHA-256 for the whole copy, the
same as `ls -A | grep -vx archive.json | LC_ALL=C sort | xargs -d '\n' sha256sum | sha256sum`
in it), each verification, and each copy to the backup drive or B2. A copy of it goes to the
catalog, `PI_ARCHIVE_CATALOG/PROJECT.json` (default `~/.config/pyx/archive-catalog`),
so you can search all your archived projects with `jq` without the backup drive.

From the fingerprints a later run knows what is already done: a project compressed and
unchanged since is not compressed again; a session changed since is compressed again, alone;
an item gone from the project is left out of the new manifest (its old file stays on the backup
drive and B2, which are never deleted from); and a run that was stopped picks up where it left
off.

After compressing, the copy is verified against the project: each file is read back from the
disk (not from memory) and must match its SHA-256, each 7z must pass `7z t` and hold exactly the
project's files with the same sizes and CRC32s, each copied file must be byte for byte the
project's, and the project must hold nothing the copy lacks. `pi-archive.sh --verify PROJECT`
does it again at any time, on the work copy or, once that is gone, on the backup drive's.

`--bu` and `--b2` take only a verified copy. `--bu` copies it with rsync and reads every file back
from the drive to check its SHA-256 (a file that does not check out is copied again, once);
`--b2` uploads it with rclone and checks every file's hash with B2's. The manifest goes last and
records the copy, so a copy holding `archive.json` is complete. Before an earlier copy is
updated, its `archive.json` is renamed `archive.json.updating`, so a copy left half updated by a
stopped run never looks complete; the next run finishes it. A copy of the same archive digest is
not made twice. Neither writes into a folder of the project's name that it did not make, and
neither deletes anything on the backup drive or in B2 but `archive.json.updating`. One run at a
time per project: a second run, or a restore of the project, stops while the first is going.

### pi-restore-archive.sh

`pi-restore-archive.sh` restores a project from the backup drive (`PI_BACKUP_DIR`, the default),
B2 (`--from b2`), a work copy kept by `pi-archive.sh --keep` or a failed run (`--from archive`)
or any archive copy's folder (`--from PATH`), into `DEST/PROJECT`. `--only` restores a single session or file.

```
pi-restore-archive.sh -n IC410-Tadpoles /mnt/work/targets                 # what would be restored
pi-restore-archive.sh IC410-Tadpoles /mnt/work/targets                    # all of it
pi-restore-archive.sh --from b2 --only IC410-duo-sess-20261201 IC410-Tadpoles /mnt/work/targets
pi-restore-archive.sh --check IC410-Tadpoles /tmp                         # check the backup only
```

Before restoring anything it checks that the manifest is whole and that every file to restore
has its SHA-256, read from the disk; a damaged copy, or one left half updated, is refused, and
you restore from another. Each item is then extracted into a work folder, checked (every file
with the size and CRC32 the manifest lists, nothing missing and nothing extra), and only then
moved into place; an item that does not check out is left out. Nothing in `DEST/PROJECT` is ever
overwritten, and the copy is only read. Restoring into a scratch folder now and then is a good
way to know the backups work.

### pi-make-master.sh

```
cd /path/to/dark-flat-subs
pi-make-master.sh -t darkflat -y 2027          # or -t bias / -t dark; add -n for a dry run
```

- **Naming:** `MasterDarkFlat_2027_533MC_gain100_0.5s_-10C.xisf`, i.e.
  `<Type>_<year>_<sensor>_gain<N>_<exposure>s_<temp>C.xisf`. Bias masters leave out the exposure.
  The year comes from the command line; the rest comes from the FITS/XISF headers (`INSTRUME`,
  `GAIN`, `EXPTIME`, `SET-TEMP`).
- **Checks first:** stops without writing anything if any file isn't the expected frame type, a
  keyword is missing, or the subs differ in camera, gain, offset, exposure, set point, binning,
  size or Bayer pattern. It never overwrites an existing master.
- **Integration:** Average, no normalization, equal weights, no rejection normalization, low and
  high clipping. Rejection is percentile clipping for 6 subs or fewer and Winsorized sigma
  clipping (4/3) from 7 up, following WBPP and [this analysis](docs/rejection-algorithm-analysis.md).
- **Header:** the master gets `IMAGETYP` `Master Bias` or `Master Dark`, so WBPP recognizes it, plus
  `NCOMBINE` and the subs' acquisition keywords.

#### Session master flats

```
cd /path/to/Target/Target-filter-sess-20261208     # or its flats/ folder
pi-make-master.sh                                     # add -n for a dry run
```

- **Folders:** the session folder's name ends in `-sess-YYYYMMDD`; `flats/` and `masters/` sit
  directly in it, or under `data/`. Parent folders don't matter.
- **Calibration:** each flat has the matching master dark flat from the library subtracted. If none
  matches, the master bias in the session's `masters/` is used instead, with a warning.
- **Integration:** multiplicative normalization with equalize-fluxes rejection normalization.
- **Output:** `masters/MasterFlat_FILTER_<filter>_<date>.xisf`, with the filter from the `FILTER`
  header and the date from the session folder.
- **Elsewhere:** if the session, its `masters/` or the library folder can't be found, the master
  goes in the folder you ran the script from.

In a terminal, a progress bar shows the step and percentage. It is left out when the output is
piped, redirected or captured by another script, and `PI_PROGRESS=0` turns it off.

#### Sanity check

Each finished master is checked, and the run's last line is `Check: OK` or `Check: LOOK AT THIS`
after the reasons: level, noise, evenness, banding and hot pixels for bias, darks and dark flats,
plus the change from an earlier library master with the same settings; brightness, saturation and
corner falloff for flats; and for every master, more than 2% of pixels rejected (a sub that differs
from the rest) and the saved file read back and compared. It only warns, and `--no-check` turns it off. The limits are first estimates, and it can't
tell whether a flat will correct your lights.

Run `pi-make-master.sh --help` for all options.

## Documentation

- [Choosing a pixel-rejection algorithm for calibration masters](docs/rejection-algorithm-analysis.md):
  a split-half comparison of no rejection, Winsorized sigma clipping, linear fit clipping and
  Generalized ESD on 60 real dark-flat subs.
- [Frame selection and weighting: SubframeSelector or WBPP?](docs/frame-selection-analysis.md):
  why WBPP ignores SSWEIGHT, a four-way integration test, and why `pi-reject-subframes.sh` only
  rejects gross failures and leaves weighting to WBPP.

## Requirements

- PixInsight 1.9.x (tested with 1.9.6 on Linux)
- bash 4+, python3 (standard library only); 7-Zip (`7z`) and `flock` (util-linux) for
  `pi-archive.sh` and `pi-restore-archive.sh`
- Tested with a ZWO ASI533MC Pro and ASIAIR Plus FITS files. Other cameras and capture programs
  should work if their headers carry `IMAGETYP`, `INSTRUME`, `GAIN`, `EXPTIME` or `EXPOSURE`, and
  `SET-TEMP` or `CCD-TEMP`.

## Setup

1. Clone the repository and run `./install.sh`, which links the scripts into `~/.local/bin` (or the
   folder you give it) so they run from anywhere.
2. Copy [`config.example`](config.example) to `~/.config/pyx/config` and set
   `PI_LIBRARY_ROOT` to the folder holding your master libraries. By default masters go to its
   `BiasLibrary/`, `DarkLibrary/` and `DarkFlatsLibrary/` subfolders, under a folder per year.
   Every setting can also be given as an environment variable.
3. If PixInsight isn't at `/opt/PixInsight`, set `PI_EXE` to its `PixInsight.sh` launcher.

`pi-reject-subframes.sh` and `pi-wbpp.sh` share the cosmetic correction settings in
[`pjsr/cosmetic-correction.xpsm`](pjsr/cosmetic-correction.xpsm). WBPP takes cosmetic correction
only as a process icon, so the settings are kept as one icon that both scripts use, which keeps the
two passes in step ([why](docs/frame-selection-analysis.md#cosmetic-correction-settings-live-in-the-repository)).
Set `PI_WBPP_ICONS` only to use your own icon file.

`pi-wbpp.sh` estimates each run from a timing model: seconds per frame for each WBPP step,
scaled by the frames' pixel count, plus a time per master, per gradient correction and per run
(the drizzle and per-master times are kept separately for each drizzle scale). It starts from the values
in [`timings.example.json`](timings.example.json) and keeps what it learns in `PI_TIMINGS`
(default `~/.config/pyx/timings.json`). After each headless run that succeeds it
reads WBPP's log and blends the step times in (a moving average, so recent runs count most).
It skips steps WBPP took from its execution cache and runs far off the estimate, and learns
faster after a PixInsight or WBPP update. To teach it from logs of earlier runs:
`pi-wbpp.sh --learn results/logs/*.log`.

To have jobs run in a PixInsight you can watch, start it in a numbered slot: `PixInsight.sh -n=1`.

## Tests

```
tests/run-tests.sh
```

These are end-to-end tests that run PixInsight headless and take a few minutes. They cover
`pi-make-master.sh` on small synthetic FITS subs, and `pi-reject-subframes.sh` and `pi-wbpp.sh` on
synthetic sessions made by `tests/make-synthetic-session.py`. In those sessions one frame has
clouds, one has trailed stars and one has a bright sky, and the tests check that each is rejected
for the right reason and left out of WBPP. `pi-archive.sh` and `pi-restore-archive.sh` are
tested on a small synthetic project, with a local folder standing in for B2. `pi-new-session.sh`
and `pi-live-copy.sh` are tested on a fake dark library and ASIAIR share. `tests/gui-tests.py`
checks that every script's help and `#gui` lines can be read, and runs `pyx`'s server in a
scratch folder. The timing model is tested on `tests/wbpp-sample.log`, a trimmed log of a real
WBPP run.

The bash scripts are kept clean under [ShellCheck](https://www.shellcheck.net/):

```
shellcheck install.sh bin/*.sh lib/*.sh tests/*.sh
```

Each script in `bin/` is one `{ ... }` block that ends with `exit`, so bash reads the whole
script before running any of it. Bash otherwise reads a script as it goes, so editing one while
it runs (a long WBPP run, a night of live copying) could make the run execute a mangled line.
The test suite checks that every script is written this way.

## License

[MIT](LICENSE)
