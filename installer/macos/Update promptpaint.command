#!/bin/bash
# Double-click: downloads the newest promptpaint installer and opens it.
APP="/Applications/promptpaint/app"
"$APP/runtime/node" "$APP/bin/promptpaint.js" update --dialog
echo "You can close this window. / Ya puedes cerrar esta ventana."
