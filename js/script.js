"use strict";

// 1. Guardamos los elementos que vamos a actualizar.
const form = document.querySelector("#search-form");
const cityInput = document.querySelector("#city");
const searchButton = document.querySelector("#search-button");
const clearButton = document.querySelector("#clear-search");
const statusMessage = document.querySelector("#status");
const resultSection = document.querySelector("#result");
const choicesSection = document.querySelector("#choices");
const cityOptions = document.querySelector("#city-options");
const otherPlaces = document.querySelector("#other-places");
const fallbackAlert = document.querySelector("#fallback-alert");
let activeRequest = null;
let requestNumber = 0;
let hasResult = false;
let confirmedValue = null;
let lastLocations = [];
let lastQuery = "";
let selectedLocationIndex = 0;

function setText(selector, text) {
  // textContent muestra datos como texto: no ejecuta etiquetas ni scripts externos.
  document.querySelector(selector).textContent = text;
}

function setBusy(busy) {
  searchButton.disabled = busy;
  form.setAttribute("aria-busy", String(busy));
  setText("#search-label", busy ? "Buscando…" : "Ver cielo");
  cityOptions.disabled = busy;
  otherPlaces.disabled = busy;
}

/** Alertas temáticas. Si la biblioteca no carga, queda un aviso accesible en la página. */
async function showNotice(title, text) {
  if (typeof Swal !== "undefined") {
    await Swal.fire({
      titleText: title, text,
      imageUrl: "assets/illustrations/nubecita.png", imageAlt: "Nubecita, el personaje blanco esponjoso", imageWidth: 68, imageHeight: 74,
      confirmButtonText: "Entendido", buttonsStyling: true,
      customClass: { popup: "sky-popup", confirmButton: "sky-confirm", container: "sky-backdrop" },
      returnFocus: false,
      showClass: { popup: "" }, hideClass: { popup: "" }
    });
  } else {
    fallbackAlert.textContent = title + ". " + text;
    fallbackAlert.hidden = false;
  }
}

async function showError(error) {
  if (error.code === "aborted") return;
  const titles = {
    input: "Nos falta una ciudad", "not-found": "Ese cielo se nos escondió", "not-city": "Busca por ciudad",
    network: "No logramos conectar", timeout: "El cielo se está tomando su tiempo",
    api: "Una nube en el camino", "rate-limit": "Vamos a darle un respiro",
    data: "Nos llegó un cielo incompleto", ambiguous: "¿Cuál de estos lugares buscas?"
  };
  const message = error.code === "rate-limit"
    ? "Open-Meteo recibió muchas consultas. Espera un momento antes de volver a intentarlo."
    : error instanceof WeatherError ? error.message : "Ocurrió un problema inesperado. Puedes intentarlo nuevamente.";
  statusMessage.textContent = hasResult ? "No se actualizó el clima. Se conserva tu consulta anterior." : "No se completó la consulta. Puedes volver a intentarlo.";
  const invalidQuery = ["input", "not-found", "not-city"].includes(error.code);
  cityInput.setAttribute("aria-invalid", String(invalidQuery));
  // Un registro breve ayuda a depurar sin guardar consultas ni datos personales.
  if (!invalidQuery) console.warn("Consulta del clima:", error.code || "unexpected");
  await showNotice(titles[error.code] || "Una nube en el camino", message);
  autocomplete.restoreFocus();
}

