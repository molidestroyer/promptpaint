#!/bin/bash
# Double-click: removes promptpaint from the AI apps and deletes /Applications/promptpaint.
# Your brands, campaigns and images in ~/promptpaint stay.
APP="/Applications/promptpaint/app"
"$APP/runtime/node" "$APP/bin/promptpaint.js" uninstall --close-apps --dialog
osascript -e 'do shell script "rm -rf /Applications/promptpaint; pkgutil --forget io.github.molidestroyer.promptpaint >/dev/null 2>&1; true" with administrator privileges'
echo "promptpaint se ha quitado. Ya puedes cerrar esta ventana. / promptpaint was removed. You can close this window."
