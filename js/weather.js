"use strict";

// Este archivo solo trabaja con datos. No cambia elementos de la página.
const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
// GeoNames distingue los núcleos poblados y capitales de los barrios (PPLX).
const CITY_FEATURE_CODES = new Set(["PPL", "PPLC", "PPLCD", "PPLG", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5"]);
const CITY_ALIASES = new Map([["cdmx", "Ciudad de México"]]);
const CITY_ONLY_MESSAGE = "Si buscas un barrio, escribe la ciudad a la que pertenece. Por ejemplo, Medellín, Colombia.";
const CITY_CACHE_TTL = 60 * 60 * 1000;
const WEATHER_CACHE_TTL = 5 * 60 * 1000;
const geocodingCache = createTimedCache(CITY_CACHE_TTL, 24);
const weatherCache = createTimedCache(WEATHER_CACHE_TTL, 24);

class WeatherError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WeatherError";
    this.code = code;
  }
}

// Cada entrada vence por separado. Si se llena el caché, sale la menos usada.
function createTimedCache(ttl, limit) {
  const entries = new Map();
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return;
      entries.delete(key);
      if (Date.now() >= entry.expiresAt) return;
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, { value, expiresAt: Date.now() + ttl });
      if (entries.size > limit) entries.delete(entries.keys().next().value);
    }
  };
}

function checkCancellation(signal) {
  if (signal?.aborted) throw new WeatherError("aborted", "Consulta cancelada.");
}

function tidyCity(value) {
  return value.normalize("NFC").replace(/[;，、]/g, ",").replace(/[‘’]/g, "'")
    .replace(/[‐‑–—]/g, "-").trim().replace(/\s+/g, " ");
}

