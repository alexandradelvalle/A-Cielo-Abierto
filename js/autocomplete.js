"use strict";

/** Sugerencias accesibles. No pide el clima hasta que se elige o se envía el formulario. */
function setupCityAutocomplete(input, onChoose, canResume) {
  const panel = document.querySelector("#suggestions-panel");
  const list = document.querySelector("#city-suggestions");
  const message = document.querySelector("#suggestions-message");
  const help = document.querySelector("#search-help");
  const count = document.querySelector("#suggestions-count");
  const scrollHint = document.querySelector("#suggestions-scroll");
  const correctionHint = document.querySelector("#suggestions-correction");
  const status = document.querySelector("#suggestions-status");
  const recentPrefixes = new Set();
  let pending;
  let repairController;
  let version = 0;
  let places = [];
  let activeIndex = -1;
  let displayedQuery;
  let lastReply;
  let restoringFocus = false;

  function resetList() {
    panel.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    list.replaceChildren();
    places = [];
    activeIndex = -1;
    displayedQuery = undefined;
  }

  // Cancela también respuestas antiguas, aunque lleguen después de cerrar la lista.
  function close() {
    pending?.controller.abort();
    pending = undefined;
    repairController?.abort();
    repairController = undefined;
    version += 1;
    resetList();
    message.hidden = true;
    help.hidden = false;
    status.textContent = "";
  }

  function showMessage(text) {
    help.hidden = true;
    message.hidden = false;
    message.textContent = text;
    status.textContent = text;
  }

  // Conserva las tildes del nombre mostrado, aunque se busque sin ellas.
  function appendMatch(element, label, prefix) {
    const normalizedPrefix = normalizeName(prefix);
    if (!normalizedPrefix || !normalizeName(label).startsWith(normalizedPrefix)) {
      element.append(label);
      return;
    }
    const letters = Array.from(label.normalize("NFC"));
    const matchLength = Array.from(normalizedPrefix).length;
    const match = document.createElement("mark");
    match.textContent = letters.slice(0, matchLength).join("");
    element.append(match, letters.slice(matchLength).join(""));
  }

  function choose(index) {
    const selected = places[index];
    if (!selected) return;
    const alternatives = places.slice();
    close();
    input.value = locationLabel(selected);
    onChoose(selected, alternatives);
  }

  function activate(index) {
    activeIndex = index;
    [...list.children].forEach((option, position) => {
      option.setAttribute("aria-selected", String(position === index));
    });
    const option = list.children[index];
    input.setAttribute("aria-activedescendant", option.id);
    // Solo desplazamos la lista por dentro, sin mover la página ni el buscador.
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
    }
  }

  function render({ query, results, corrected }) {
    const active = displayedQuery === query ? places[activeIndex] : undefined;
    const scroll = displayedQuery === query ? list.scrollTop : 0;
    resetList();
    places = results;
    if (!places.length) {
      showMessage(query.includes(",")
        ? "Sin sugerencias. Revisa la ciudad, el país o la región."
        : "Sin sugerencias. Para añadir el país, escribe ciudad, país.");
      return;
    }
    message.hidden = true;
    help.hidden = false;
    displayedQuery = query;
    correctionHint.hidden = !corrected;
    const [cityPart, regionPart = "", countryPart = regionPart] = tidyCity(query).split(",").map(part => part.trim());
    places.forEach((place, index) => {
      const option = document.createElement("li");
      option.id = "city-suggestion-" + index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      const icon = document.createElement("span");
      icon.className = "symbol";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "share_location";
      const text = document.createElement("span");
      text.className = "suggestion-label";
      const name = document.createElement("strong");
      const region = document.createElement("small");
      appendMatch(name, place.name, cityPart);
      const area = place.admin1 || "";
      const country = place.country || "";
      appendMatch(region, area, regionPart);
      if (area && country) region.append(", ");
      appendMatch(region, country, countryPart);
      // Distingue dos lugares con el mismo nombre, región y país.
      if (places.some((other, otherIndex) => otherIndex !== index && locationLabel(other) === locationLabel(place))) {
        region.append(" · " + (place.admin2 || place.latitude.toFixed(3) + ", " + place.longitude.toFixed(3)));
      }
      const arrow = document.createElement("span");
      arrow.className = "symbol suggestion-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "chevron_right";
      text.append(name, region);
      option.append(icon, text, arrow);
      option.addEventListener("pointerdown", event => event.preventDefault());
      option.addEventListener("click", event => {
        choose(index);
        // Al confirmar con un toque, dejamos espacio al resultado y al paisaje.
        if (event.pointerType === "touch") input.blur();
      });
      list.append(option);
    });
    count.textContent = places.length === 1 ? "1 sugerencia" : places.length + " sugerencias";
    panel.hidden = false;
    input.setAttribute("aria-expanded", "true");
    list.scrollTop = scroll;
    if (active) {
      const index = places.findIndex(place => place.latitude === active.latitude && place.longitude === active.longitude);
      if (index >= 0) activate(index);
    }
    status.textContent = (corrected ? correctionHint.textContent + " " : "") +
      count.textContent + ". Usa las flechas y Enter para elegir, o sigue escribiendo.";
  }

  function startCityRequest(name, key) {
    const controller = new AbortController();
    const request = { key, controller };
    pending = request;
    request.promise = geocodeCities(name, { signal: controller.signal }).then(({ cities: candidates }) => {
      if (!controller.signal.aborted && candidates.length) {
        recentPrefixes.delete(key);
        recentPrefixes.add(key);
        if (recentPrefixes.size > 6) recentPrefixes.delete(recentPrefixes.values().next().value);
      }
      return candidates;
    }).finally(() => { if (pending === request) pending = undefined; });
    return request;
  }

  async function load(query, name, key, currentVersion) {
    const isCurrent = () => currentVersion === version && document.activeElement === input;
    try {
      let candidates = cachedCityCandidates(name);
      if (!candidates) {
        const request = pending || startCityRequest(name, key);
        candidates = await request.promise;
        if (!isCurrent()) return;
        if (request.key !== key) {
          // Aprovecha la respuesta que ya venía en camino y luego precisa la búsqueda.
          const matches = filterCitySuggestions(query, candidates, true);
          if (matches.length) render({ query, results: matches, corrected: false });
          candidates = await startCityRequest(name, key).promise;
          if (!isCurrent()) return;
        }
      }
      const matches = filterCitySuggestions(query, candidates);
      let results = matches;
      if (!matches.length) {
        resetList();
        showMessage("Buscando sugerencias…");
        const controller = new AbortController();
        repairController = controller;
        results = await recoverCities(query, { signal: controller.signal });
        if (!isCurrent()) return;
        repairController = undefined;
      }
      lastReply = { query, results, corrected: !matches.length && results.length > 0, time: Date.now() };
      render(lastReply);
    } catch (error) {
      if (!isCurrent() || error.code === "aborted") return;
      repairController = undefined;
      if (!places.length) showMessage("No pudimos cargar las sugerencias. Puedes intentar con «Ver cielo».");
    }
  }

  function update() {
    if (document.activeElement !== input) return;
    const query = tidyCity(input.value);
    if (query.endsWith(",")) {
      close();
      showMessage("Escribe el país o la región después de la coma.");
      return;
    }
    try { validateCity(query); } catch { close(); return; }
    const name = query.split(",")[0].trim();
    const key = normalizeName(name);
    if (pending && key !== pending.key && (pending.key.length < 3 || !key.startsWith(pending.key))) {
      pending.controller.abort();
      pending = undefined;
    }
    repairController?.abort();
    repairController = undefined;
    const currentVersion = ++version;
    if (hasRecentCorrections(query)) {
      render(lastReply);
      return;
    }
    if (cachedCityCandidates(name)) {
      load(query, name, key, currentVersion);
      return;
    }
    // Reutiliza el prefijo más preciso que siga en caché mientras llega la respuesta.
    const cachedCandidates = [...recentPrefixes].filter(prefix => prefix.length >= 3 && key.startsWith(prefix))
      .sort((a, b) => b.length - a.length).map(cachedCityCandidates).find(Boolean);
    if (cachedCandidates) {
      const matches = filterCitySuggestions(query, cachedCandidates, true);
      if (matches.length) render({ query, results: matches, corrected: false });
      else resetList();
    } else {
      resetList();
    }
    if (!places.length) showMessage("Buscando sugerencias…");
    load(query, name, key, currentVersion);
  }
  input.addEventListener("input", event => { if (!event.isComposing) update(); else close(); });
  input.addEventListener("compositionend", update);
  function resume() {
    if (!restoringFocus && panel.hidden && !pending && !repairController && canResume()) update();
  }
  input.addEventListener("focus", resume);
  input.addEventListener("click", resume);
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") { close(); return; }
    if (panel.hidden || !places.length) return;
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const next = activeIndex < 0 ? (event.key === "ArrowDown" ? 0 : places.length - 1)
        : (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + places.length) % places.length;
      activate(next);
    }
    if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      choose(activeIndex);
    }
  });
  input.addEventListener("blur", close);
  const listSize = new ResizeObserver(() => {
    scrollHint.hidden = list.scrollHeight <= list.clientHeight;
  });
  listSize.observe(list);
  document.addEventListener("pointerdown", event => {
    if (!event.target.closest(".search-entry")) close();
  });
  function restoreFocus() {
    restoringFocus = true;
    input.focus({ preventScroll: true });
    restoringFocus = false;
  }

  function showCorrections(query, results) {
    close();
    lastReply = { query: tidyCity(query), results, corrected: true, time: Date.now() };
    restoreFocus();
    render(lastReply);
  }

  function hasRecentCorrections(query) {
    return lastReply?.query === query && lastReply.corrected && Date.now() - lastReply.time < CITY_CACHE_TTL;
  }

  function correctionsFor(query, options) {
    if (hasRecentCorrections(tidyCity(query))) return lastReply.results;
    return recoverCities(query, options);
  }

  function clear() {
    close();
    lastReply = undefined;
    recentPrefixes.clear();
  }

  return { close, clear, restoreFocus, showCorrections, correctionsFor };
}
