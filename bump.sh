#!/bin/sh
# Neue Version: alle ?v=N, APP_VERSION und version.json hochzählen.
set -e; cd "$(dirname "$0")"
old=$(grep -o '"v": [0-9]*' version.json | grep -o '[0-9]*'); new=$((old + 1))
sed -i "s/?v=$old/?v=$new/g" index.html app.js store.js logic.js
sed -i "s/const APP_VERSION = $old;/const APP_VERSION = $new;/" app.js
echo "{ \"v\": $new }" > version.json; echo "Version $new"
