// Pruebas de datos con la herramienta de pruebas incluida en Node.js.
// Las respuestas simuladas hacen que los resultados no dependan del clima real.
const { beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../js/weather.js"), "utf8");
let api;
let now;

beforeEach(() => {
  now = Date.now();
  class TestDate extends Date {
    static now() { return now; }
  }
  const context = vm.createContext({ URL, URLSearchParams, AbortController, setTimeout, clearTimeout, Intl, console, fetch, Date: TestDate });
  vm.runInContext(source + "\nglobalThis.api = { validateCity, locationLabel, geocodeCities, searchCities, filterCitySuggestions, recoverCities, getWeather, describeWeather, friendlyWeather, formatTemperature, requestJSON, createTimedCache };", context);
  api = context.api;
});
const place = { name: "Barranquilla", admin1: "Atlántico", country: "Colombia", feature_code: "PPLA", latitude: 10.96854, longitude: -74.78132 };
const sample = () => ({ current_units: { temperature_2m: "°C" }, timezone: "America/Bogota", current: {
  temperature_2m: 33.9, weather_code: 0, is_day: 1, time: 1797336000,
  apparent_temperature: 36.2, relative_humidity_2m: 72, wind_speed_10m: 14
} });
const response = data => ({ ok: true, status: 200, json: async () => data });
const codeIs = code => error => error.code === code;
const fetchWeather = data => ({ fetchImpl: async () => response(data) });

test("autocompleta ciudades similares sin descartar prefijos si hay un nombre exacto", () => {
  const results = api.filterCitySuggestions("York", [{ ...place, name: "Yorkshire" }, { ...place, name: "York" }]);
  assert.equal(results.length, 2);
  assert.equal(results[0].name, "York");
});
test("autocompleta país o región parciales sin tildes y admite tres partes", () => {
  const candidates = [place, { ...place, admin1: "Antioquia" }, { ...place, country: "México", admin1: "Yucatán" }];
  assert.equal(api.filterCitySuggestions("Barranquilla, C", candidates).length, 2);
  assert.equal(api.filterCitySuggestions("Barranquilla, atL", candidates).length, 1);
  assert.equal(api.filterCitySuggestions("Barranquilla, Atlantico, co", candidates).length, 1);
  assert.equal(api.filterCitySuggestions("Barranquilla, Perú", candidates).length, 0);
});
test("al precisar un prefijo filtra en memoria y limita la lista a ocho", () => {
  const candidates = [...Array.from({ length: 15 }, () => place), { ...place, name: "Barrancabermeja" }];
  assert.equal(api.filterCitySuggestions("Barran", candidates).length, 8);
  const matches = api.filterCitySuggestions("Barranc", candidates, true);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].name, "Barrancabermeja");
});
test("aviso de coma explicativo sin confundir ciudades con nombres compuestos", async () => {
  assert.equal(api.validateCity("Ciudad del Carmen"), "Ciudad del Carmen");
  assert.throws(() => api.validateCity("Barranquilla,"), error => error.code === "input" && /Después de la coma/.test(error.message));
  const message = "No encontramos ese lugar. Revisa el nombre o prueba usando una coma entre ciudad y país: Barranquilla, Colombia.";
  for (const city of ["Barranquilla Colombia", "Barranquilla, Colombia"]) {
    await assert.rejects(api.searchCities(city, fetchWeather({})), error => error.code === "not-found" && error.message === message);
  }
});

test("recupera letras omitidas, repetidas, cambiadas o invertidas y verifica el país", async () => {
  const alternatives = [place, { ...place, country: "México" }, { ...place, name: "Barrancabermeja" }];
  const options = { fetchImpl: async url => {
    const name = url.searchParams.get("name");
    return response({ results: alternatives.filter(place => place.name.toLowerCase().startsWith(name)) });
  } };
  for (const query of ["Baranquilla, Colombia", "Barranqquilla, Colombia", "Barrxnquilla, Colombia", "Barranuqilla, Colombia"]) {
    const results = await api.recoverCities(query, options);
    assert.equal(results.length, 1, query);
    assert.equal(results[0].name, "Barranquilla");
    assert.equal(results[0].country, "Colombia");
  }
  assert.equal((await api.recoverCities("Baranquilla, Chile", options)).length, 0);
});

