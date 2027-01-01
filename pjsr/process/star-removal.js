// process/star-removal.js — the process that takes the stars out of an image. Either the image stays as it
// is and the project gets a copy without its stars, IMAGE_starless, or (settings.replace) they are taken out
// of the image itself, which keeps its name and history. If asked for, the project also gets IMAGE_stars,
// which has the stars alone. Where halo removal has worked, the speckles it left
// are smoothed in the starless image, and faint circles evened out (settings.smoothHalos). See core.js for how a process is run.
//
// The tool makes the stars image itself: the image less the starless one, or with settings.unscreen, for a
// stretched image, the stars unscreened. Smoothed speckles are in neither image.

var GLOW_STARS = 60;          // the brightest stars looked at for a glow left behind
var GLOW_SKY = 0.05;          // a glow this high, as a part of the sky level, shows
var GLOW_NEAR = 8, GLOW_FAR = 40;   // it is looked for between these distances, in pixels

// A copy of an image's window, with what copyData gives it.
function copyWindow(w, id) {
   var image = w.mainView.image, n = image.numberOfNominalChannels;
   var c = new ImageWindow(image.width, image.height, n, 32, true, n == 3, id), to = c.mainView;
   to.beginProcess(UndoFlag.NoSwapFile);
   to.image.assign(image);
   to.endProcess();
   copyData(w, c);
   return c;
}

// Give window c the header data, astrometric solution, properties and stretch on screen of w. A script
// can't copy the history: DONE_PROPERTY says what matters of it to pyx.
function copyData(w, c) {
   var v = w.mainView, to = c.mainView;
   c.keywords = w.keywords;
   if (w.hasAstrometricSolution) c.copyAstrometricSolution(w);
   v.properties.forEach(function (p) {
      if (/^(PCL:SPFC|Instrument|Observation|Observer)/.test(p) && !to.hasProperty(p))
         to.setPropertyValue(p, v.propertyValue(p), v.propertyType(p), PropertyAttribute.Storable | PropertyAttribute.Permanent);
   });
   keep(to, DONE_PROPERTY, workDone(v));
   if (halosOut(v)) keep(to, HALOS_PROPERTY, halosOut(v));
   to.stf = v.stf;
}

// Take the stars out of window w with the tool. Returns the window of the stars image, named id, or null
// when none was asked for.
function takeStarsOut(engine, settings, w, id) {
   var open = ImageWindow.windows.map(function (o) { return o.mainView.id; });
   if (!engine.make(settings).executeOn(w.mainView)) throw new Error(engine.name + " failed");
   if (!settings.starsImage) return null;
   var made = ImageWindow.windows.filter(function (o) { return open.indexOf(o.mainView.id) < 0; });
   if (made.length != 1) throw new Error(engine.name + " made no stars image");
   if (made[0].mainView.id != id) made[0].mainView.id = id;
   return made[0];
}

// The bright stars that left a glow: how far the starless image rises towards each one's place, just
// outside its core, against what lies farther out. Returns [{ x, y, height }], height in sky levels.
function glows(image, starless) {
   var L = shMean(image), S = shMean(starless), w = image.w, h = image.h, sky = shMedian(S), out = [];
   shStars(L, w, h).sort(function (a, b) { return b.height - a.height; }).slice(0, GLOW_STARS).forEach(function (s) {
      if (s.x < GLOW_FAR || s.y < GLOW_FAR || s.x >= w - GLOW_FAR || s.y >= h - GLOW_FAR) return;
      var p = shProfile(S, w, s, GLOW_FAR);
      out.push({ x: s.x, y: s.y, height: (shMedian(p.slice(0, GLOW_NEAR + 1)) - shMedian(p.slice(-5))) / sky });
   });
   return out;
}

// Smooth the speckles left where halos were taken out, and even out faint circles; original: the image with its stars. Returns a
// note, or "" when there was nothing to do.
function smoothHalos(v, original, record) {
   if (record.w != original.w || record.h != original.h)
      return "the speckles where halos were removed are left: the image has been cropped or resized since";
   var noise = original.data.map(function (a) { return haLevel(a, original.w).noise; });
   // Not one whose removal has been undone since.
   var out = record.halos.filter(function (m) { return hlIsOut(original, m, noise); });
   if (!out.length) return "";
   var image = channels(v.image), grain = hlGrain(1);
   out.forEach(function (m) { hlSmooth(image, m, out, grain); });
   var most = 0;
   out.forEach(function (m) { hlLevel(image, m).forEach(function (q) { most = Math.max(most, Math.abs(q)); }); });
   putChannels(v, image.data, "Smooth the speckles where halos were removed", { halos: out.length });
   return "smoothed the speckles where " + (out.length > 1 ? out.length + " halos were" : "a halo was") + " removed, and evened out what was left of " + (out.length > 1 ? "their circles" : "its circle") +
          " (by " + (1e6 * most).toFixed(1) + " millionths at most)";
}

PROCESSES["star-removal"] = {
   needs: function () { return {}; },
   run: function (w, target, settings, say) {
      var t0 = Date.now(), v = w.mainView, engine = engineOf("stars", settings.engine), before = workDone(v);
      if (before.stars) throw new Error(before.stars + " has been run on this image already");
      var stretched = looksStretched(v.image), notes = [], warnings = [];
      say(0, "copying the image");
      // What needs the image with its stars is taken first: with replace, they go from the image itself.
      var original = channels(v.image);
      var starsName = freeId(v.id + "_stars");
      var starless = settings.replace ? w : copyWindow(w, freeId(v.id + "_starless"));
      var name = starless.mainView.id, made = settings.replace ? [] : [name];
      say(0.1, "taking the stars out");
      var stars = takeStarsOut(engine, settings, starless, starsName);
      notes.push(name + (settings.replace ? ": now without its stars; its history has the image with them" : ": the image without its stars"));
      if (stars) {
         made.push(starsName);
         copyData(w, stars);
         before.stars = engine.name;   // so that this isn't run on the stars image
         keep(stars.mainView, DONE_PROPERTY, before);
         notes.push(starsName + ": the stars alone, " + (settings.unscreen ? "unscreened" : "not unscreened"));
         if (stretched && !settings.unscreen)
            warnings.push("the image looks stretched, but Unscreen stars is off: the stars come out too dim where the background is bright");
         if (!stretched && settings.unscreen)
            warnings.push("Unscreen stars is on, but the image looks linear; that is fine if it is stretched and very dark");
      }
      if (settings.smoothHalos && !stretched && halosOut(v)) {
         say(0.7, "smoothing where halos were removed");
         var smoothed = smoothHalos(starless.mainView, original, halosOut(v));
         if (smoothed) notes.push(smoothed);
      }
      say(0.75, "looking for glows left by bright stars");
      var found = glows(original, channels(starless.mainView.image));
      var left = found.filter(function (g) { return g.height > GLOW_SKY; }).sort(function (a, b) { return b.height - a.height; });
      if (left.length)
         notes.push(left.length + " bright star" + (left.length > 1 ? "s" : "") + " left a glow; the strongest at " +
                    left.slice(0, 3).map(function (g) { return "x " + g.x + ", y " + g.y; }).join("; "));
      if (!settings.replace) starless.show();
      if (stars) stars.show();
      return { changed: true, created: made, results: [{
         name: "Star removal (" + engine.name + ")", seconds: (Date.now() - t0) / 1000, notes: notes, warnings: warnings,
         summary: (settings.replace ? ["stars taken out of the image"] : []).concat(made.length ? "added " + made.join(" and ") : []).join(", ") }] };
   }
};