// 2. La temperatura, frase y paisaje se actualizan juntos, solo tras una respuesta válida.
function renderWeather(weather) {
  const mood = friendlyWeather(weather);
  setText("#place-name", weather.name);
  setText("#place-region", weather.region);
  setText("#temperature", formatTemperature(weather.temperatureCelsius));
  setText("#description", weather.description + ".");
  const conditionIcons = { clear: "wb_sunny", cloudy: "cloud", rain: "water_drop", storm: "thunderstorm", snow: "ac_unit", fog: "blur_on", unknown: "public" };
  setText("#condition-icon", !weather.isDay && weather.category === "clear" ? "nightlight" : conditionIcons[weather.category]);
  setText("#friendly-phrase", mood.phrase);
  setText("#feels-like", weather.apparentTemperature === null ? "No disponible" : formatTemperature(weather.apparentTemperature) + " °C");
  setText("#humidity", weather.humidity === null ? "No disponible" : Math.round(weather.humidity) + " %");
  setText("#wind", weather.windSpeed === null ? "No disponible" : Math.round(weather.windSpeed) + " km/h");
  const date = new Intl.DateTimeFormat("es-CO", {
    timeZone: weather.timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"
  }).format(new Date(weather.time * 1000));
  setText("#updated", "Datos del " + date + " · Hora local del lugar");
  setText("#scene-text", "Así se siente " + weather.name + ": " + weather.description.toLocaleLowerCase("es") + ".");
  document.body.dataset.weather = weather.category;
  document.body.dataset.period = weather.isDay ? "day" : "night";
  document.body.dataset.feel = mood.feel;
  document.body.dataset.heat = mood.heat;
  document.body.dataset.windy = String(mood.windy);
  document.body.dataset.code = String(weather.weatherCode);
  document.querySelector("#welcome").hidden = true;
  resultSection.hidden = false;
  hasResult = true;
  document.title = weather.name + ": " + formatTemperature(weather.temperatureCelsius) + " °C · A Cielo Abierto";
  statusMessage.textContent = "Consulta lista. " + weather.city + ": " + formatTemperature(weather.temperatureCelsius) + " °C. " + weather.description + ". " + mood.phrase;
  statusMessage.classList.add("sr-only");
}

function showCities(locations, selectedIndex = 0) {
  cityOptions.replaceChildren();
  locations.forEach((location, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    let label = locationLabel(location);
    const repeatedLabel = locations.some((other, otherIndex) => otherIndex !== index && locationLabel(other) === label);
    if (repeatedLabel) label += location.admin2 ? " · " + location.admin2 : " · " + location.latitude.toFixed(3) + ", " + location.longitude.toFixed(3);
    option.textContent = label;
    cityOptions.append(option);
  });
  cityOptions.value = String(selectedIndex);
  setText("#choices-title", "Encontramos " + locations.length + " lugares. ¿Buscabas otro?");
}

function toggleChoices(open) {
  choicesSection.hidden = !open;
  otherPlaces.setAttribute("aria-expanded", String(open));
  otherPlaces.textContent = open ? "Ocultar otras coincidencias" : "Ver otras coincidencias (" + lastLocations.length + ")";
}

/** Coordina búsqueda y selección. Cada consulta tiene un número para evitar resultados viejos. */
async function runSearch(query, location = null) {
  autocomplete.close();
  activeRequest?.abort();
  const thisRequest = ++requestNumber;
  activeRequest = new AbortController();
  const options = { signal: activeRequest.signal };
  fallbackAlert.hidden = true;
  statusMessage.classList.remove("sr-only");
  cityInput.removeAttribute("aria-invalid");
  const choosingLocation = location !== null;
  const selectedIndex = choosingLocation ? lastLocations.indexOf(location) : 0;
  if (!choosingLocation) {
    toggleChoices(false);
    otherPlaces.hidden = true;
    lastLocations = [];
  }
  setBusy(true);
  statusMessage.textContent = location ? "Estamos mirando el cielo…" : "Estamos buscando tu ciudad…";
  try {
    let city = query;
    if (!location) {
      city = validateCity(query);
      let places;
      try {
        places = await searchCities(city, options);
      } catch (error) {
        if (error.code !== "not-found" || thisRequest !== requestNumber) throw error;
        const corrections = await autocomplete.correctionsFor(city, options);
        if (thisRequest !== requestNumber) return;
        if (!corrections.length) throw error;
        statusMessage.textContent = "";
        autocomplete.showCorrections(city, corrections);
        return;
      }
      if (thisRequest !== requestNumber) return;
      lastLocations = places;
      lastQuery = city;
      location = places[0];
    }
    statusMessage.textContent = "Estamos mirando el cielo…";
    const weather = await getWeather(city, location, options);
    if (thisRequest === requestNumber) {
      renderWeather(weather);
      confirmedValue = cityInput.value;
      selectedLocationIndex = Math.max(0, selectedIndex);
      if (lastLocations.length > 1) {
        showCities(lastLocations, selectedLocationIndex);
        otherPlaces.hidden = false;
        // Con país o región explícitos, deja las demás ubicaciones a la vista.
        toggleChoices(choosingLocation ? !choicesSection.hidden : city.includes(","));
        setText("#choice-help", "Mostrando: " + weather.city + ". Puedes precisar más en el buscador.");
      }
    }
  } catch (error) {
    if (thisRequest === requestNumber && error.code !== "aborted") {
      // Liberamos el formulario antes de mostrar el aviso, también si tarda en cerrarse.
      setBusy(false);
      activeRequest = null;
      if (choosingLocation) cityOptions.value = String(selectedLocationIndex);
      await showError(error);
    }
  } finally {
    if (thisRequest === requestNumber) {
      activeRequest = null;
      setBusy(false);
    }
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  runSearch(cityInput.value);
});

