"use strict";

const pageLoader = document.getElementById("pageLoader");

if (pageLoader) {
  const loaderText = pageLoader.querySelector("small");
  const defaultText = loaderText.textContent;
  const pageStartedAt = performance.now();

  function hidePageLoader() {
    pageLoader.classList.add("is-hidden");
    pageLoader.setAttribute("aria-hidden", "true");
    loaderText.textContent = defaultText;
  }

  function showPageLoader(message = defaultText) {
    pageLoader.classList.remove("is-hidden");
    pageLoader.setAttribute("aria-hidden", "false");
    loaderText.textContent = message;
  }

  window.stograLoading = { show: showPageLoader, hide: hidePageLoader };
  document.addEventListener("DOMContentLoaded", () => {
    window.setTimeout(hidePageLoader, Math.max(0, 600 - (performance.now() - pageStartedAt)));
  }, { once: true });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) hidePageLoader();
  });

  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || event.defaultPrevented) return;
    const link = event.target.closest("a[href]");
    if (!link || link.hasAttribute("download") || link.target === "_blank" ||
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const destination = new URL(link.href, window.location.href);
    if (destination.origin !== window.location.origin ||
        (destination.pathname === window.location.pathname && destination.search === window.location.search)) return;
    showPageLoader();
  });
}
