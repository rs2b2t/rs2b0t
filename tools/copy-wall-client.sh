#!/bin/sh
set -eu
dest=$1
shift
for asset in out/wall-*.js out/wall-*.js.map; do
    [ -f "$dest/${asset##*/}" ] || {
        cp "$asset" "$dest/${asset##*/}.$$"
        mv "$dest/${asset##*/}.$$" "$dest/${asset##*/}"
    }
done
for asset in "$@" out/botclient.js.map out/botclient.js out/scripts.json; do
    cp "$asset" "$dest/${asset##*/}.$$"
    mv "$dest/${asset##*/}.$$" "$dest/${asset##*/}"
done