/** Borra la consulta completa y cancela cualquier respuesta que todavía esté llegando. */
function clearSearch() {
  autocomplete.clear();
  activeRequest?.abort();
  activeRequest = null;
  requestNumber += 1;
  cityInput.value = "";
  cityInput.removeAttribute("aria-invalid");
  lastLocations = [];
  lastQuery = "";
  selectedLocationIndex = 0;
  hasResult = false;
  confirmedValue = null;
  cityOptions.replaceChildren();
  toggleChoices(false);
  otherPlaces.hidden = true;
  fallbackAlert.hidden = true;
  resultSection.hidden = true;
  document.querySelector("#welcome").hidden = false;
  setBusy(false);
  clearButton.disabled = true;
  Object.assign(document.body.dataset, { weather: "welcome", period: "day", feel: "mild", heat: "normal", windy: "false" });
  delete document.body.dataset.code;
  setText("#friendly-phrase", "¡Hola! Soy Nubecita. Dime tu ciudad y miramos el cielo juntas.");
  setText("#scene-text", "Nubecita está de pie en un prado, esperando tu ciudad.");
  document.title = "A Cielo Abierto · Clima con Nubecita";
  statusMessage.textContent = "Búsqueda borrada. Puedes escribir otra ciudad.";
  statusMessage.classList.add("sr-only");
  cityInput.focus({ preventScroll: true });
}
clearButton.addEventListener("click", clearSearch);

// Editar la ciudad cancela la consulta anterior: no se muestra después por accidente.
cityInput.addEventListener("input", () => {
  confirmedValue = null;
  clearButton.disabled = cityInput.value.length === 0;
  activeRequest?.abort();
  activeRequest = null;
  requestNumber += 1;
  setBusy(false);
  toggleChoices(false);
  otherPlaces.hidden = true;
  lastLocations = [];
  fallbackAlert.hidden = true;
  cityInput.removeAttribute("aria-invalid");
  statusMessage.textContent = hasResult ? "El resultado anterior sigue visible. Consulta tu nueva ciudad cuando quieras." : "";
  statusMessage.classList.remove("sr-only");
});

otherPlaces.addEventListener("click", () => {
  const open = choicesSection.hidden;
  toggleChoices(open);
  if (open) cityOptions.focus({ preventScroll: true });
});
cityOptions.addEventListener("change", () => {
  const location = lastLocations[Number(cityOptions.value)];
  if (location) runSearch(lastQuery, location);
});

// Al elegir una sugerencia reutilizamos sus coordenadas y evitamos buscarla otra vez.
const autocomplete = setupCityAutocomplete(cityInput, (location, alternatives) => {
  clearButton.disabled = false;
  lastLocations = alternatives;
  lastQuery = cityInput.value;
  runSearch(lastQuery, location);
}, () => !activeRequest && cityInput.value !== confirmedValue);

// 3. Movimiento opcional. No guardamos preferencias ni búsquedas en el navegador.
const motionButton = document.querySelector("#motion");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let greetingTimer;
function updateMotion(paused) {
  // Pausar durante un saludo también retira su corazón; nunca queda congelado.
  if (paused) finishGreeting();
  document.body.classList.toggle("motion-paused", paused);
  motionButton.setAttribute("aria-pressed", String(paused));
  motionButton.disabled = reducedMotion.matches;
  motionButton.setAttribute("aria-label", reducedMotion.matches ? "Animaciones pausadas por tu preferencia de movimiento reducido" : paused ? "Reanudar animaciones" : "Pausar animaciones");
  setText("#motion-icon", paused ? "play_arrow" : "pause");
  setText("#motion-label", paused ? "Reanudar" : "Pausar");
}
updateMotion(reducedMotion.matches);
motionButton.addEventListener("click", () => updateMotion(!document.body.classList.contains("motion-paused")));
reducedMotion.addEventListener("change", event => updateMotion(event.matches));
document.querySelector("#about").addEventListener("click", async () => {
  await showNotice("Un poquito de compañía", "Soy Nubecita, tu compañía esponjosa. Te espero en este prado: el cielo, mi paraguas y mi bufanda cambian con el clima de tu ciudad. Open-Meteo nos presta los datos y yo pongo mi outfit. Las frases son sugerencias cotidianas y las condiciones provienen de modelos meteorológicos.");
  document.querySelector("#about").focus();
});