test("recupera un país con una errata o separado solo por espacio", async () => {
  const options = fetchWeather({ results: [place, { ...place, country: "México" }] });
  for (const query of ["Barranquilla, Colmbia", "Barranquilla Colombia"]) {
    const results = await api.recoverCities(query, options);
    assert.equal(results.length, 1);
    assert.equal(results[0].country, "Colombia");
  }
  assert.equal((await api.recoverCities("Barranquilla Chile", options)).length, 0);
});

test("normaliza espacios y conserva tildes y apóstrofos", () => {
  assert.equal(api.validateCity("  Bogotá,   Colombia  "), "Bogotá, Colombia");
  assert.equal(api.validateCity("L'Haÿ-les-Roses, Francia"), "L'Haÿ-les-Roses, Francia");
  assert.equal(api.validateCity("  L’Haÿ–les–Roses; Francia  "), "L'Haÿ-les-Roses, Francia");
});
test("rechaza entrada vacía, tipos incorrectos y nombres excesivos", () => {
  for (const value of ["", "  ", null, 7, "A", "a".repeat(101), "Bogotá,,Colombia", ",Colombia"]) {
    assert.throws(() => api.validateCity(value), codeIs("input"));
  }
});
test("rechaza etiquetas HTML y parámetros inyectados antes de usar fetch", async () => {
  for (const value of ['<img src=x onerror=alert(1)>', 'Bogotá&latitude=0', 'Ciudad<script>']) {
    await assert.rejects(api.searchCities(value, { fetchImpl: () => { throw new Error("No debe consultar"); } }), codeIs("input"));
  }
});
test("compone nombre sin undefined ni regiones repetidas", () => {
  assert.equal(api.locationLabel(place), "Barranquilla, Atlántico, Colombia");
  assert.equal(api.locationLabel({ name: "Bogotá", admin1: "Bogotá", country: "Colombia" }), "Bogotá, Colombia");
  assert.equal(api.locationLabel({ name: "Lugar" }), "Lugar");
});
test("construye geocodificación HTTPS codificada y en español", async () => {
  const results = await api.searchCities("Barranquilla, Colombia", { fetchImpl: async url => {
    assert.equal(url.origin, "https://geocoding-api.open-meteo.com");
    assert.equal(url.searchParams.get("name"), "Barranquilla, Colombia");
    assert.equal(url.searchParams.get("language"), "es");
    return response({ results: [place] });
  } });
  assert.equal(results[0].latitude, 10.96854);
});
test("verifica el país si se escribe ciudad, región y país", async () => {
  const results = await api.searchCities("Barranquilla, Atlántico, Colombia", fetchWeather({ results: [place, { ...place, country: "México" }] }));
  assert.equal(results.length, 1);
  await assert.rejects(api.searchCities("Barranquilla, Atlántico, Chile", fetchWeather({ results: [place] })), codeIs("not-found"));
});
test("filtra barrios, aeropuertos, divisiones y lugares sin tipo antes de acotar las ciudades", async () => {
  const excluded = ["PPLX", "AIRP", "ADM2", "PPLH", undefined].map(feature_code => ({ ...place, feature_code }));
  const city = { ...place, name: "Barrancabermeja", feature_code: "PPL" };
  const options = { fetchImpl: async url => {
    assert.equal(url.searchParams.get("count"), "100");
    return response({ results: [...excluded, ...excluded, city, place] });
  } };
  const { cities, matchesOtherPlace } = await api.geocodeCities("Barranquilla", options);
  assert.equal(cities.length, 2);
  assert.equal(matchesOtherPlace, true);
  const results = await api.searchCities("Barranquilla, Colombia", options);
  assert.equal(results.length, 1);
  assert.equal(results[0].feature_code, "PPLA");
});
test("reconoce una abreviatura con región y país y acepta nombres alternativos del proveedor", async () => {
  const mexicoCity = { ...place, name: "Ciudad de México", admin1: "Ciudad de México", country: "México", feature_code: "PPLC" };
  const results = await api.searchCities("CDMX, Ciudad de México, México", { fetchImpl: async url => {
    assert.equal(url.searchParams.get("name"), "Ciudad de México, Ciudad de México");
    return response({ results: [mexicoCity] });
  } });
  assert.equal(results[0].name, "Ciudad de México");
  assert.equal(api.filterCitySuggestions("CDMX, Mex", [mexicoCity], true).length, 1);
  const london = { ...place, name: "Londres", country: "Reino Unido", feature_code: "PPLC" };
  assert.equal((await api.searchCities("London, Reino Unido", fetchWeather({ results: [london] })))[0].name, "Londres");
});
test("un barrio concreto no se consulta ni se sugiere como corrección", async () => {
  const district = { ...place, name: "El Poblado", admin1: "Antioquia", feature_code: "PPLX" };
  const options = fetchWeather({ results: [district] });
  await assert.rejects(api.searchCities("El Poblado, Antioquia", options), codeIs("not-city"));
  assert.equal((await api.recoverCities("El Pobldo, Antioquia", options)).length, 0);
  await assert.rejects(api.getWeather("El Poblado", district, {
    fetchImpl: () => assert.fail("Un barrio no debe llegar a la consulta del clima")
  }), codeIs("not-city"));
});
test("ciudad inexistente con results ausente o vacío", async () => {
  for (const data of [{}, { results: [] }]) await assert.rejects(api.searchCities("Noexiste", fetchWeather(data)), codeIs("not-found"));
});
test("detecta formato geográfico inválido y coordenadas fuera de rango", async () => {
  for (const data of [{ results: {} }, { results: [null] }, { results: [{ ...place, latitude: 200 }] }, { results: [{ ...place, admin1: {} }] }]) {
    await assert.rejects(api.searchCities("Barranquilla", fetchWeather(data)), codeIs("data"));
  }
});
test("usa la primera coincidencia sin pedir una selección previa", async () => {
  let calls = 0;
  const result = await api.getWeather("Barranquilla", null, { fetchImpl: async url => {
    calls++;
    if (calls === 1) return response({ results: [place, { ...place, country: "México" }] });
    assert.equal(url.searchParams.get("latitude"), String(place.latitude));
    return response(sample());
  } });
  assert.equal(result.city, "Barranquilla, Atlántico, Colombia");
  assert.equal(calls, 2);
});
test("prioriza nombres exactos sobre coincidencias por prefijo", async () => {
  const results = await api.searchCities("York", fetchWeather({ results: [{ ...place, name: "Yorkshire" }, { ...place, name: "York" }] }));
  assert.equal(results.length, 1);
  assert.equal(results[0].name, "York");
});
test("si no hay nombre exacto conserva el orden del proveedor", async () => {
  const results = await api.searchCities("Barran", fetchWeather({ results: [place, { ...place, name: "Barrancabermeja" }] }));
  assert.equal(results.length, 2);
  assert.equal(results[0].name, "Barranquilla");
});
test("getWeather hace geocodificación antes de pedir clima si hay un lugar", async () => {
  const urls = [];
  const result = await api.getWeather("Barranquilla", null, { fetchImpl: async url => {
    urls.push(url);
    return response(urls.length === 1 ? { results: [place] } : sample());
  } });
  assert.equal(urls.length, 2);
  assert.equal(urls[1].searchParams.get("latitude"), "10.96854");
  assert.equal(urls[1].searchParams.has("city"), false);
  assert.equal(result.city, "Barranquilla, Atlántico, Colombia");
});
test("selección reutiliza coordenadas y pide Celsius, zona automática y hora Unix", async () => {
  let calls = 0;
  const result = await api.getWeather("Barranquilla", place, { fetchImpl: async url => {
    calls++;
    assert.equal(url.searchParams.get("temperature_unit"), "celsius");
    assert.equal(url.searchParams.get("timezone"), "auto");
    assert.equal(url.searchParams.get("timeformat"), "unixtime");
    return response(sample());
  } });
  assert.equal(calls, 1);
  assert.equal(result.temperatureCelsius, 33.9);
  assert.equal(result.description, "Cielo despejado");
});
test("autocompletado y búsqueda reutilizan geocodificación y respetan el vencimiento y los calificadores", async () => {
  const queries = [];
  const options = { fetchImpl: async url => {
    queries.push(url.searchParams.get("name"));
    return response({ results: [place] });
  } };
  await api.geocodeCities("Barranquilla", options);
  assert.equal((await api.searchCities("  BARRANQUILLA  ", options))[0].name, "Barranquilla");
  await api.searchCities("Barranquilla, Colombia", options);
  now += 60 * 60 * 1000;
  await api.searchCities("Barranquilla", options);
  assert.deepEqual(queries, ["Barranquilla", "Barranquilla, Colombia", "Barranquilla"]);
});
test("el clima en caché conserva la hora, distingue coordenadas y se renueva a los cinco minutos", async () => {
  let calls = 0;
  const options = { fetchImpl: async () => {
    const data = sample();
    data.current.time += 900 * calls++;
    return response(data);
  } };
  const first = await api.getWeather("", place, options);
  const sameLocation = await api.getWeather("", { ...place, name: "Otro nombre" }, options);
  assert.equal(sameLocation.name, "Otro nombre");
  assert.equal(sameLocation.time, first.time);
  await api.getWeather("", { ...place, latitude: 5.15 }, options);
  assert.equal(calls, 2);
  now += 5 * 60 * 1000;
  const renewed = await api.getWeather("", place, options);
  assert.equal(calls, 3);
  assert.ok(renewed.time > first.time);
});
test("los errores y búsquedas vacías se reintentan y una cancelación respeta el caché", async () => {
  await assert.rejects(api.searchCities("Barranquilla", fetchWeather({ results: [] })), codeIs("not-found"));
  await api.searchCities("Barranquilla", fetchWeather({ results: [place] }));
  await assert.rejects(api.getWeather("", place, fetchWeather({ current: {} })), codeIs("data"));
  await api.getWeather("", place, fetchWeather(sample()));
  const controller = new AbortController();
  controller.abort();
  const canceled = { signal: controller.signal, fetchImpl: () => assert.fail("Una petición cancelada no usa la red") };
  await assert.rejects(api.searchCities("Barranquilla", canceled), codeIs("aborted"));
  await assert.rejects(api.getWeather("", place, canceled), codeIs("aborted"));
});
test("el caché acotado desaloja la entrada menos usada", () => {
  const cache = api.createTimedCache(1000, 2);
  cache.set("uno", 1);
  cache.set("dos", 2);
  assert.equal(cache.get("uno"), 1);
  cache.set("tres", 3);
  assert.equal(cache.get("dos"), undefined);
  assert.equal(cache.get("uno"), 1);
  assert.equal(cache.get("tres"), 3);
});
test("acepta cero grados, temperaturas negativas y noche", async () => {
  for (const temperature of [0, -8.3]) {
    now += 5 * 60 * 1000;
    const data = sample(); data.current.temperature_2m = temperature; data.current.is_day = 0;
    const result = await api.getWeather("Barranquilla", place, fetchWeather(data));
    assert.equal(result.temperatureCelsius, temperature);
    assert.equal(result.isDay, false);
  }
});
test("detecta datos esenciales faltantes, null, unidades y fecha inválida", async () => {
  for (const mutate of [data => delete data.current, data => data.current.temperature_2m = null,
    data => data.current.weather_code = "0", data => data.current.is_day = null,
    data => data.current.time = 1e30, data => data.timezone = "Zona/Inventada",
    data => data.current_units.temperature_2m = "°F"]) {
    const data = sample(); mutate(data);
    await assert.rejects(api.getWeather("Barranquilla", place, fetchWeather(data)), codeIs("data"));
  }
});
test("datos complementarios ausentes no se inventan como cero", async () => {
  const data = sample(); data.current.relative_humidity_2m = null; data.current.wind_speed_10m = -1; delete data.current.apparent_temperature;
  const result = await api.getWeather("Barranquilla", place, fetchWeather(data));
  assert.equal(result.humidity, null); assert.equal(result.windSpeed, null); assert.equal(result.apparentTemperature, null);
});
test("maneja HTTP 400, 500 y límite 429", async () => {
  for (const status of [400, 500, 429]) {
    await assert.rejects(api.requestJSON(new URL("https://api.open-meteo.com"), {
      fetchImpl: async () => ({ ok: false, status })
    }), codeIs(status === 429 ? "rate-limit" : "api"));
  }
});
test("maneja indicador error de la API, JSON roto y formato incorrecto", async () => {
  await assert.rejects(api.requestJSON("url", fetchWeather({ error: true })), codeIs("api"));
  await assert.rejects(api.requestJSON("url", { fetchImpl: async () => ({ ok: true, json: async () => { throw new SyntaxError(); } }) }), codeIs("data"));
  for (const data of [null, [], "texto"]) await assert.rejects(api.requestJSON("url", fetchWeather(data)), codeIs("data"));
});
test("maneja una caída de red", async () => {
  await assert.rejects(api.requestJSON("url", { fetchImpl: async () => { throw new TypeError("Failed to fetch"); } }), codeIs("network"));
});
test("cancela una conexión lenta al vencer el tiempo máximo", async () => {
  await assert.rejects(api.requestJSON("url", { timeoutMs: 15, fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("Abortado")));
  }) }), codeIs("timeout"));
});
test("el timeout también cubre una descarga JSON bloqueada", async () => {
  await assert.rejects(api.requestJSON("url", { timeoutMs: 15, fetchImpl: async (_url, options) => ({ ok: true,
    json: () => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(new Error("Abortado"))))
  }) }), codeIs("timeout"));
});
test("una cancelación externa no se confunde con error de red", async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(api.requestJSON("url", { signal: controller.signal }), codeIs("aborted"));
});
test("traduce códigos WMO y usa respaldo neutral", () => {
  for (const [code, category] of [[0,"clear"],[3,"cloudy"],[45,"fog"],[55,"rain"],[67,"rain"],[85,"snow"],[97,"storm"],[999,"unknown"]]) {
    assert.equal(api.describeWeather(code).category, category);
  }
});
test("prioriza tormenta y lluvia sobre frases para pasear", () => {
  for (const category of ["storm", "rain"]) {
    const mood = api.friendlyWeather({ category, temperatureCelsius: 23, isDay: true, weatherCode: category === "rain" ? 61 : 95 }, () => 0);
    assert.doesNotMatch(mood.phrase, /excelente día para salir|caminata/i);
  }
});
test("frases coherentes con calor, lluvia helada y noche", () => {
  const hot = api.friendlyWeather({ category: "clear", temperatureCelsius: 33.9, isDay: true }, () => 0);
  assert.equal(hot.feel, "hot"); assert.match(hot.phrase, /calor/);
  const rain = api.friendlyWeather({ category: "rain", temperatureCelsius: 32, isDay: true, weatherCode: 61 }, () => 0);
  assert.match(rain.phrase, /calor/); assert.doesNotMatch(rain.phrase, /café/);
  const ice = api.friendlyWeather({ category: "rain", temperatureCelsius: 0, isDay: true, weatherCode: 66 }, () => 0);
  assert.match(ice.phrase, /helada/);
  const night = api.friendlyWeather({ category: "clear", temperatureCelsius: 24, isDay: false }, () => 0);
  assert.match(night.phrase, /luna/); assert.doesNotMatch(night.phrase, /sol/);
});
test("varía mensajes dentro de la condición correcta", () => {
  const weather = { category: "clear", temperatureCelsius: 24, isDay: true };
  assert.notEqual(api.friendlyWeather(weather, () => 0).phrase, api.friendlyWeather(weather, () => .9).phrase);
});
test("formatea con coma y un decimal, incluido cero", () => {
  assert.equal(api.formatTemperature(33.9), "33,9");
  assert.equal(api.formatTemperature(0), "0,0");
});

