// Words of the editor. English is the main language and the fallback; Spanish is a translation.
// The language comes from the choice of the person (saved in the browser), else from the browser / system.
// A test checks that both languages have the same keys and the same {placeholders}.
export type Lang = 'en' | 'es';
export const LANGS: Lang[] = ['en', 'es'];
export const LANG_NAMES: Record<Lang, string> = { en: 'English', es: 'Español' };

/** The saved choice when it is a known language, else the first browser language we have, else English. */
export function pickLang(saved: string | null | undefined, browser: readonly string[]): Lang {
  if (saved && (LANGS as string[]).includes(saved)) return saved as Lang;
  for (const b of browser) {
    const code = b.toLowerCase().split('-')[0];
    if (code && (LANGS as string[]).includes(code)) return code as Lang;
  }
  return 'en';
}

export const TEXT = {
  en: {
    campaigns: 'Campaigns', archived: 'Archived', reset: 'Reset slide', download: 'Download PNG',
    empty: 'Ask the AI for a design. It shows here.', close: 'Close', share: 'Share', caption: 'Post text',
    supportText: 'promptpaint is free. Your coffee keeps it alive.', skin: 'Brand', none: 'none yet', hidden: 'hidden',
    rendered: 'PNG ready', copyImg: 'Copy image', phone: 'To my phone', cloud: 'To my cloud',
    swipe: 'Swipe preview', save: 'Save', copyText: 'Copy text', copied: 'Copied ✓', saved: 'Saved ✓', duplicate: 'Duplicate',
    phoneTitle: 'Scan with your phone camera', phoneHelp: 'Same Wi-Fi as this computer. The link stops in 15 minutes. If Windows asks about the firewall, allow it on private networks.',
    update: 'promptpaint {latest} is available (you have {current}).', how: 'How to update', cloudDone: 'Copied to',
    notRendered: 'Make the PNG first.', undo: 'Undo (Ctrl+Z)', redo: 'Redo (Ctrl+Y)', snap: 'Guides and snapping (hold Alt to move freely)', keys: 'Keyboard shortcuts (?)',
    tabEdit: 'Edit', tabBrand: 'Colors', tabLayers: 'Layers', tabShare: 'Share', saving: 'Saving…', savedShort: 'Saved',
    slide: 'Slide', texts: 'Texts', photos: 'Photos', background: 'Background', bgColor: 'Color', bgPhoto: 'Photo', tint: 'Darken the photo',
    pickHint: 'Click a part of the slide to change it. Double click a text to write on it. Drop or paste a photo on the slide.',
    position: 'Position', size: 'Size', rotate: 'Turn', opacity: 'Opacity', hide: 'Hide', show: 'Show', resetPart: 'Reset', resetStyle: 'Reset style',
    text: 'Text', font: 'Font', fontSize: 'Size', weight: 'Weight', align: 'Align', lineHeight: 'Line height', spacing: 'Letter spacing',
    upper: 'ABC', italic: 'Italic', color: 'Text color', fill: 'Fill', brandFont: 'brand', heading: 'Heading', body: 'Body',
    photo: 'Photo', changePhoto: 'Change photo', zoom: 'Zoom', focusX: 'Focus ←→', focusY: 'Focus ↑↓', fit: 'Fit', cover: 'Fill the box', contain: 'Show all',
    cropHint: 'Drag the photo to move it inside its frame, wheel to zoom. Esc when done.', crop: 'Crop',
    accent: 'Accent', accentHint: 'Select words and press Accent (Ctrl+I) to color them. Shift+Enter = new line. Enter = done, Esc = cancel.',
    brandTitle: 'Brand colors and fonts', scope: 'Apply to', scopeSlide: 'This slide', scopeDesign: 'This design', scopeBrand: 'My brand',
    primary: 'Main', accentColor: 'Accent', bgc: 'Background', textc: 'Text', fonts: 'Fonts', clearScope: 'Remove these changes',
    brandSaved: 'Saved in your brand: new designs use it too.', brandNote: 'Contrast is kept automatically: text, buttons and small print stay readable.',
    textFixed: 'This text color does not read on the background: {c} is used.', lowContrast: 'Low contrast ({r}:1): hard to read.',
    noLayers: 'This slide has no movable parts.', layersHelp: 'Click to select. 👁 shows or hides, ↺ puts it back.',
    uploaded: 'Photo changed', dropHere: 'Drop the photo', aiChanged: 'The AI changed the design (Ctrl+Z goes back)', undone: 'Undone', redone: 'Redone',
    keysTitle: 'Keyboard shortcuts', kUndo: 'Undo / redo', kMove: 'Move 1 px (Shift: 10 px)', kEdit: 'Write on the selected text', kHide: 'Hide the selected part',
    kEsc: 'Done / deselect', kTab: 'Next part', kDup: 'Duplicate the slide', kPng: 'Export PNG', kSlides: 'Previous / next slide', kAlt: 'Drag without guides',
    kShift: 'Turn in 15° steps', kWheel: 'Scale the part under the mouse', kPaste: 'Paste a photo into the selected part',
    tokenHint: 'Brand colors follow your brand when it changes.', custom: 'Other color', clear: 'None',
    front: 'Bring to front', back: 'Send to back', lock: 'Lock / unlock (the AI will not move it either)', remove: 'Delete',
    addText: '+ Text', addLogo: '+ Logo', addImage: '+ Image', newText: 'New text', noLogo: 'Your brand has no logo yet.',
    extraText: 'Extra text', formats: 'Formats', formatsTitle: 'Same design in another format', formatsHelp: 'A new design with the same texts, photos and colors, in a template of the same kind.',
    noTemplate: 'no template of this kind in this format: ask the AI', variantDone: 'New design {d} ready',
    review: 'Automatic review', reviewOk: 'No problems in the last PNG.', reviewOld: 'From the last PNG: press Export PNG to check again.',
    f916: 'Story / reel', f45: 'Post / carousel', f11: 'Square', f169: 'Banner / cover', locked: 'locked',
    makeWithTemplate: 'Make it', adapt: 'Adapt the canvas automatically', adaptHelp: 'Same template on the new canvas. Then fix by hand what shows in red.',
    copyPrompt: 'Copy a prompt for the AI', promptCopied: 'Prompt copied. Paste it in your Claude / Codex chat',
    promptText: 'Adapt the design "{t}" ({d}) of the campaign "{c}" to the {n} format {f} ({w}x{h}), keeping the texts, the photo and the colors of my brand.',
    noTemplateShort: 'No template of this kind in this format.', current: 'current', adaptedDone: 'New design {d} ready: check what shows in red',
    myBrand: 'My brand', myBrandHelp: 'The AI sees these too: say "put my seal" or "use the shop photo" in the chat.',
    logos: 'Logos', logoMain: 'Main logo', logoLight: 'White logo (for dark backgrounds)', upload: 'Upload', removeIt: 'Remove',
    library: 'Picture library', addPicture: '+ Add picture', pictureName: 'Short name for this picture (e.g. Shop photo)',
    fromBrand: '🎨 From my brand', pickPicture: 'Choose a picture', uploadNew: 'Upload a new file', manageBrand: 'Open My brand',
    emptyLibrary: 'Your brand has no saved pictures yet.', brandUpdated: 'Brand updated', openBrand: 'Open My brand (logos and pictures)',
    wheelKey: 'Wheel', language: 'Language', versions: 'Versions', resetHelp: 'Reset this slide: undo every move, style and color of it', saveVersion: '+ Save version', saveVersionHelp: 'Keep this version as it is and go on in a copy (v2, v3…): try things without fear.',
    savingHelp: 'Every change is saved on your computer at once.', savedLong: 'Changes saved', render: 'Export PNG',
    renderHelp: 'Make the final image in high quality and download it', staleHelp: 'The PNG is older than what you see: export again.',
    versionSaved: 'Version {d} saved: you are now working on it', binHelp: 'Deleted things wait here 30 days, then go for good.',
    bin: 'Bin', menu: 'More actions', rename: 'Rename', renameDesc: 'Name and description', duplicateCampaign: 'Duplicate',
    archive: 'Archive', unarchive: 'Restore', toBin: 'Delete', restore: 'Restore', deleteForever: 'Delete for good',
    confirmBin: 'Move "{n}" to the bin? You can restore it there for 30 days.', confirmForever: 'Delete "{n}" for good? This cannot be undone.',
    nameLabel: 'Name', descLabel: 'Description (1-2 lines)', cancel: 'Cancel', ok: 'OK', archivedTag: 'archived',
    archiveHelp: 'Archive "{n}"? It leaves the list (you can restore it). The AI writes its summary and learns from it in your next chat.',
    versionName: 'Name of this version', slidesN: '{n} slides', slidesShort: '{n} slides', slide1: '1 slide', copyOf: 'copy of {d}', formatOfDesign: '{f}',
    archivedDone: 'Archived', restoredDone: 'Restored', binDone: 'Moved to the bin', deletedDone: 'Deleted', copyDone: 'Copy ready',
  },
  es: {
    campaigns: 'Campañas', archived: 'Archivadas', reset: 'Restablecer', download: 'Descargar PNG',
    empty: 'Pide un diseño a la IA. Aparece aquí.', close: 'Cerrar', share: 'Compartir', caption: 'Texto del post',
    supportText: 'promptpaint es gratis. Tu café lo mantiene vivo.', skin: 'Marca', none: 'todavía ninguna', hidden: 'oculta',
    rendered: 'PNG listo', copyImg: 'Copiar imagen', phone: 'Al móvil', cloud: 'A mi nube',
    swipe: 'Vista deslizable', save: 'Guardar', copyText: 'Copiar texto', copied: 'Copiado ✓', saved: 'Guardado ✓', duplicate: 'Duplicar',
    phoneTitle: 'Escanéalo con la cámara del móvil', phoneHelp: 'Mismo Wi-Fi que este ordenador. El enlace caduca en 15 minutos. Si Windows pregunta por el firewall, permítelo en redes privadas.',
    update: 'Hay una versión nueva: promptpaint {latest} (tienes la {current}).', how: 'Cómo actualizar', cloudDone: 'Copiado en',
    notRendered: 'Primero haz el PNG.', undo: 'Deshacer (Ctrl+Z)', redo: 'Rehacer (Ctrl+Y)', snap: 'Guías y ajuste (mantén Alt para mover libre)', keys: 'Atajos de teclado (?)',
    tabEdit: 'Editar', tabBrand: 'Colores', tabLayers: 'Capas', tabShare: 'Compartir', saving: 'Guardando…', savedShort: 'Guardado',
    slide: 'Diapositiva', texts: 'Textos', photos: 'Fotos', background: 'Fondo', bgColor: 'Color', bgPhoto: 'Foto', tint: 'Oscurecer la foto',
    pickHint: 'Haz clic en una parte para cambiarla. Doble clic en un texto para escribir encima. Suelta o pega una foto sobre la diapositiva.',
    position: 'Posición', size: 'Tamaño', rotate: 'Giro', opacity: 'Opacidad', hide: 'Ocultar', show: 'Mostrar', resetPart: 'Restablecer', resetStyle: 'Quitar estilo',
    text: 'Texto', font: 'Fuente', fontSize: 'Tamaño', weight: 'Peso', align: 'Alineación', lineHeight: 'Interlineado', spacing: 'Espaciado',
    upper: 'ABC', italic: 'Cursiva', color: 'Color del texto', fill: 'Relleno', brandFont: 'marca', heading: 'Títulos', body: 'Texto',
    photo: 'Foto', changePhoto: 'Cambiar foto', zoom: 'Zoom', focusX: 'Foco ←→', focusY: 'Foco ↑↓', fit: 'Encaje', cover: 'Llenar el marco', contain: 'Mostrar entera',
    cropHint: 'Arrastra la foto para moverla dentro del marco y usa la rueda para el zoom. Esc para terminar.', crop: 'Reencuadrar',
    accent: 'Acento', accentHint: 'Selecciona palabras y pulsa Acento (Ctrl+I) para colorearlas. Mayús+Intro = salto de línea. Intro = listo, Esc = cancelar.',
    brandTitle: 'Colores y fuentes de marca', scope: 'Aplicar a', scopeSlide: 'Esta diapositiva', scopeDesign: 'Este diseño', scopeBrand: 'Mi marca',
    primary: 'Principal', accentColor: 'Acento', bgc: 'Fondo', textc: 'Texto', fonts: 'Fuentes', clearScope: 'Quitar estos cambios',
    brandSaved: 'Guardado en tu marca: los diseños nuevos también lo usan.', brandNote: 'El contraste se mantiene solo: textos, botones y letra pequeña siguen leyéndose.',
    textFixed: 'Ese color de texto no se lee sobre el fondo: se usa {c}.', lowContrast: 'Poco contraste ({r}:1): cuesta leerlo.',
    noLayers: 'Esta diapositiva no tiene partes movibles.', layersHelp: 'Clic para elegir. 👁 muestra u oculta, ↺ la devuelve a su sitio.',
    uploaded: 'Foto cambiada', dropHere: 'Suelta la foto', aiChanged: 'La IA ha cambiado el diseño (Ctrl+Z lo deshace)', undone: 'Deshecho', redone: 'Rehecho',
    keysTitle: 'Atajos de teclado', kUndo: 'Deshacer / rehacer', kMove: 'Mover 1 px (Mayús: 10 px)', kEdit: 'Escribir en el texto elegido', kHide: 'Ocultar la parte elegida',
    kEsc: 'Terminar / soltar', kTab: 'Siguiente parte', kDup: 'Duplicar la diapositiva', kPng: 'Exportar PNG', kSlides: 'Diapositiva anterior / siguiente', kAlt: 'Arrastrar sin guías',
    kShift: 'Girar de 15° en 15°', kWheel: 'Escalar la parte bajo el ratón', kPaste: 'Pegar una foto en la parte elegida',
    tokenHint: 'Los colores de marca cambian solos si cambias la marca.', custom: 'Otro color', clear: 'Ninguno',
    front: 'Traer al frente', back: 'Enviar al fondo', lock: 'Bloquear / desbloquear (la IA tampoco la moverá)', remove: 'Borrar',
    addText: '+ Texto', addLogo: '+ Logo', addImage: '+ Imagen', newText: 'Texto nuevo', noLogo: 'Tu marca todavía no tiene logo.',
    extraText: 'Texto añadido', formats: 'Formatos', formatsTitle: 'El mismo diseño en otro formato', formatsHelp: 'Un diseño nuevo con los mismos textos, fotos y colores, en una plantilla del mismo tipo.',
    noTemplate: 'no hay plantilla de este tipo en este formato: pídeselo a la IA', variantDone: 'Diseño nuevo {d} listo',
    review: 'Revisión automática', reviewOk: 'Sin problemas en el último PNG.', reviewOld: 'Del último PNG: pulsa Exportar PNG para revisar otra vez.',
    f916: 'Story / reel', f45: 'Post / carrusel', f11: 'Cuadrado', f169: 'Banner / portada', locked: 'bloqueada',
    makeWithTemplate: 'Crear', adapt: 'Adaptar lienzo automáticamente', adaptHelp: 'La misma plantilla en el lienzo nuevo. Después retoca a mano lo que salga en rojo.',
    copyPrompt: 'Copiar prompt para pedirlo a la IA', promptCopied: 'Prompt copiado. Pégalo en tu chat de Claude / Codex',
    promptText: 'Adapta el diseño "{t}" ({d}) de la campaña "{c}" al formato {n} {f} ({w}x{h}) manteniendo los textos, la foto y los colores de mi marca.',
    noTemplateShort: 'No hay plantilla de este tipo en este formato.', current: 'actual', adaptedDone: 'Diseño nuevo {d} listo: revisa lo que salga en rojo',
    myBrand: 'Mi marca', myBrandHelp: 'La IA también las ve: dile en el chat «pon mi sello» o «usa la foto de la tienda».',
    logos: 'Logos', logoMain: 'Logo principal', logoLight: 'Logo blanco (para fondos oscuros)', upload: 'Subir', removeIt: 'Quitar',
    library: 'Biblioteca de imágenes', addPicture: '+ Añadir imagen', pictureName: 'Nombre corto para esta imagen (p. ej. Foto tienda)',
    fromBrand: '🎨 De mi marca', pickPicture: 'Elige una imagen', uploadNew: 'Subir un archivo nuevo', manageBrand: 'Abrir Mi marca',
    emptyLibrary: 'Tu marca todavía no tiene imágenes guardadas.', brandUpdated: 'Marca actualizada', openBrand: 'Abrir Mi marca (logos e imágenes)',
    wheelKey: 'Rueda', language: 'Idioma', versions: 'Versiones', resetHelp: 'Restablecer esta diapositiva: quita sus movimientos, estilos y colores', saveVersion: '+ Guardar versión', saveVersionHelp: 'Guarda esta versión tal cual y sigue en una copia (v2, v3…): prueba cosas sin miedo.',
    savingHelp: 'Se guarda automáticamente en tu disco con cada cambio.', savedLong: 'Cambios guardados', render: 'Exportar PNG',
    renderHelp: 'Genera y descarga la imagen final en alta calidad', staleHelp: 'El PNG es más antiguo que lo que ves: vuelve a exportar.',
    versionSaved: 'Versión {d} guardada: ahora trabajas en ella', binHelp: 'Lo que borras espera aquí 30 días y después se elimina.',
    bin: 'Papelera', menu: 'Más acciones', rename: 'Renombrar', renameDesc: 'Nombre y descripción', duplicateCampaign: 'Duplicar',
    archive: 'Archivar', unarchive: 'Restaurar', toBin: 'Eliminar', restore: 'Restaurar', deleteForever: 'Eliminar definitivamente',
    confirmBin: '¿Mover «{n}» a la papelera? Puedes restaurarlo ahí durante 30 días.', confirmForever: '¿Eliminar «{n}» definitivamente? No se puede deshacer.',
    nameLabel: 'Nombre', descLabel: 'Descripción (1-2 líneas)', cancel: 'Cancelar', ok: 'Aceptar', archivedTag: 'archivado',
    archiveHelp: '¿Archivar «{n}»? Sale de la lista (puedes restaurarla). En tu próximo chat la IA escribe su resumen y aprende de ella.',
    versionName: 'Nombre de esta versión', slidesN: '{n} diapositivas', slidesShort: '{n} diap.', slide1: '1 diapositiva', copyOf: 'copia de {d}', formatOfDesign: '{f}',
    archivedDone: 'Archivado', restoredDone: 'Restaurado', binDone: 'Movido a la papelera', deletedDone: 'Eliminado', copyDone: 'Copia lista',
  },
} satisfies Record<Lang, Record<string, string>>;

export type TextKey = keyof typeof TEXT.en;
/** A word in the given language, with English as the fallback. */
export function translate(lang: Lang, k: string): string {
  return (TEXT[lang] as Record<string, string>)[k] ?? (TEXT.en as Record<string, string>)[k] ?? k;
}
