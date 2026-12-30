# A Cielo Abierto

Una aplicación del clima sencilla, hecha con HTML, CSS y JavaScript. Escribe una ciudad y se mostrará la primera coincidencia con su temperatura en Celsius, descripción y una frase cercana. Nubecita es el personaje blanco y esponjoso del boceto aprobado. Está de pie en un prado integrado al fondo y dice su frase en un bocadillo discreto junto a su cara. El cielo, el paisaje y sus accesorios se animan según el clima.

## Abrir el proyecto en VS Code

1. Abre la carpeta `aCieloAbierto` en VS Code, desde **Archivo → Abrir carpeta**.
2. Puedes abrir `index.html` directamente en Chrome. Esta opción fue probada con las dos APIs y no requiere instalar nada.
3. Si prefieres trabajar con un servidor y tienes Node.js 20 o posterior, abre la terminal en esta carpeta y ejecuta `npm start`. Entra a **http://127.0.0.1:5500**. Detén el servidor con `Ctrl+C`.
4. También puedes usar **Open with Live Server** si ya tienes esa extensión en VS Code.

No hace falta ejecutar `npm install`: la aplicación no tiene dependencias de npm que instalar. SweetAlert2 ya está incluido localmente. Necesitas Internet para consultar el clima y cargar las fuentes e iconos de Google; si las fuentes fallan, el texto usa fuentes del sistema.

Si el puerto está ocupado, detén el otro servidor o usa otro puerto: en PowerShell, `$env:PORT=5501`, seguido de `npm start`.

## Usar la aplicación

1. Empieza a escribir una ciudad, por ejemplo **Barran**. Aparecerán hasta ocho sugerencias con región y país. Si vuelves al campo con una búsqueda pendiente, la lista se abre otra vez. Se admiten tildes, apóstrofos y guiones tipográficos, y se limpian los espacios de más. Si **Baranquilla**, **Bogtoa** o **Medellín Colombia** no tienen una coincidencia directa, la aplicación puede ofrecer lugares para que confirmes cuál buscabas.
2. Elige una sugerencia con clic, toque o flechas y Enter: se consulta directamente ese lugar. Puedes seguir escribiendo **Barranquilla, Col** para filtrar por país o región; una coma sola oculta la lista hasta que escribas algo después. Para enviar la consulta sin seleccionar una sugerencia, pulsa **Ver cielo** o Enter sin una opción activa: se carga la primera coincidencia. Usa el país o región completos al enviar directamente, por ejemplo **Barranquilla, Colombia**. Escape, Tab y clic fuera cierran las sugerencias.
3. El selector usa los colores y la tipografía de la página. Con teclado, enfócalo, pulsa Espacio, elige con las flechas y confirma con Enter. Para buscar otro lugar, precisa el país o la región, por ejemplo **Barranquilla, Atlántico, Colombia**. Si buscas **Barranquilla, Colombia** y hay varias dentro del país, verás un selector para cambiar de ubicación. Si solo escribes la ciudad, puedes abrir **Ver otras coincidencias**. El buscador está arriba y se mantiene accesible al desplazarte por la página.
4. Verás temperatura, descripción, sensación térmica, humedad, viento y hora local del dato. La frase aparece como un diálogo de Nubecita. El personaje, sus accesorios y el cielo cambian juntos.
5. Puedes saludar a Nubecita pasando el cursor, tocándola o activándola con Enter o espacio. Responde con un gesto breve y un corazón dibujado a su derecha y en una capa superior al bocadillo. En pausa o con movimiento reducido, también puedes pasar el cursor, hacer clic, tocar o usar el teclado: el corazón aparece quieto durante 1,6 segundos y se retira. Pausar un saludo retira el corazón que estaba activo. Puedes pausar el movimiento. También se respeta la preferencia de movimiento reducido del sistema.
6. El botón **×**, dentro del buscador, borra la búsqueda, cancela una consulta en curso y restaura el inicio. También puedes activarlo con el teclado; el foco vuelve al campo de ciudad.

El lema del pie aparece en una línea con un corazón: “**Afuera cambia el cielo. Aquí, te lo mostramos.**”. El aviso de privacidad dice “Sin pedir tu ubicación. Buscamos la ciudad que escribes.” y los créditos nombran Open-Meteo una sola vez. Privacidad y créditos comparten una fila con separación en escritorio; en pantallas pequeñas se ajustan al ancho disponible. El fondo y los controles cambian con el clima, manteniendo textos contrastados. La bruma del cielo es tenue con nubosidad; los bancos bajos aparecen solo cuando la API indica niebla. “Tu pedacito de cielo” acompaña cada resultado. El paisaje y el personaje son más grandes, con un bocadillo lateral dentro de la ilustración, debajo de las nubes y a un lado de Nubecita. El resultado y el paisaje se centran como un conjunto, con una separación adaptable y sin ancho sobrante a la derecha de la ilustración. El fondo incorpora nubes sin borde con tonos más claros y transparentes adaptados a cada clima y posición independiente, brisa con hojas solo cuando hay viento, trazos diagonales de lluvia en capas y colinas según el clima; la pausa y el movimiento reducido también se aplican a estas capas. El fondo continúa con flores y hierba en días tranquilos, charquitos de agua con reflejo y ondas al llover, pequeños montículos de nieve y luciérnagas con alitas y abdomen luminoso en noches despejadas. Nubecita respira y se balancea suavemente, mientras el cielo, las plantas y las precipitaciones mantienen su propio movimiento.

Ejemplo de una consulta real durante la verificación del rediseño del 15 de diciembre de 2026: **Barranquilla, Atlántico, Colombia: 29,3 °C. Cielo despejado.** El valor cambiará en futuras consultas. Las condiciones son estimaciones de modelos meteorológicos, no una lectura de un termómetro instalado en ese punto.