/** Limpia espacios y acepta letras de distintos idiomas, tildes y nombres compuestos. */
function validateCity(value) {
  if (typeof value !== "string") {
    throw new WeatherError("input", "Escribe el nombre de una ciudad para empezar.");
  }
  const city = tidyCity(value);
  const parts = city.split(",").map(part => part.trim());
  if (city.endsWith(",") && parts[0].length >= 2) {
    throw new WeatherError("input", "Después de la coma, escribe el país o la región; o quítala para buscar solo la ciudad.");
  }
  const allowedCharacters = /^[\p{L}\p{M}\p{N}\s.,'\-]+$/u;
  if (city.length < 2 || value.length > 100 || !allowedCharacters.test(city) ||
      parts.length > 3 || parts.some(part => !/\p{L}/u.test(part)) || parts[0].length < 2) {
    throw new WeatherError("input", "Usa un nombre de 2 a 100 caracteres, como Barranquilla, Colombia. Puedes incluir tildes, espacios, guiones y apóstrofos.");
  }
  return city;
}

function normalizeName(value) {
  return tidyCity(String(value)).normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
}

function cityName(value) {
  return CITY_ALIASES.get(normalizeName(value)) || value;
}

// No suponemos que todos los lugares incluyan departamento o país.
function locationLabel(location) {
  const names = [location.name, location.admin1, location.country].filter(name => typeof name === "string" && name.trim());
  return names.filter((name, index) => names.findIndex(other => normalizeName(other) === normalizeName(name)) === index).join(", ");
}

/**
 * Pide JSON y distingue red, HTTP, respuesta inválida, cancelación y tiempo de espera.
 * El temporizador cubre también la lectura del cuerpo de la respuesta.
 * fetchImpl y timeoutMs permiten simular errores en las pruebas sin depender de Internet.
 */
async function requestJSON(url, options = {}) {
  const { signal, timeoutMs = 12000, fetchImpl = fetch } = options;
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    if (controller.signal.aborted) throw new WeatherError("aborted", "Consulta cancelada.");
    const response = await fetchImpl(url, {
      signal: controller.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" }
    });
    if (!response.ok) {
      const code = response.status === 429 ? "rate-limit" : "api";
      throw new WeatherError(code, "El servicio meteorológico no pudo completar la consulta.");
    }
    let data;
    try {
      data = await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw error;
      throw new WeatherError("data", "El servicio devolvió una respuesta que no pudimos leer.");
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new WeatherError("data", "La respuesta del servicio tiene un formato inesperado.");
    }
    if (data.error) throw new WeatherError("api", "El servicio no pudo procesar la solicitud.");
    return data;
  } catch (error) {
    if (signal?.aborted) throw new WeatherError("aborted", "Consulta cancelada.");
    if (timedOut) throw new WeatherError("timeout", "El cielo se está tomando su tiempo. Intenta nuevamente en un momento.");
    if (error instanceof WeatherError) throw error;
    throw new WeatherError("network", "No pudimos conectar con Open-Meteo. Revisa tu conexión e inténtalo otra vez.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

function validCoordinates(location) {
  return location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude) &&
    Math.abs(location.latitude) <= 90 && Math.abs(location.longitude) <= 180;
}

function isCity(location) {
  return CITY_FEATURE_CODES.has(location.feature_code);
}

// El autocompletado lee los mismos candidatos que usa la búsqueda final.
function cachedCityCandidates(name) {
  return geocodingCache.get(normalizeName(cityName(name)))?.cities;
}

/** Comparte la petición y la revisión de datos entre búsqueda y autocompletado. */
async function geocodeCities(query, options = {}) {
  checkCancellation(options.signal);
  const [typedCity, qualifier] = query.split(",").map(part => part.trim());
  const city = cityName(typedCity);
  const name = [city, qualifier].filter(Boolean).join(", ");
  const key = normalizeName(name);
  const cached = geocodingCache.get(key);
  if (cached) return cached;
  const url = new URL(GEOCODING_URL);
  // Pide más candidatos para que los lugares descartados no ocupen el cupo de ciudades.
  url.search = new URLSearchParams({ name, count: "100", language: "es", format: "json" });
  const data = await requestJSON(url, options);
  if (data.results !== undefined && !Array.isArray(data.results)) {
    throw new WeatherError("data", "La lista de ciudades tiene un formato inesperado.");
  }
  const locations = data.results || [];
  if (locations.some(location => !validCoordinates(location) || typeof location.name !== "string" || !location.name.trim() || location.name.length > 160 ||
      [location.admin1, location.admin2, location.country, location.country_code].some(name => name !== undefined && (typeof name !== "string" || name.length > 160)))) {
    throw new WeatherError("data", "La información de las ciudades llegó incompleta.");
  }
  const normalizedCity = normalizeName(city);
  const result = {
    cities: locations.filter(isCity),
    matchesOtherPlace: locations.some(location => typeof location.feature_code === "string" &&
      !isCity(location) && normalizeName(location.name) === normalizedCity)
  };
  checkCancellation(options.signal);
  if (result.cities.length) geocodingCache.set(key, result);
  return result;
}

/** Filtra datos ya recibidos mientras se escribe, sin esperar otra petición. */
function filterCitySuggestions(value, candidates, matchCity = false) {
  const [name, region, country] = value.split(",").map(normalizeName);
  const city = normalizeName(cityName(name));
  // El proveedor exige calificadores completos. Aquí filtramos también «Col» o «Atl».
  const startsWith = (prefix, names) => !prefix || names.some(name => name && normalizeName(name).startsWith(prefix));
  const locations = candidates.filter(place =>
    (!matchCity || normalizeName(place.name).startsWith(city)) &&
    startsWith(region, [place.admin1, place.country, place.country_code]) &&
    startsWith(country, [place.country, place.country_code]));
  // Nombres exactos primero, sin retirar las demás coincidencias del autocompletado.
  const exact = place => normalizeName(place.name) === city;
  return locations.sort((a, b) => Number(exact(b)) - Number(exact(a))).slice(0, 8);
}

// Acepta una letra de más, de menos, sustituida o un intercambio de dos vecinas.
function oneLetterApart(first, second) {
  if (Math.abs(first.length - second.length) > 1) return false;
  let index = 0;
  while (index < first.length && first[index] === second[index]) index++;
  if (first.length < second.length) return first.slice(index) === second.slice(index + 1);
  if (first.length > second.length) return first.slice(index + 1) === second.slice(index);
  return first.slice(index + 1) === second.slice(index + 1) ||
    (first[index] === second[index + 1] && first[index + 1] === second[index] &&
      first.slice(index + 2) === second.slice(index + 2));
}

/** Encuentra alternativas comprobables. La persona siempre confirma el lugar. */
async function recoverCities(value, options = {}) {
  const [name, region, country] = validateCity(value).split(",").map(normalizeName);
  const city = normalizeName(cityName(name));
  const words = city.split(" ");
  if (city.length < 3 || (!region && words.length === 1 && city.length < 5)) return [];
  // Busca primero con la parte reconocible. Amplía el prefijo si hace falta.
  const start = words[0].slice(0, Math.min(7, Math.max(3, Math.floor(words[0].length / 2))));
  const likelyPrefix = words.length > 1 && words[0].length >= 3 ? words[0] : start;
  const prefixes = new Set(region ? [city, start, city.slice(0, 3)] : [likelyPrefix, city.slice(0, 3)]);
  const matchesQualifier = (typed, names, minPrefix = 1) => !typed || names.some(label => {
    if (!label) return false;
    const name = normalizeName(label);
    return name === typed || (typed.length >= minPrefix && name.startsWith(typed)) ||
      (typed.length >= 5 && oneLetterApart(typed, name));
  });

  for (const prefix of prefixes) {
    const { cities } = await geocodeCities(prefix, options);
    const candidates = cities.filter(place => {
      const name = normalizeName(place.name);
      const countries = [place.country, place.country_code];
      const qualifiers = [place.admin1, ...countries];
      if (!region && city.startsWith(name + " ")) {
        // Ciudad y país pegados por un espacio. Comprueba el país real del resultado.
        return matchesQualifier(city.slice(name.length + 1), qualifiers, 3);
      }
      const cityMatches = name === city || (region && name.startsWith(city)) ||
        (city.length >= 5 && oneLetterApart(city, name));
      return cityMatches && matchesQualifier(region, country ? [place.admin1] : qualifiers) &&
        matchesQualifier(country, countries);
    });
    if (candidates.length) return candidates.slice(0, 8);
  }
  return [];
}

/** Devuelve hasta ocho lugares posibles. La interfaz deja que la persona elija. */
async function searchCities(value, options = {}) {
  const city = validateCity(value);
  const parts = city.split(",").map(part => part.trim());
  // Open-Meteo entiende ciudad + país o región. Un tercer dato se comprueba abajo.
  const { cities, matchesOtherPlace } = await geocodeCities(parts.slice(0, 2).join(", "), options);
  let locations = cities;
  if (parts.length === 3) {
    const country = normalizeName(parts[2]);
    locations = locations.filter(location => [location.country, location.country_code].some(name => name && normalizeName(name) === country));
  }
  if (!locations.length) {
    if (!cities.length && matchesOtherPlace) throw new WeatherError("not-city", CITY_ONLY_MESSAGE);
    throw new WeatherError("not-found", "No encontramos ese lugar. Revisa el nombre o prueba usando una coma entre ciudad y país: Barranquilla, Colombia.");
  }
  // Si hay nombres exactos, evita mezclar ciudades cuyo nombre solo empieza igual.
  const exactName = normalizeName(cityName(parts[0]));
  const exactMatches = locations.filter(location => normalizeName(location.name) === exactName);
  if (exactMatches.length) locations = exactMatches;
  return locations.slice(0, 8);
}

/** Traduce los códigos WMO. Un código nuevo nunca se confunde con cielo despejado. */
function describeWeather(code) {
  const descriptions = {
    0: "Cielo despejado", 1: "Mayormente despejado", 2: "Parcialmente nublado", 3: "Cielo nublado",
    45: "Niebla", 48: "Niebla con escarcha",
    51: "Llovizna ligera", 53: "Llovizna moderada", 55: "Llovizna intensa",
    56: "Llovizna helada ligera", 57: "Llovizna helada intensa",
    61: "Lluvia ligera", 63: "Lluvia moderada", 65: "Lluvia intensa",
    66: "Lluvia helada ligera", 67: "Lluvia helada intensa",
    71: "Nieve ligera", 73: "Nieve moderada", 75: "Nieve intensa", 77: "Granos de nieve",
    80: "Chubascos ligeros", 81: "Chubascos moderados", 82: "Chubascos intensos",
    85: "Chubascos de nieve ligeros", 86: "Chubascos de nieve intensos",
    95: "Tormenta", 96: "Tormenta con granizo ligero", 97: "Tormenta intensa", 99: "Tormenta con granizo intenso"
  };
  let category = "unknown";
  if ([0, 1].includes(code)) category = "clear";
  if ([2, 3].includes(code)) category = "cloudy";
  if ([45, 48].includes(code)) category = "fog";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) category = "rain";
  if ([71, 73, 75, 77, 85, 86].includes(code)) category = "snow";
  if ([95, 96, 97, 99].includes(code)) category = "storm";
  return { description: descriptions[code] || "Estado del cielo no disponible", category };
}

/**
 * Obtiene el clima actual y devuelve un objeto fácil de mostrar o convertir a JSON.
 * @param {string} city Nombre de búsqueda si aún no se eligió un lugar.
 * @param {object|null} location Lugar ya elegido; evita repetir la geocodificación.
 * @param {object} options signal, timeoutMs y fetchImpl (estos dos últimos sirven para pruebas).
 * @returns {Promise<object>} city, temperatureCelsius, description, weatherCode, category,
 * isDay, humidity, windSpeed, apparentTemperature, time y timeZone.
 * @throws {WeatherError} input, not-found, not-city, api, rate-limit, network, timeout,
 * data o aborted. La interfaz traduce estos errores a avisos amigables.
 * @example
 * // La interfaz muestra la primera coincidencia y permite cambiarla:
 * const places = await searchCities("Barranquilla, Colombia");
 * const weather = await getWeather("Barranquilla, Colombia", places[0]);
 * console.log(weather.temperatureCelsius); // número recibido de la API, en °C
 */
async function getWeather(city, location = null, options = {}) {
  checkCancellation(options.signal);
  if (!location) {
    const places = await searchCities(city, options);
    location = places[0];
  }
  // Si ya elegimos un lugar, su etiqueta puede contener números u otra puntuación.
  if (!validCoordinates(location) || typeof location.name !== "string") {
    throw new WeatherError("data", "No recibimos coordenadas válidas para ese lugar.");
  }
  if (!isCity(location)) throw new WeatherError("not-city", CITY_ONLY_MESSAGE);
  const conditions = await getCurrentConditions(location, options);
  return {
    city: locationLabel(location), name: location.name,
    region: locationLabel({ name: location.admin1, country: location.country }),
    ...conditions
  };
}

async function getCurrentConditions(location, options) {
  checkCancellation(options.signal);
  // Los homónimos se guardan por sus coordenadas, no por el nombre que comparten.
  const key = location.latitude + "," + location.longitude;
  const cached = weatherCache.get(key);
  if (cached) return cached;
  const url = new URL(WEATHER_URL);
  url.search = new URLSearchParams({
    latitude: String(location.latitude), longitude: String(location.longitude),
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m",
    temperature_unit: "celsius", wind_speed_unit: "kmh", timezone: "auto", timeformat: "unixtime"
  });
  const data = await requestJSON(url, options);
  const current = data.current;
  if (!current || !Number.isFinite(current.temperature_2m) || !Number.isInteger(current.weather_code) ||
      ![0, 1].includes(current.is_day) || !Number.isFinite(current.time) || current.time <= 0 ||
      data.current_units?.temperature_2m !== "°C" || typeof data.timezone !== "string") {
    throw new WeatherError("data", "Los datos del clima llegaron incompletos. Intenta consultarlos otra vez.");
  }
  try {
    new Intl.DateTimeFormat("es-CO", { timeZone: data.timezone }).format(new Date(current.time * 1000));
  } catch {
    throw new WeatherError("data", "La fecha o zona horaria recibida no es válida.");
  }
  const optionalNumber = (value, minimum, maximum) => Number.isFinite(value) && value >= minimum && value <= maximum ? value : null;
  const conditions = {
    temperatureCelsius: current.temperature_2m,
    ...describeWeather(current.weather_code), weatherCode: current.weather_code, isDay: current.is_day === 1,
    humidity: optionalNumber(current.relative_humidity_2m, 0, 100),
    windSpeed: optionalNumber(current.wind_speed_10m, 0, 500),
    apparentTemperature: optionalNumber(current.apparent_temperature, -150, 100),
    time: current.time, timeZone: data.timezone
  };
  checkCancellation(options.signal);
  weatherCache.set(key, conditions);
  return conditions;
}

// Son reglas de la experiencia, no umbrales de alerta meteorológica oficial.
function friendlyWeather(weather, random = Math.random) {
  const { category, temperatureCelsius: temperature, isDay } = weather;
  const feel = temperature >= 30 ? "hot" : temperature < 16 ? "cold" : "mild";
  const heat = temperature >= 35 ? "intense" : "normal";
  const windy = Number.isFinite(weather.windSpeed) && weather.windSpeed >= 30;
  let phrases;
  // Nubecita habla en primera persona. El tiempo adverso tiene prioridad sobre el paseo.
  if (category === "storm") {
    phrases = ["Con este cielo, prefiero un plan a resguardo. Esperemos a que pase la tormenta.", "Hoy el cielo viene con carácter. Yo busco un lugar cubierto; cuídate tú también."];
  } else if (category === "snow") {
    phrases = ["¡Copitos! Ya me puse mi bufanda. Abrígate y vamos con pasitos cortos.", "El prado se viste de blanco. Yo ya estoy abrigadito; recuerda tu abrigo y camina con cuidado."];
  } else if ([56, 57, 66, 67].includes(weather.weatherCode)) {
    phrases = ["Estas gotas vienen heladas. Abrígate y ve despacito: el suelo puede resbalar.", "Lluvia helada a la vista. Yo llevo paraguas; tú abrígate y camina con calma."];
  } else if (category === "rain") {
    phrases = feel === "hot"
      ? ["Aunque llueva, hace calor. Yo llevo agua y paraguas; busca también un rincón fresquito.", "Las gotas no se llevaron el calor. Paraguas a mano y un poco de agua para ti."]
      : ["Yo pongo el paraguas; tú eliges el camino. ¡Que la lluvia no nos tome por sorpresa!", "Hoy las gotas ponen la música. Yo ya abrí mi paraguas; recuerda llevar el tuyo.", "Un día de lluvia invita a bajar el ritmo. Si sales conmigo, no olvides el paraguas."];
  } else if (category === "fog") {
    phrases = ["Hoy veo todo entre algodones. Vamos despacito: hay poca visibilidad.", "Las nubes bajaron a saludar. Yo voy sin prisa; mira bien el camino."];
  } else if (category === "unknown") {
    phrases = ["Sé la temperatura, pero no todos los detalles del cielo. ¿Miramos por la ventana?"];
  } else if (heat === "intense") {
    phrases = !isDay
      ? ["La noche sigue muy cálida. Yo busco un rincón fresco; ten agua a mano.", "La luna llegó y el calor se quedó. Yo bajo el ritmo y me mantengo hidratado."]
      : category === "cloudy"
        ? ["Aunque esté nublado, hace muchísimo calor. Yo llevo agua y busco un rincón fresco.", "Estas nubes no quitan el calor. Agua, ropa fresca y un descanso para ti."]
        : ["¡Uf, cuánto calor! Yo me quedo bajo mi sombrilla. Agua y sombra también para ti.", "Hoy mi mejor plan es la sombra. Lleva agua y busca un lugar fresquito."];
  } else if (feel === "hot") {
    phrases = !isDay
      ? ["La noche sigue cálida. Yo busco un rincón fresco y un poco de agua para descansar.", "La luna ya salió, pero el calor se quedó. Ten agua cerca y ponte cómoda."]
      : category === "cloudy"
        ? ["Aunque esté nublado, hace calor. Yo llevo agua y busco un rincón fresco.", "Con estas nubes también hace calor. Ropa fresca y agua para acompañar el día."]
        : ["Hace bastante calor: yo llevo agua. Hidrátate bien y busca la sombra.", "El sol está haciendo de las suyas. Agua, ropa fresca y un descanso a la sombra.", "Yo ya tengo mis gafas de sol. Lleva agua y busca un rincón fresquito."];
  } else if (feel === "cold") {
    phrases = isDay
      ? ["Ya me puse mi bufanda. Hoy salimos bien abrigaditos y sin prisa.", "¡Qué fresquito! Yo llevo una capa extra; recuerda abrigarte tú también."]
      : ["Ya me puse mi bufanda. La noche está fresquita: abrígate y descansa a gusto.", "Una noche fría pide abrigo. Yo ya estoy listo para un ratito de calma."];
  } else if (windy) {
    phrases = ["¡Se mueve mi arbolito! Hoy sopla bastante: lleva una capa ligera y ve con calma.", "La brisa viene con ganas de jugar. Yo sujeto mis cosas; cuida las tuyas al salir."];
  } else if (!isDay) {
    phrases = category === "clear"
      ? ["La luna ya salió a acompañarnos. Yo bajo el ritmo; disfruta un ratito de calma.", "Un cielo tranquilo para cerrar el día. Yo me quedo mirando la luna un momento."]
      : ["Las nubes también se quedan de noche. Yo me preparo para un descanso tranquilo.", "El cielo guarda sus estrellas esta noche. Descansa a tu ritmo, yo te acompaño."];
  } else if (category === "cloudy") {
    phrases = ["El sol juega a las escondidas. Yo salgo a estirar las patitas un ratito.", "Unas nubes y tiempo para ti. Yo propongo un paseo tranquilo, sin afán."];
  } else {
    phrases = ["¡Qué rico está el día! Yo ya estoy listo para un paseo.", "El cielo se ve de buen humor. ¿Salimos a tomar un poquito de aire fresco?", "Un cielo abierto y un día por descubrir. Yo te acompaño, a tu ritmo."];
  }
  const index = Math.min(phrases.length - 1, Math.max(0, Math.floor(random() * phrases.length)));
  return { phrase: phrases[index], feel, heat, windy };
}

function formatTemperature(value) {
  return new Intl.NumberFormat("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
}
