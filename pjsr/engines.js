// engines.js — the tools that sharpen, take out noise and remove stars, behind one interface for each
// kind of work, so that another can be offered beside RC Astro's. To add one: give it an entry here,
// and its key to "choices" of that process's engine setting in processes.json (and to the --engine
// line of the process's script in bin/). Each entry has
//   name          for messages
//   make(...)     a PixInsight process ready to run on a view, with every setting that matters set
//                 (a new process object starts with those last used in PixInsight)
//   did(process)  whether an entry of an image's history is this work, already done
//
//   ENGINES.correct   make()                             takes out the optics' blur, without sharpening
//   ENGINES.sharpen   make({ stars, halos, nebula, psf })  psf: star size in pixels, or 0: it measures it
//   ENGINES.denoise   make({ intensity, color, colour })   colour: a colour image; else color is left out
//   ENGINES.stars     make()                             leaves the image without its stars
//
// The searches for settings (sharpen.js, denoise.js) judge results only, and work with any engine that
// takes the settings above. An engine without one of them can ignore it: the search then finds no gain
// in it. An engine with settings of its own needs its own search, in the process's module.

var ENGINES = {
   correct: {
      bxt: {
         name: "BlurXTerminator",
         make: function () {
            var B = new BlurXTerminator;
            B.correct_only = true;
            return B;
         },
         did: function (p) { return p.processId() == "BlurXTerminator"; }
      }
   },
   sharpen: {
      bxt: {
         name: "BlurXTerminator",
         make: function (s) {
            var B = new BlurXTerminator;
            B.correct_only = false;
            B.sharpen_stars = s.stars;
            B.adjust_star_halos = s.halos;
            B.sharpen_nonstellar = s.nebula;
            B.auto_nonstellar_psf = !s.psf;
            if (s.psf) B.nonstellar_diameter = s.psf;
            return B;
         },
         did: function (p) { return p.processId() == "BlurXTerminator" && !p.correct_only; }
      }
   },
   denoise: {
      nxt: {
         name: "NoiseXTerminator",
         make: function (s) {
            var N = new NoiseXTerminator;
            N.enable_color_separation = !!s.colour;
            N.enable_frequency_separation = false;
            N.denoise = s.intensity;
            N.denoise_intensity = s.intensity;
            N.denoise_color = s.color;
            N.detail = 0.2;
            N.iterations = 1;
            N.overlap = 0.2;
            return N;
         },
         did: function (p) { return p.processId() == "NoiseXTerminator"; }
      }
   },
   stars: {
      sxt: {
         name: "StarXTerminator",
         // s: { starsImage, unscreen }. With starsImage it opens a window of its own for it.
         make: function (s) {
            var S = new StarXTerminator;
            S.output_stars = !!s.starsImage;
            S.unscreen = !!(s.starsImage && s.unscreen);
            S.overlap = 0.2;
            return S;
         },
         did: function (p) { return p.processId() == "StarXTerminator"; }
      }
   }
};

function engineOf(kind, key) {
   var e = ENGINES[kind][key];
   if (!e) throw new Error("no such tool for this step: " + key);
   return e;
}
