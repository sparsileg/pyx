// open-images.js — open the image files that correct.js then puts in the project (CFG.add, see
// there). Scripts can't clone an image with its history and header data; PixInsight's duplicate
// command can, so pis_project_job runs it between the two scripts, on the names given here: file
// N's image is pyx_src_N, and any other image in the file (WBPP's masters have a crop mask)
// pyx_src_N_1 and so on. An error is left to correct.js, which misses the clone.
CFG.add.forEach(function (a, n) {
   ImageWindow.open(a.path, "", "", true).forEach(function (w, i) {
      w.mainView.id = "pyx_src_" + n + (i ? "_" + i : "");
   });
});