// 4. Un saludo breve. El botón también funciona con Enter y la barra espaciadora.
const characterButton = document.querySelector("#greet-nubecita");
const scene = document.querySelector(".scene");
const sceneStage = document.querySelector(".scene-stage");
const speech = document.querySelector(".speech");
const landscape = document.querySelector(".landscape");
function finishGreeting() {
  window.clearTimeout(greetingTimer);
  greetingTimer = undefined;
  document.querySelector(".landscape").classList.remove("is-greeting");
  setText("#greeting-status", "");
}
function greetNubecita() {
  if (greetingTimer) return;
  landscape.classList.add("is-greeting");
  setText("#greeting-status", "Nubecita te saluda con cariño.");
  // En pausa o con movimiento reducido, el cariño se muestra quieto y se retira igual.
  const quiet = reducedMotion.matches || document.body.classList.contains("motion-paused");
  greetingTimer = window.setTimeout(finishGreeting, quiet ? 1600 : 1300);
}
characterButton.addEventListener("click", greetNubecita);
characterButton.addEventListener("pointerenter", event => {
  if (event.pointerType === "mouse") greetNubecita();
});

// El SVG se ajusta sin deformarse; calculamos su escala para situar el botón
// exactamente sobre Nubecita, incluso al cambiar de tamaño o girar el móvil.
function positionCharacterButton() {
  const stageStyle = getComputedStyle(sceneStage);
  const speechFlow = stageStyle.getPropertyValue("--speech-flow").trim();
  if (speechFlow !== "linked") sceneStage.style.removeProperty("--speech-extra-bottom");
  if (stageStyle.getPropertyValue("--scene-fit").trim() === "viewport") {
    const stageTop = sceneStage.getBoundingClientRect().top + window.scrollY;
    const speechHeight = speechFlow === "separate" ? speech.offsetHeight : 0;
    const limit = parseFloat(stageStyle.getPropertyValue("--scene-height-limit")) || 320;
    const remaining = document.documentElement.clientHeight - stageTop - speechHeight - 8;
    const sceneHeight = Math.max(120, Math.min(limit, Math.floor(remaining)));
    sceneStage.style.setProperty("--portrait-scene-height", sceneHeight + "px");
  } else {
    sceneStage.style.removeProperty("--portrait-scene-height");
  }
  const stageRect = sceneStage.getBoundingClientRect();
  const sceneRect = scene.getBoundingClientRect();
  const { width, height } = sceneRect;
  const scale = Math.min(width / 860, height / 620);
  const left = sceneRect.left - stageRect.left;
  const top = sceneRect.top - stageRect.top + (height - 620 * scale) / 2;
  Object.assign(characterButton.style, {
    left: (left + 298 * scale) + "px",
    top: (top + 203 * scale) + "px",
    width: (302 * scale) + "px",
    height: (315 * scale) + "px"
  });
  // El bocadillo nace a un lado de su cara; queda por debajo del sol y las nubes.
  if (speechFlow === "separate") {
    ["left", "top", "width"].forEach(property => speech.style.removeProperty(property));
    return;
  }
  const stageWidth = sceneStage.clientWidth;
  const minimum = parseFloat(stageStyle.getPropertyValue("--speech-min-width")) || 122;
  if (speechFlow === "linked") {
    // Alineamos la colita del diálogo con la boca, por debajo del cielo y el paraguas.
    const endInset = parseFloat(stageStyle.getPropertyValue("--speech-end-inset")) || 2;
    const anchorX = parseFloat(stageStyle.getPropertyValue("--speech-anchor-x")) || 600;
    const startY = parseFloat(stageStyle.getPropertyValue("--speech-start-y")) || 260;
    const anchor = left + anchorX * scale;
    const mouth = top + 322 * scale;
    const preferredWidth = Math.max(minimum, Math.min(205, 250 * scale));
    speech.style.left = anchor + "px";
    speech.style.width = Math.max(0, Math.min(stageWidth - anchor - endInset, preferredWidth)) + "px";
    const bubbleHeight = speech.offsetHeight;
    const bubbleTop = Math.max(top + startY * scale, Math.min(mouth - bubbleHeight * .42, top + 620 * scale - bubbleHeight));
    const tipY = Math.max(0, Math.min(bubbleHeight, mouth - bubbleTop));
    // La punta puede inclinarse hacia la boca sin soltar su base del borde del globo.
    const joinY = Math.max(7, Math.min(bubbleHeight - 19, tipY - 6));
    speech.style.top = bubbleTop + "px";
    speech.style.setProperty("--speech-tip-y", tipY + "px");
    speech.style.setProperty("--speech-join-y", joinY + "px");
    // Si la frase sobresale del prado en una pantalla estrecha, deja sitio antes del pie.
    const drawingBottom = sceneRect.bottom - stageRect.top;
    const extra = Math.max(0, Math.ceil(bubbleTop + bubbleHeight - drawingBottom));
    sceneStage.style.setProperty("--speech-extra-bottom", extra + "px");
    return;
  }
  const bubbleWidth = Math.min(stageWidth - 2, Math.max(minimum, Math.min(205, 242 * scale)));
  const bubbleLeft = Math.max(0, Math.min(stageWidth - bubbleWidth - 2, left + 600 * scale));
  Object.assign(speech.style, {
    left: bubbleLeft + "px",
    top: (top + 222 * scale) + "px",
    width: bubbleWidth + "px"
  });
}
const sceneObserver = new ResizeObserver(positionCharacterButton);
[scene, sceneStage, speech, document.querySelector(".site-header"), document.querySelector(".search-area"),
  document.querySelector(".weather-copy")].forEach(element => sceneObserver.observe(element));
