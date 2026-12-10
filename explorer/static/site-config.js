/* =========================================================================
   ARC / FIELDNOTES — site configuration
   Loaded synchronously in <head> BEFORE every other script.

   Default is the local Python API edition. The static exporter overwrites
   this file with window.ARC_CONFIG = { mode: "static" } so the exact same
   app can also run as a purely static GitHub Pages build under a nested
   project path (e.g. /ARC_vis1/).
   ========================================================================= */
window.ARC_CONFIG = { mode: 'api' };