## Archivos

| Archivo | Qué puedes aprender o cambiar |
|---|---|
| `index.html` | Estructura semántica, formulario y SVG original del paisaje |
| `css/styles.css` | Colores, tipografías, tamaños, responsive, animaciones y alertas |
| `js/weather.js` | Validación, geocodificación, clima, caché, códigos WMO y frases |
| `js/autocomplete.js` | Sugerencias al escribir, cancelación, selección y teclado accesible |
| `js/script.js` | Eventos, selección de ciudades y actualización segura de la interfaz |
| `assets/icons/favicon.svg` | Favicon del personaje blanco |
| `vendor/sweetalert2/` | Biblioteca de alertas 11.26.28, CSS y licencia MIT |
| `assets/illustrations/nubecita.png` | Personaje aprobado con fondo transparente |
| `tests/weather.test.cjs` | Pruebas automáticas de datos y del caché sin Internet |
| `servidor-local.cjs` | Servidor opcional, limitado a tu equipo |

El paisaje está dibujado en SVG dentro del HTML para animar por separado cielo, nubes, lluvia, nieve, árbol y flores. El personaje usa un PNG transparente generado a partir del boceto aprobado y guardado en el proyecto; respira suavemente con los pies apoyados. El fondo se funde con el papel mediante formas y degradados, sin un marco rectangular. La paleta usa crema, salvia, azul cielo, amarillo mantequilla y coral. Mali aporta el trazo manuscrito y Nunito Sans facilita la lectura.

## Conexión con Open-Meteo

Cuando hace falta pedir datos, la app usa dos servicios de Open-Meteo mediante Fetch.

1. `https://geocoding-api.open-meteo.com/v1/search` recibe el nombre y, si se indicó, el país o la región. La app pide hasta 100 candidatos en español y muestra hasta ocho ciudades después de filtrar los tipos de lugar. Si ya recibió candidatos, el autocompletado puede filtrarlos mientras se escribe. Al elegir una sugerencia se reutilizan sus coordenadas.
2. `https://api.open-meteo.com/v1/forecast` recibe las coordenadas y devuelve las variables actuales con `temperature_unit=celsius`, `timezone=auto` y `timeformat=unixtime`.

La función `getWeather` devuelve un objeto con ciudad, temperatura, descripción y datos complementarios. Si le proporcionas la ubicación elegida, no repite la geocodificación. Si se invoca sin ubicación, usa la primera coincidencia. La interfaz conserva las alternativas y permite cambiar de lugar. Los nombres exactos tienen prioridad sobre los resultados que solo comparten el comienzo del nombre.

### Caché de las consultas

- El buscador y el autocompletado comparten las ciudades encontradas durante una hora. La clave incluye el país o la región si forman parte de la consulta.
- El clima se guarda durante cinco minutos por latitud y longitud. Dos ciudades con el mismo nombre conservan resultados separados. La hora que ves sigue siendo la del dato de Open-Meteo.
- Cada caché admite hasta 24 entradas. Los errores se pueden reintentar de inmediato. Al recargar o cerrar la página, se libera la memoria.

Referencias: [geocodificación](https://open-meteo.com/en/docs/geocoding-api), [clima y códigos WMO](https://open-meteo.com/en/docs), [atribución de Open-Meteo](https://open-meteo.com/en/licence). El uso gratuito de la API pública está dirigido al uso no comercial y sujeto a sus condiciones y límites.

## Errores y seguridad

Hay avisos personalizados para ciudad inválida, lugar no encontrado, desconexión, espera máxima, error del servicio, límite de solicitudes y datos incompletos. Si SweetAlert2 falla, aparece un aviso accesible en la propia página. El botón vuelve a estar disponible; un resultado previo se conserva identificado como anterior.

Las entradas y respuestas externas se insertan con `textContent`, nunca como HTML. Las URLs tienen destinos fijos y parámetros codificados. Se validan coordenadas, tipos, Celsius y fecha. Hay cancelación de solicitudes y protección frente a resultados tardíos. La política CSP limita los scripts a archivos locales y las conexiones a Open-Meteo; los estilos en línea se permiten para el funcionamiento de SweetAlert2. No se usa `eval`, no hay claves privadas ni se guarda historial.

Solo el texto de búsqueda y las coordenadas elegidas se envían a Open-Meteo. Google recibe las solicitudes necesarias para servir fuentes e iconos. No se solicita geolocalización del dispositivo. El servidor incluido es para desarrollo local, no para publicar en Internet.

## Ejecutar las pruebas

Con Node.js 20 o posterior, ejecuta **`npm test`** desde la carpeta del proyecto. Las respuestas de prueba se simulan para que los resultados sean repetibles. No necesitan paquetes adicionales ni hacen peticiones externas.

Se verificaron además 49 escenarios de interfaz en Chrome, incluidos borrado, cancelación, contraste, movimiento, posición del diálogo y una integración real con Open-Meteo. 

## Créditos

- Datos meteorológicos: [Open-Meteo](https://open-meteo.com/), bajo [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Lugares: [GeoNames](https://www.geonames.org/), mediante Open-Meteo.
- Alertas: [SweetAlert2](https://sweetalert2.github.io/), versión 11.26.28, licencia MIT incluida.
- Fuentes e iconos: Mali, Nunito Sans y Material Symbols Rounded mediante Google Fonts.
- Personaje: generado con la herramienta integrada de imágenes a partir del boceto aprobado, inspirado en una ilustración de Pinterest.
- Ilustración, favicon y aplicación: creados para este proyecto con asistencia de IA. La licencia de la biblioteca no concede por sí sola una licencia sobre todo el proyecto.
