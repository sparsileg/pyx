# Pyx user's guide

Pyx runs PixInsight for you: it rejects bad frames, stacks, and does the first processing of the
stacked images while they are still linear. Where a step has settings that depend on the image, pyx
tries them on copies of that image, measures the results and uses the best.

This guide says what each step does, what it assumes, and how it decides. For setup and the
command line, see the [README](../README.md); every script also explains itself with `--help`.

- [The page in brief](#the-page-in-brief)
- [The order of work](#the-order-of-work)
- [What all the image steps share](#what-all-the-image-steps-share)
- [Reject subframes](#reject-subframes)
- [Run WBPP](#run-wbpp)
- [Gradient and color correction](#gradient-and-color-correction)
- [Halo removal](#halo-removal)
- [Sharpening](#sharpening)
- [Noise reduction](#noise-reduction)
- [Star removal](#star-removal)
- [Batches](#batches)
- [Problems and what to do](#problems-and-what-to-do)
- [Files and projects](#files-and-projects)

## The page in brief

Run `pyx` to open the page in your browser. From top to bottom:

- **The top bar** has the list of steps, the PixInsight project the image steps work on, and a button
  showing any running job. **Quit** stops pyx; closing the tab doesn't.
- **The Target strip** lists the project's images. Tick the ones to work on, and for each say whether
  it is *dual-band* (Ha and OIII through one filter) or *broadband*. For a dual-band image you can
  give the filter's bandwidths. Also say whether the target is a nebula, a galaxy or a cluster. These answers
  apply to every image step, and pyx remembers them for each project.
- **The Batch row**, under it, shows the steps of the batch you are putting together. Click one to
  change it.
- **The form**, on the left, has the chosen step's own settings, and under them the command that
  will run. **Run** starts it now; **Add to batch** saves it for later.
- **The jobs**, on the right, have a tab each, with progress, results and log. A batch's job lists its
  steps: which are done, which is running and what it is doing, and which are waiting. The log says the
  same with the time, and has each step's full report once PixInsight has finished. **Again** puts a job's
  command back in the form.

## The order of work

| | Step | Why here |
|---|---|---|
| 1 | Reject subframes | A ruined frame is best left out before stacking. |
| 2 | Run WBPP | Calibrates, aligns and stacks the frames. |
| 3 | Gradient and color correction | Needs the untouched linear image and its stars. |
| 4 | Halo removal | Only for images with wide halos around very bright stars. After the gradient and color steps, so the sky around is even; before sharpening, which would sharpen the halo too. |
| 5 | Sharpening | It undoes blur, which it reads from the stars, so the stars must still be there and noise reduction must not have changed them. |
| 6 | Noise reduction | Before star removal, so that the stars and the background get the same treatment. In a comparison on two images of one nebula, this order kept slightly more of the faintest nebula; the other was slightly kinder to faint stars. |
| 7 | Star removal | Last, because the steps before it need the stars. |

Stretching, combining images and everything after that is yours to do in PixInsight. If you
treat halos by hand or with another tool instead, do it at step 4 too.

## What all the image steps share

These apply to steps 3 to 7, alone or in a batch.

**The image must be linear**, except for star removal, which takes either. Pyx calls an image stretched
when the median of any channel is above 0.15. A very dark stretched image can pass as linear, so don't rely
on this check alone.

**A step that has been done isn't done twice.** Sharpening, noise reduction and star removal look in the
image's history and stop if their work is there already. To redo one, undo it in PixInsight and
save the project first. Gradient and color correction doesn't check.

**Trials don't touch your image.** They run on copies in memory. The image itself gets one run with
the chosen settings, and its history shows only that.

**A setting you give is used as it is.** Only those left empty are searched for. With one setting given,
the search finds the others around it.

**Two settings are on every form.** *Tool* is the program that does the work, where a step uses one that can be
swapped; for now each has only one choice. *Timeout* stops a job that hangs: 30 minutes an image for
gradient and color correction, halo removal and star removal, an hour for sharpening and noise reduction.

**The project is replaced only on success.** PixInsight can save only a whole project, so a hidden
PixInsight loads it, does the work and saves a new copy beside it. The copy takes the old one's
place only when all went well. This means:

- **Close the project in PixInsight first.** If it is open there and you save it later, you overwrite
  what pyx did.
- **The drive needs room** for another copy of the project, and for any new images.
- If a step fails on an image, that step is undone. If nothing worked, the project is as it was.

**The result can be undone.** Open the project in PixInsight and use the image's history.

## Reject subframes

**What it does.** Finds frames that are plainly ruined, by cloud, trailing or a bright sky, and lists
them so that WBPP leaves them out. It doesn't delete, move or change any frame.

**What it assumes**

- The frames are in session folders, each with its master dark and master flat in `masters/`.
- Most of a session's frames are good. Each frame is compared with its own session's typical (median)
  frame, so a session that is bad throughout goes unnoticed.
- Every frame in a session, for one filter, shows the same field.

**How it decides**

1. The frames are calibrated as WBPP would do it: the session's masters, cosmetic correction, then
   debayering. A few are done at a time, in a work folder, and deleted once measured.
2. PixInsight's SubframeSelector measures each one.
3. A frame is kept if it passes every test:

| Test | Catches | Dual-band and narrowband | Broadband |
|---|---|---|---|
| Star eccentricity below 0.9 | Trailing | yes | yes |
| More than half the typical number of stars | Cloud, bad focus | yes | yes |
| Sky level below 1.5 times the typical | Moon, dawn, lit cloud | no | yes |

These tests are loose on purpose. WBPP weights every frame by its quality, so a slightly worse
frame still helps, and [removing it adds noise](frame-selection-analysis.md).

**Settings**

| Setting | Default | When to change it |
|---|---|---|
| Filter | none; you choose | *Auto* takes each session's own filter, and does a whole project in one run. |
| Approval | Standard (above) | Write your own expression, in SubframeSelector's terms, for stricter or different tests. |
| Icon file, icon name | Pyx's own, `CC` | To use your own CosmeticCorrection settings. WBPP must be given the same. |
| Scale, gain, bit depth, local midnight | From the frames' headers | Only when your own expression uses units, such as `FWHM < 3`. The standard tests use ratios and don't depend on them. |

**What it leaves.** In the session's `analysis/` folder: `rejected_FILTER.txt`, with the frames and the
tests each failed, and a CSV file of all measurements. **Look at the list before stacking.** To keep a
frame after all, delete its line.

**Limits.** It can't see a satellite trail or judge a frame by eye; WBPP's pixel rejection handles most
trails. It isn't a batch step, so that you look at the list first.

## Run WBPP

**What it does.** Runs PixInsight's WeightedBatchPreprocessing on a session, or on all of a project's
sessions together, and can put the finished masters in your PixInsight project.

**What it assumes**

- Session folders are named `OBJECT-FILTER-sess-DATE`. The name keeps each session's frames with its
  own flats.
- The filter in the frames' headers is right. It decides which frames are stacked together, and whether they are
  treated as dual-band (`duo` and similar names).

**How it decides.** There are no trials. WBPP runs with its default settings, whatever you last used in
its window, except these:

- Cosmetic correction uses the settings in the icon file, the same as Reject subframes.
- Frames are matched with their calibration masters by session.
- Drizzle is on, at the scale you choose, with drop shrink 1.0 and a square kernel.
- Stacking gets less memory when the computer is short of it (see
  [Running out of memory](#pixinsight-ran-out-of-memory)).

Not loaded: frames on the rejection lists, anything in a `results` folder, and raw flats where there
is already a master flat.

With **Gradient correction**, WBPP compares each group's reference frame with the MARS sky survey, removes
that frame's gradient, and matches all others to it. Dual-band groups are compared as Ha and
OIII, the others as red, green and blue. This works on the gradients frame by frame, before stacking;
the MGC step later works on what is left in the stacked image.

**Settings**

| Setting | Default | When to change it |
|---|---|---|
| Drizzle | 2x | *None* or *1x* when your stars are already well sampled, or to make smaller, faster images. 2x has four times the pixels, so every later step is slower too. |
| Gradient correction | off | On when gradients differ from frame to frame. Needs at least 3 frames in a group, a MARS database covering the target, and a Gaia database with spectra. |
| Add masters to the project | off | On to go straight to the image steps. A batch always does this. |
| Use rejected frames | off | To stack everything. |
| Raw flats too | off | To load raw flats beside a master flat. |
| Learn timings from this run | on | Off for an unusual run, which would spoil later time estimates. |
| Open in a PixInsight window | off | To check or change WBPP's settings and press Run yourself. The masters can't then be added to the project for you. |

**What it leaves.** Everything goes in the `results/` folder. In the project, each master is the
autocropped one, drizzled if there is one, named after its filter: `duo`, `ircut`. If that name is
taken, the new one is `duo1`. It keeps its star solution and header data and no longer needs the
results folder.

**When it stops or warns**

- A missing database stops it at the start.
- If a group's gradients can't be corrected, WBPP goes on without the correction, and pyx says which group
  and why.
- If PixInsight is stopped halfway, pyx says why, and nothing is added to the project.

The time shown is an estimate, learned from your earlier runs.

## Gradient and color correction

**What it does.** Prepares a stacked image, in six parts that you can switch off separately. They
always run in this order:

| Part | Does | Needs |
|---|---|---|
| ImageSolve | Finds exactly where in the sky the image is. | Rough coordinates and scale, which WBPP's masters have. |
| Blur correction | BlurXTerminator, *correct only*: evens out star shapes without sharpening. | |
| Ha removal | Takes out the Ha that leaks into green and blue. Off by default. | A dual-band color image. |
| SPFC | Measures the image's brightness against catalog stars. | A solved image, Gaia with spectra. |
| MGC | Removes gradients by comparing with the MARS sky survey. | SPFC's result, MARS files that cover the target. |
| SPCC | Calibrates the colors against catalog stars. | A solved image, Gaia with spectra. |

If any part fails, all of them are undone on that image. An image can be sent through again with only some
parts on, provided it already has what those parts need.

**What it assumes**

- You have said correctly whether the image is dual-band or broadband. It changes how SPFC, MGC and
  SPCC work.
- Broadband means a Sony color sensor with a UV/IR-cut filter: PixInsight's default filter curves.
- Dual-band means red is Ha, and green and blue are OIII, with the bandwidths given in the Target strip.

### How Ha removal decides

A dual-band filter's Ha also reaches the green and blue pixels, and so does Hβ, which has the
same shape. Pyx removes a part of the red from each: `G - (R - median(R)) × weight`, and the same
for blue. It finds the two weights on the image itself.

1. **Measure.** On a copy reduced to about 720 pixels on its long side, it goes through small
   overlapping tiles. In each it compares the brighter with the darker areas of red, and sees how much
   green or blue changes along with it.
2. **Discard.** Tiles that are too noisy, or where green or blue has a pattern of its own (real OIII), don't
   count. At least 10 must remain.
3. **Choose the weights**, one for green and one for blue. Real OIII can only raise a tile's ratio, so each is taken from the lower part of the
   range (the 35th percentile), with high-contrast tiles counting more.
4. **Choose the strength**, again for each. It tries 100% of the weight, then less in steps of 5, down to 60%. It uses the
   first that leaves no dark hole in bright nebula. A hole is an area more than three times the noise below the sky
   level.
5. **Protect red stars.** Where a star is so red that this would leave it darker than the sky, only the
   surrounding nebula's Ha is removed, and the star keeps its own light. A dark patch 64 pixels across or more
   is taken for something other than a star, and isn't protected.

It assumes that some of the nebula has Ha but little OIII. **Where OIII follows the Ha
everywhere, the two can't be told apart** and the weights come out too high; set the strength
yourself then. If no weight makes sense, it stops and changes nothing. If the tiles disagree widely, or 60% still
leaves a hole, it goes on with a warning. Dark spots in faint nebula are reported but don't lower the strength.

### How SPCC's background is found

SPCC needs a piece of empty sky to call neutral. Pyx divides the image into 50 × 50 pixel tiles and
takes the darkest that has few stars, is away from the border, and isn't an unnaturally dark hole. It
reports the place and the levels there before and after. **If the image is filled with nebula, there may
be no empty sky**, and the background color can then be off: check that place.

The white reference is *Average Spiral Galaxy* for broadband and *Photon Flux* for dual-band. At the
end the image gets a stretch on screen, the same in each channel. The data stay linear.

**Settings**

| Setting | Default | When to change it |
|---|---|---|
| ImageSolve, Blur correction, SPFC, MGC, SPCC | on | Off for parts already done, or not wanted. |
| Ha removal | off | On for dual-band images when you want OIII on its own in green and blue. It is skipped on broadband images. |
| Ha removal strength | automatic | A percentage of the weights: lower if you see dark holes, higher if Ha remains. |
| MGC gradient scale | 1024 pixels | Smaller removes finer gradients, but can take real nebula with them. Try 512 if a gradient remains, and compare. |

**Check afterwards.** Pyx reports how well each channel agrees with MARS (its correlation), and
any MGC warnings. Look for nebula that has been removed as if it were gradient.

## Halo removal

**What it does.** Takes out the wide, round glow that a filter or the optics puts around very bright stars. **The
star goes with it.** What was behind the star is filled in from what is around it.

This is meant for images whose stars you replace anyway, such as a dual-band image that gets its stars from
a broadband one. Skip it if you want this image's own bright stars.

**What it assumes**

- The image is linear and still has its stars.
- A halo is smooth, nearly round, and fades outward.
- The sky or nebula just outside the halo changes evenly across it.

### How it decides

1. **Find the stars.** It looks at the 60 brightest. A star counts when, in at least one channel, the light 125 pixels from it
   is more than twice the noise above that at 520 pixels, falls off steeply in between, and is much the same
   all around. Nebula usually fails the last two.
2. **Measure each halo**: its center, which can be some pixels away from the star; how far out it reaches, up
   to 600 pixels; and how large the star's own core is. The halo ends where
   the light stops falling. The brightness at each distance is measured in each channel, on the
   darker part of each piece of a ring, so that other stars don't count, even bright ones beside the halo. A halo
   is never taken to be brighter further out than closer in, and its shape changes only little by little with
   distance, so that stars beside it don't bend it towards them. Near an edge or a corner, the part of each ring
   that is inside the image is used; where that is less than half of it, the halo is taken to be round.
3. **Subtract it.** Halos that overlap are measured three times, each with the others taken out.
4. **Check the fit.** If what is left is too uneven, that halo is put back and left as it was, with a warning.
5. **Fill in the core**, 30 to 120 pixels in radius, from the ring just outside it, with grain like the sky's.

Pyx reports each star with the levels before, after and in the sky around, and a list of the stars it chose.

A halo also brings noise, which subtracting can't remove. Streaks and speckles therefore stay
where it was. [Sharpening](#sharpening) leaves the nebula alone there, and [Star removal](#star-removal) smooths
the speckles, once noise reduction is done.

**Settings**

| Setting | Default | When to change it |
|---|---|---|
| Only the stars at | empty: found by pyx | To add a fainter halo or leave a star alone. Copy the list from an earlier report and change it: `2391,979; 1150,4138`. Each place must be within 30 pixels of its star. A star in a corner is only treated when you give its place. |
| Report only | off | To see which stars it would take, and the levels, without changing the project. Do this first on a new image. |

**Limits.** The limits were set on one image. Nebula finer than the speckles is lost close to the star, and
anything shown in the filled core is made up. Small stars inside the core are lost. A halo with a hard edge or a strong
off-center ring doesn't fit this method.

## Sharpening

**What it does.** Runs BlurXTerminator with settings found for that image. It chooses three: *Sharpen Stars*,
*Adjust Star Halos* and *Sharpen Nonstellar* (the nebula or galaxy).

**What it assumes**

- The image is linear, has its stars, and hasn't been noise-reduced.
- It has at least 20 measurable stars and a few patches of empty sky. If not, pyx can't search, and you must
  give all three settings.
- Bright stars all have the same shape, so the light around them shows how well halos are controlled.

### How the trials run

Each trial is BlurXTerminator on a full copy of the image, with one setting changed. There are
usually about ten. What pyx measures before and after:

| Measurement | How |
|---|---|
| Star size | The median width (FWHM) of up to 600 separate, unsaturated stars. |
| Halo | The light 10 pixels from the 40 brightest stars, above that at 30 pixels. |
| Nebula detail | How much detail is added, compared with no nebula sharpening, in the brightest tenth of the image. |
| Dark rings | The deepest dip within 16 pixels of up to 150 bright stars, in each color channel. |
| Sky noise | The pixel-to-pixel variation in empty sky. |

The search goes in this order:

1. **Halos.** From 0 down to −0.5 in steps of 0.1, for as long as each step removes at least 1%
   of the original halo.
2. **Stars.** From 0.5, up or down in steps of 0.1, to the highest value that keeps the stars at or
   above the *smallest star size*. The highest tried is 0.7.
3. **Safety.** If the result fails one of the checks below, first the halo setting and then the star setting is
   eased until it passes.
4. **Nebula.** From 0.3 up to 0.9, for as long as each step adds at least a tenth to the detail
   gained so far. If 0.3 already fails, it tries 0.2 and 0.1.

**A trial is rejected** when it makes a new dark ring deeper than 1.5 times the sky noise, or raises the
sky noise by more than 5%. A ring that deep is about where it begins to show
after stretching. If nothing passes, the image is left alone.

**Where halos were removed.** BlurXTerminator takes the speckles that [Halo removal](#halo-removal) leaves for
nebula, and digs dark rings and smudges into them. So pyx runs it a second time, with *Sharpen Nonstellar* at 0,
and uses that result where the removed halo was brighter than the noise, blending into the first one further
out. Stars are sharpened the same everywhere. The report says when this was done. If you crop or resize the image between the
two steps, pyx no longer knows where the halos were; it sharpens the nebula everywhere and warns you.

BlurXTerminator normally measures the blur itself, in tiles of 512 pixels. If any tile has fewer than
three usable stars, pyx gives it the star size measured over the whole image instead.

**Settings**

| Setting | Default | When to change it |
|---|---|---|
| Smallest star size | 1.5 pixels | 1.4 for tighter stars; 1.8 or 2.0 for rounder ones. At 1.5, the faintest stars may show as one to four pixels when viewed at 1:1. No effect when you give Sharpen Stars. |
| Sharpen Stars | automatic | Your own value, 0 to 0.7. |
| Adjust Star Halos | automatic | Your own value, −0.5 to 0.5. Negative makes halos smaller. |
| Sharpen Nonstellar | automatic | Your own value, 0 to 1. |
| Report only | off | To see all the trials and the choice without changing the project. |

Values you give are used even if they fail the checks; pyx then warns you. With the target set to
*Cluster*, Sharpen Stars is at most 0.25, because crowded stars show faults sooner.

**Limits.** The limits were set on two images of one nebula. Look closely at the result on star
clusters, galaxies, mono images and images with few stars. Strong nebula detail beside a star can look like a ring to pyx,
which makes the choice too gentle. Trials use the whole image, so a 2x drizzled one can take 10 to 15
minutes.

## Noise reduction

**What it does.** Runs NoiseXTerminator as strongly as it can without losing too much faint light. It
chooses *Denoise Intensity* (noise in brightness) and *Denoise Color* (noise in color).

**What it assumes**

- The image is linear, sharpened if it is going to be, and still has its stars.
- What happens to made-up faint objects also happens to real ones of the same size and brightness.
- The middle of the image is like the rest: trials use at most the middle 3072 × 3072 pixels.
- That part has enough empty places to put the made-up objects in: at least 25 of each kind.

### How the trials run

No program can fully tell the faintest stars and nebula from noise, so all noise reduction dims them.
Pyx measures how much:

1. It adds objects of known brightness to a copy of the image, in empty places, up to 200 of each kind:

   | Object | Brightness | Stands for |
   |---|---|---|
   | Star | 10 times the noise, as wide as the image's own stars | Faint stars |
   | Gray patch | Equal to the noise | Faint nebula |
   | Red patch | Twice the noise, in red only | Faint Ha |

2. It runs the same settings on the image with and without them. The difference is what is left of the
   made-up objects.
3. It looks for the highest intensity and color, from 0.1 to 0.9 in steps of 0.1, that keep
   enough of their light:

   | Strength | Faint stars and gray nebula keep at least | Red nebula keeps at least |
   |---|---|---|
   | Gentle | 85% | 75% |
   | Normal | 75% | 65% |
   | Strong | 65% | 55% |

Both settings are searched together, by halving the range each time, so it takes few trials. The final pair is
then checked together, and eased if it falls short. NoiseXTerminator's other settings are fixed: detail 0.2,
one iteration, no frequency separation.

These percentages are for light as faint as the noise. Brighter nebula and stars lose much less.

**Settings**

| Setting | Default | When to change it |
|---|---|---|
| Strength | Normal | *Gentle* when the faintest nebula matters most. *Strong* for a smooth background. |
| Denoise Intensity, Denoise Color | automatic | Your own values, 0 to 1. A gray image has no color setting. |
| Report only | off | To see the trials without changing the project. |

**When it warns.** If even 0.1 dims faint light too much, it uses 0.1 and says so. That is a sign that the image
shouldn't have noise reduction at this stage.

**Tip.** Going gentle is safe: you can do more on the starless image after stretching, but lost
detail doesn't come back without undoing the step.

## Star removal

**What it does.** Runs StarXTerminator, and gives you one image without its stars and one of the stars
alone, so you can stretch them separately.

**What it assumes.** That sharpening and noise reduction are done, since both need the stars. The image can be
linear or stretched, but set *Unscreen stars* to match.

**How it works.** There is nothing to search for, so there are no trials. StarXTerminator makes both images:

| The image is | Unscreen stars | Stars image | To put the stars back, in PixelMath |
|---|---|---|---|
| Linear | off | Image minus starless | `IMAGE_starless + IMAGE_stars` |
| Stretched | on | Unscreened | `~(~IMAGE_starless * ~IMAGE_stars)` |

After you have stretched a linear pair, use the second formula to combine them.

If Halo removal has worked on the image, pyx then smooths the speckles it left, in the starless image
only. It measures how strong they are, and replaces each place by an average of what is around it, the
more so the stronger the halo was there. It then adds grain that matches the image around the halo: as
strong at each size from 1 to 16 pixels, in each channel, and as much shared between the channels. Grain gets
weaker with size, so whatever doesn't, at 8 pixels and up, is taken for nebula and not copied: it would show
as mottling. Larger shapes are not made up, so the place can look a little plainer than what is around it. In those places
the starless and the stars image no longer add up to the original exactly.

It also evens out faint circles left where a halo was. It compares each ring with the sky outside the halo,
and corrects only what about two thirds of the way round has in common, by at most 10% of the sky level.
Nebula on one side stays as it is. A real round patch of nebula centered on the star would be evened out too.

Pyx then looks at the 60 brightest stars for a glow left behind in the starless image. It reports those
where it is more than 5% of the sky level, with the positions of the three strongest. Touch these up by hand.

**Settings**

| Setting | Default | When to change it |
|---|---|---|
| Replace the image with its starless version | off | On to keep one image with one history, instead of adding `IMAGE_starless`. The image with its stars is still in its history. |
| Make an image of the stars alone too | on | Off when you don't want the stars back. |
| Unscreen stars | off | On if the image is already stretched. It is StarXTerminator's own setting of that name. On a linear image it makes almost no difference. Pyx warns when the setting doesn't seem to fit the image. |
| Smooth the speckles where halos were removed | on | Off to keep the speckles and faint circles and treat them yourself. It does nothing on images that Halo removal hasn't changed, or that are stretched. |

**What it changes.** Normally your image stays as it is, and `IMAGE_starless` and `IMAGE_stars` are added. They
have its star solution, header data and screen stretch, but not its history. With *Replace*, the image itself
loses its stars and only `IMAGE_stars` is added.

**Limits.** If the project already has images with those names, from an earlier run, they stay, and the
new ones get a number: `IMAGE_stars1`. Delete old ones first to avoid mixing them up. Very bright stars may leave
a glow or streaks. Wide halos stay in the starless image, unless [Halo removal](#halo-removal) was run first.

## Batches

**What it does.** Runs several steps, one after another, without you.

**How it decides.** It doesn't. A batch does exactly what is listed, from top to bottom, on the
image and with the settings each step was given. Only settings left on automatic are worked out from
the image, when that step runs.

**To put one together**

1. Tick one image under **Target**, and say what it is.
2. Set up a step, and press **Add to batch**. Repeat for its other steps.
3. Untick it, tick the next image, and do the same. With two images ticked, you get a step for each.
4. Press **Open batch** to reorder, change, switch off or remove steps, save the batch by name, and run it.

What you tick or change later doesn't affect steps already in the batch.

**Images that don't exist yet.** A step can use an image that an earlier step makes, such as `duo_starless`.
It appears under Target as soon as the step that makes it is in the batch.

**Stacking.** Run WBPP can be the first step, and only the first. Pyx works out from the frames'
filters which images it will make, so you can add steps for them at once. Reject
subframes isn't a batch step; run it and look at its list before you start.

**Before it starts**, pyx checks that every image is in the project or will be made in time. It won't start if the
project already has an image with the name of one that stacking would make: otherwise later steps could work on the old one.
Delete or rename that image first.

**If a step fails**, that step is undone, and later steps on the same image are left out. Steps on other images go on. If
stacking gives no master for a filter, that image's steps are left out. What worked is saved, and the
job lists what didn't.

The project is opened and saved once for the whole batch, at the end, so a batch that is stopped
halfway leaves the project unchanged. A finished stacking run is still in `results/`.

Saved batches are in `~/.config/pyx/batches`.

## Problems and what to do

### PixInsight won't open while pyx is working

**What you see.** You start PixInsight and nothing happens: no window, no message.

**Why.** Each running PixInsight has a numbered *slot*. If none is open when a pyx job starts, pyx's hidden
PixInsight takes slot 1. When you then start PixInsight the usual way, it finds slot 1 in use, leaves the
work to that one, and exits.

**What to do**

- **Wait** for the job to finish. PixInsight then opens normally.
- **Or open a second one** in the next free slot:

  ```
  /opt/PixInsight/bin/PixInsight.sh -n
  ```

  It has its own preferences, so it may not look like your usual one.
- **To avoid it**, open PixInsight before you start the job. Pyx then takes another slot. Don't have the project
  the job works on open in it.

If nothing opens and no pyx job is running, a hidden PixInsight may have been left behind. Look
for `PixInsight` in your system monitor. Be sure no job is using it before you end it.

### PixInsight ran out of memory

**What you see.** The job fails with *"the computer ran out of memory, and PixInsight was stopped to free
some"*. This is most likely while WBPP stacks a large set of frames.

**Why.** When memory and swap are nearly full, many Linux systems stop the largest program. Pyx limits the
memory used for stacking, leaving free a tenth of the computer's memory plus 6 GB. Other programs can
still use that up.

**What happens to your work.** The project is as it was, and your frames are untouched.

**What to do**

1. Close other large programs, PixInsight included, and run the job again.
2. Delete swap files left behind (see below).
3. Set a swap folder on a disk for pyx's PixInsight (see below).
4. If it still fails, stack without drizzle or with 1x, or stack fewer sessions at a time.

More system swap is rarely the answer. It mostly makes the computer slow before the same thing happens.

### Swap files filling memory

PixInsight writes temporary *swap files*, named `~PI~….swp`. Without a folder set for them they go in
`/tmp`, which on many Linux systems is itself in memory. If PixInsight is stopped, they stay there.

**Leftover files.** Pyx warns when more than 200 MB of them are in such a folder. **Close every
PixInsight and make sure no pyx job is running**, then delete them:

```
rm /tmp/~PI~*.swp
```

**Setting the folder.** Each slot has its own preferences, and pyx can't change this one for you. Pyx's hidden
PixInsight uses slot 2 when yours is open, so set it there too, once:

1. With no pyx job running and your usual PixInsight open, run `/opt/PixInsight/bin/PixInsight.sh -n`.
   The new window is slot 2.
2. In it, open the **Preferences** process, go to **Directories and Network**, and set the folder for swap
   files to one on a disk with plenty of room. Apply it, then close that window.

### The project was open in PixInsight during a job

Pyx changed the project on disk, but PixInsight still shows the old one. **Close it there without saving,
then open it again.** If you have already saved it, pyx's changes are gone: run the job again.

### Images you didn't expect in the project

These usually come from earlier runs. Star removal never overwrites an older `_starless` or `_stars`
image; it adds a numbered one. Stacking does the same outside a batch (`duo1`). Delete what you don't need in
PixInsight and save the project. The page reads the project's images again after it is saved.

### "An earlier run left …pyx-old.pxiproject"

A job was interrupted at the moment it was swapping the new project for the old. That hidden folder is
your project as it was before the job. Compare it with the project beside it, keep the good one under the
project's name, and move the other away.

### Not enough room beside the project

Saving needs space for a second copy. Free some space on that drive, or make the project smaller by deleting
images you no longer need.

### Other messages

| Message | What to do |
|---|---|
| The image looks stretched | Undo the stretch, or use the linear image. |
| Has sharpened this image already (or a similar one) | Undo that step in PixInsight, save, and close the project. |
| No astrometric solution was found | Check the image's coordinates, focal length and pixel size in ImageSolver, and solve it there. |
| No MARS database files | Choose them in MultiscaleGradientCorrection in your usual PixInsight. |
| Has no flux calibration, which MGC needs | Switch SPFC on. |
| Not enough clear Ha, or no usable weight | Leave Ha removal off for this image, or set its strength yourself if the Ha is plain to see. |
| Too few stars, or no areas between the stars to measure | Give the settings yourself, as the message says. |

Each job's full output is kept in `~/.cache/pyx/jobs/`.

## Files and projects

These parts are about files on disk, not about processing images. The
[README](../README.md) has the details.

- **New session** makes the folder for a night's frames and copies in the matching master dark. A project is
  named `OBJECT-NAME`, and its sessions `OBJECT-FILTER-sess-DATE`, with the date of the evening the
  night began.
- **Live copy** copies frames from the ASIAIR to the session as they are taken.
- **Make master** builds master bias, darks, dark flats and session flats, and checks the result.
- **Process history** writes out, as text, the steps saved in a project's process icons.
- **Archive** and **Restore** compress a finished project, copy it to a backup drive or Backblaze B2,
  and bring it back, checking every file.

Pyx works on one job at a time for each project; jobs on different projects can run together, though two large ones may
run short of memory.
