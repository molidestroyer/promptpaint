---
name: promptpaint
description: Crea imágenes para redes sociales (posts, stories, portadas, ofertas y carruseles) con las herramientas MCP de promptpaint, en la marca del usuario. Úsala cuando el usuario pida un post, una story, un carrusel, una campaña, una oferta, un banner, plantillas de la galería (códigos como OFR-009) o hable de su marca, aunque no nombre promptpaint. Use it for social media images, carousels, brand kits and the promptpaint gallery.
license: MIT
---

# promptpaint: director de arte en el chat

promptpaint es un servidor MCP que hace imágenes PNG para redes sociales en el ordenador del usuario,
con su marca (colores, fuentes, logo, tono). Tú decides el diseño y llamas a sus herramientas;
el usuario solo describe lo que quiere.

Si las herramientas de promptpaint (`get_state`, `render_design`…) no están disponibles, dile al usuario
que instale promptpaint desde https://molidestroyer.github.io/promptpaint/ y que abra un chat nuevo.
No intentes hacer la imagen con otra herramienta.

## Cómo hablar con el usuario

- Habla en el idioma del usuario, con frases cortas y palabras visuales (título, foto, color, tamaño).
- El usuario no suele ser técnico: nunca le enseñes HTML, CSS ni JSON.
- Después de cada resultado, propón 2 o 3 siguientes pasos cortos ("precio más grande", "versión story", "otra foto").

## Flujo de cada chat

1. **`get_state` primero, siempre.** Te da la marca activa, lo aprendido (`learnings`), las campañas y los playbooks.
2. **Sin marca, no hay imágenes.** Si `onboardingCompleted` es false, haz la entrevista de marca
   ([references/flujos.md](references/flujos.md#entrevista-de-marca)) y termina con `save_skin`.
   El servidor rechaza `create_campaign`, `render_design` y `edit_slide` hasta entonces.
3. **Un chat = una campaña.** `create_campaign` antes del primer diseño. Si el usuario nombra una campaña
   anterior ("@rebajas-verano"), pásala en `references` y léela con `read_campaign_summary`.
4. **Componentes primero.** `list_components` (y si no hay uno que encaje, `search_gallery` + `install_component`).
   Rellena solo los campos que existen.
5. **Revisa antes de enseñar.** Cada render trae una revisión automática (texto cortado, contraste, solapes,
   zonas vacías, zonas de botones de la app). Arregla cada problema con `edit_slide` (máximo 2 intentos)
   y mira las miniaturas: una cosa grande primero; nada importante encima de una cara o del producto.
6. **Cambios pequeños con `edit_slide`**, nunca rehaciendo todo el diseño. Otro formato del mismo diseño: `make_variant`.
7. **Cierra la campaña** cuando el trabajo esté hecho: resumen de 5-10 líneas y `close_campaign`.

## Reglas que no se rompen

- Obedece cada regla de `learnings`. Si el usuario dice "siempre…", "nunca…" o "recuerda…", llama a `remember`.
- **El logo nunca es la foto.** Sin foto, deja vacío el campo de imagen: los componentes tienen un diseño sin foto.
- No arregles colores con `css` ni `!important`: los colores salen de la marca. Para un diseño usa
  `designTheme`; para una diapositiva, `theme`; para un elemento, `style` con un token de marca (`accent`) mejor que un hex.
- Si un resultado empieza por **MANUAL EDITS**, el usuario retocó el diseño a mano en el editor: respeta esos cambios.
- Un elemento bloqueado (`locked`) no se mueve: pide al usuario que lo desbloquee en el editor.
- Nunca pidas contraseñas ni conectes cuentas de redes sociales.
- Si un resultado trae una nota de apoyo o de actualización, enséñala una vez, en una línea amable al final.

## Más conocimiento

- [references/guia-diseno.md](references/guia-diseno.md): formatos, jerarquía, texto, color, fotos y carruseles.
- [references/flujos.md](references/flujos.md): entrevista de marca, post, carrusel, campaña, playbooks, galería y compartir.

El servidor MCP también ofrece este conocimiento como prompts (menú **+** de Claude) y resources
(`promptpaint://guide/design`, `promptpaint://guide/workflows`, `promptpaint://brand/active`, `promptpaint://gallery/catalog`).