test("calor intenso activa sombra y una frase coherente", () => {
  const mood = api.friendlyWeather({ category: "clear", temperatureCelsius: 38, isDay: true }, () => 0);
  assert.equal(mood.heat, "intense");
  assert.equal(mood.feel, "hot");
  assert.match(mood.phrase, /sombrilla/);
});
test("nublado con calor mantiene frases sin asumir sol despejado", () => {
  for (const temperature of [32, 38]) {
    for (const value of [0, .99]) {
      const mood = api.friendlyWeather({ category: "cloudy", temperatureCelsius: temperature, isDay: true }, () => value);
      assert.match(mood.phrase, /calor/);
      assert.doesNotMatch(mood.phrase, /sol|gafas|sombrilla/i);
    }
  }
});
test("nieve tiene prioridad sobre calor y propone abrigo", () => {
  const mood = api.friendlyWeather({ category: "snow", temperatureCelsius: 30, isDay: true }, () => 0);
  assert.match(mood.phrase, /Copitos|bufanda/);
  assert.doesNotMatch(mood.phrase, /calor|paseo/);
});
test("el viento cambia el paisaje y el mensaje sin inventar datos", () => {
  const weather = { category: "clear", temperatureCelsius: 24, isDay: true, windSpeed: 40 };
  const mood = api.friendlyWeather(weather, () => 0);
  assert.equal(mood.windy, true);
  assert.match(mood.phrase, /sopla|arbolito/);
  assert.equal(api.friendlyWeather({ ...weather, windSpeed: null }).windy, false);
});
test("frío de noche conserva la referencia a la noche", () => {
  const mood = api.friendlyWeather({ category: "clear", temperatureCelsius: 8, isDay: false }, () => 0);
  assert.equal(mood.feel, "cold");
  assert.match(mood.phrase, /noche|bufanda/);
  assert.doesNotMatch(mood.phrase, /día|sol/);
});
