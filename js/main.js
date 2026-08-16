(() => {
  "use strict";

  function boot() {
    window.PulseGame.init();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