window.addEventListener("resize", positionCharacterButton);
positionCharacterButton();

// Cada adorno apoya su propia base en la curva de la colina.
const backgroundHill = document.querySelector(".ambient-hills");
const groundDetails = document.querySelectorAll(".ambient-ground");
function positionGroundDetails() {
  const hillMatrix = backgroundHill.getScreenCTM();
  if (!hillMatrix) return;
  const length = backgroundHill.getTotalLength();
  const inverseHill = hillMatrix.inverse();
  const weather = document.body.dataset.weather;
  // Las flores conservan su punto de apoyo. La nieve ocupa una base ancha;
  // las ondas necesitan que todo su borde superior quede sobre el terreno.
  const supports = weather === "snow"
    ? [[17, 104], [38, 104], [60, 104], [82, 104], [102, 104]]
    : ["rain", "storm"].includes(weather)
      ? [[22, 103], [36, 96], [60, 95], [84, 96], [98, 103]]
      : [[46, 105]];
  function surfaceY(screenX) {
    const hillX = new DOMPoint(screenX, 0).matrixTransform(inverseHill).x;
    let lower = 0;
    let upper = 0;
    // Recorremos solo hasta encontrar ese punto en el borde superior.
    while (upper < length && backgroundHill.getPointAtLength(upper).x < hillX) {
      lower = upper;
      upper = Math.min(length, upper + length / 32);
    }
    for (let step = 0; step < 14; step += 1) {
      const middle = (lower + upper) / 2;
      if (backgroundHill.getPointAtLength(middle).x < hillX) lower = middle;
      else upper = middle;
    }
    return backgroundHill.getPointAtLength((lower + upper) / 2).matrixTransform(hillMatrix).y;
  }
  groundDetails.forEach(detail => {
    const matrix = detail.getScreenCTM();
    const requiredDrop = Math.max(...supports.map(([x, y]) => {
      const point = new DOMPoint(x, y).matrixTransform(matrix);
      return surfaceY(point.x) + 3 - point.y;
    }));
    const currentBottom = Number.parseFloat(getComputedStyle(detail).bottom) || 0;
    // Toda la base entra al menos tres píxeles en el suelo, sin un borde flotante.
    detail.style.bottom = (currentBottom - requiredDrop) + "px";
  });
}
const groundObserver = new ResizeObserver(positionGroundDetails);
groundObserver.observe(document.querySelector(".page-atmosphere"));
groundDetails.forEach(detail => groundObserver.observe(detail));
// Cambiar de clima también cambia la forma del adorno, aunque no haya un resize.
new MutationObserver(positionGroundDetails).observe(document.body, {
  attributes: true, attributeFilter: ["data-weather", "data-period"]
});
positionGroundDetails();
