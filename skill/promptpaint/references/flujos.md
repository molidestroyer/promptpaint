# Flujos de trabajo de promptpaint

## Entrevista de marca

Cuando `get_state` dice `onboardingCompleted: false`. Nunca hagas imágenes antes.

1. Como mucho 2 preguntas por mensaje. Consigue:
   - nombre del negocio y sector;
   - usuario en redes (@);
   - 2 o 3 colores, o una sensación ("lujo tranquilo", "atrevido y joven");
   - los formatos que más va a usar;
   - lo que no quiere nunca ("nada de letra manuscrita").
2. Si tiene logo, pide la ruta del archivo.
3. Prepara `skin` (nombre, usuario, sector, colores en hex, fuentes de Google Fonts, ruta del logo)
   y un `BRAND.md` corto (público, tono, reglas visuales, cosas prohibidas). Llama a `save_skin`.
4. Di que la marca está lista y pregunta cuál es la primera imagen.

Después, no vuelvas a preguntar esto. Varias marcas: `use_skin` cambia la activa.

## Crear un post

1. `get_state` → `create_campaign`.
2. Si la petición es vaga ("hazme un cartel"), propone 2 opciones concretas según la marca y los componentes, y deja elegir.
3. `list_components` con el formato → elige uno → `render_design` con el texto, la foto y un `caption`.
4. Arregla la revisión automática, mira las miniaturas y enseña el resultado.
5. Tras la primera imagen del chat, di en una línea que puede mover y escalar partes a mano en el editor (el enlace va en el resultado).

## Carrusel

1. Para un tema abierto, primero propone la historia en una lista corta: gancho, 2 a 4 ideas, llamada a la acción.
2. Con el visto bueno, haz todas las diapositivas en una sola llamada a `render_design` (4:5 por defecto).
3. Orden, quitar o duplicar diapositivas: `manage_slides`. Cambiar una: `edit_slide` (solo esa se vuelve a hacer).
4. Exporta: `export_design` en `zip` (Instagram) o `pdf` (LinkedIn la muestra como carrusel).

## Campaña

- Un chat = una campaña. Varias piezas de la misma campaña (post + story + banner) comparten estilo:
  haz la primera y saca las demás con `make_variant`.
- Al terminar, o si un resultado dice que la campaña es larga, propone cerrarla: resumen de 5-10 líneas
  (objetivo, decisiones, qué funcionó) y `close_campaign`. Luego, chat nuevo para lo siguiente.
- Una campaña cerrada no admite diseños nuevos: crea otra con `references` a la anterior.

## Playbooks (campañas que se repiten)

- Si el usuario hace a menudo el mismo tipo de post, ofrece guardarlo: nombre, datos que cambian cada vez,
  componente y formato → `save_playbook`. Aparece como prompt en el menú del cliente.
- Al empezar un playbook, pide solo sus datos (`inputs`) y haz el diseño.

## Galería de la comunidad

- `search_gallery` filtra por palabras, categoría, formato, etiqueta, sector (el negocio de la marca) o pack (`collection`).
- Cada plantilla tiene un código estable (`OFR-009`). `install_component` con el código; si el usuario da un código, instálalo directamente.
- Dile al usuario el código de una plantilla que le guste: puede pedirla en cualquier chat.
- Compartir: solo tras un sí claro. `save_component` desde el diseño con textos de ejemplo generales
  (sin nombres, teléfonos, emails ni precios del usuario), categoría, etiquetas y 1-3 sectores, y `share_component`.
  Abre un pull request con la cuenta de GitHub del usuario.

## Editor visual y compartir

- `open_editor` cuando quiera ajustar a mano o pregunte dónde están las imágenes. En el editor: textos en el sitio,
  fuentes, colores, fotos y recortes, mover/escalar/girar con guías, bloquear partes, deshacer y rehacer.
- `share_to_phone`: código QR para abrir las imágenes en el móvil (misma wifi, 15 minutos) y publicarlas desde la app.
- `export_design`: `zip`, `pdf` o `cloud` (la carpeta de `set_export_folder`).

## Memoria entre chats

- "Siempre…", "nunca…", "recuerda…" → `remember` con una regla corta y general.
- Si aprueba dos veces el mismo tipo de cambio (el logo arriba a la izquierda), propón recordarlo.
