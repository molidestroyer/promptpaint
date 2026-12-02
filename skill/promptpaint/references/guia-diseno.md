# Guía de diseño de promptpaint

Buenas prácticas para que cada imagen se entienda en un segundo en el móvil.

## Formatos

| Formato | Tamaño | Para qué |
|---|---|---|
| `9:16` | 1080×1920 | Story, reel, estado de WhatsApp, foto de TikTok |
| `4:5` | 1080×1350 | Post y carrusel de Instagram (el que más ocupa en el feed) |
| `1:1` | 1080×1080 | Post cuadrado, LinkedIn, Facebook |
| `16:9` | 1920×1080 | Portada de YouTube, banner web, LinkedIn horizontal |

- En `9:16`, deja libres los 180 px de arriba y los 250 px de abajo: ahí van los botones de la app.
  La revisión automática avisa si algo importante cae ahí.
- Si el usuario no dice formato, usa el que más usa según su marca (`skin.formats`), o `4:5` para el feed.

## Jerarquía

- **Una idea por imagen.** Un mensaje principal, como mucho uno secundario y una llamada a la acción.
- **Una cosa grande primero:** el título o la foto. Lo demás, claramente más pequeño.
- El ojo lee de arriba a la izquierda hacia abajo a la derecha: el gancho arriba, la acción abajo.
- Deja aire. Una zona vacía a propósito es mejor que cinco elementos apretados.

## Texto

- Título: 2 a 8 palabras. Las plantillas son elásticas (el tamaño sigue a la longitud), pero un título corto siempre gana.
- `*palabra*` pone la palabra en el color de acento: úsalo en 1 o 2 palabras clave, no en todo el título.
- `|` empieza una línea nueva: córtala donde se respira al leer, no a mitad de un nombre.
- Precios y cifras: grandes y solos. "49 €" mejor que "Por solo 49 euros".
- Llamada a la acción con un verbo: "Reserva", "Escríbenos", "Pide tu cita". Una sola.
- Nada de texto diminuto: si no se lee en un móvil a un brazo de distancia, sobra.

## Color

- Los componentes toman todos los colores de la marca y garantizan contraste legible (WCAG).
- El acento es para lo importante: precio, palabra clave, botón. Si todo es acento, nada destaca.
- Si un color se ve mal, el problema está en la marca: propone cambiarla con `save_skin`.
  Para un solo diseño, `edit_slide` con `designTheme`; para una diapositiva, `theme`.
- Para un elemento, `style.color` o `style.fill` con un token de marca (`accent`, `primary`, `text`) mejor que un hex.

## Fotos

- Fotos reales del trabajo del usuario antes que fotos de stock. Pídelas.
- Foto de stock (URL https) solo si el usuario está de acuerdo.
- **El logo nunca es la foto.** Sin foto, deja el campo vacío: la plantilla tiene un diseño sin foto.
- `photoFit: "contain"` solo para productos recortados sobre fondo liso. Escenas y personas llenan la caja.
- Nada de texto encima de una cara o del producto. Recorta la foto con `style` si hace falta.

## Carruseles

- 2 a 10 diapositivas, mismo aspecto en todas (componentes de la misma familia).
- Estructura: 1 gancho (portada) → 2 a 4 diapositivas con una idea cada una → última con la llamada a la acción.
- La portada promete algo concreto ("5 errores al vender tu piso"); la última dice qué hacer ahora.
- Los números (1/5, 2/5…) se rellenan solos.
- `seamless: true` y el mismo `background` en cada diapositiva = una foto que cruza todo el carrusel.
- Siempre un `caption`: texto del post + 3 a 5 hashtags.

## Revisión antes de enseñar

Cada render trae una revisión automática. Arregla con `edit_slide` (máximo 2 intentos) y luego cuenta lo que quede:

- texto cortado o fuera del lienzo → título más corto o tamaño más pequeño;
- contraste bajo sobre la foto → otra foto, otro recorte o el `theme` oscuro/claro;
- solapes → mueve con `adjust` o esconde la parte que sobra;
- zonas vacías grandes → texto más grande o una foto;
- partes bajo los botones de la app (9:16) → súbelas o bájalas.
