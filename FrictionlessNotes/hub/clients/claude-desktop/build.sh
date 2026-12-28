#!/bin/sh
# Build with @anthropic-ai/mcpb 2.1.2. ImageMagick draws an optional icon.
set -eu
cd "$(dirname "$0")"
mkdir -p ../../dist
out="$PWD/../../dist/Frictionless-PM.mcpb"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/server"
cp manifest.json README.md "$stage/"
cp server/index.cjs "$stage/server/"
if command -v magick >/dev/null 2>&1; then
  magick -size 384x384 xc:none -fill '#143b3d' -draw 'roundrectangle 0,0 383,383 88,88' \
    -fill none -stroke '#e4f6e6' -strokewidth 30 \
    -draw 'stroke-linecap round stroke-linejoin round polyline 120,288 120,100 276,100 line 120,192 200,192' \
    -stroke '#70ddae' -draw 'stroke-linecap round stroke-linejoin round polyline 196,260 228,292 296,208' \
    -resize 512x512 -strip "PNG32:$stage/icon.png"
  node -e 'const fs=require("node:fs"),p=process.argv[1];const m=JSON.parse(fs.readFileSync(p));m.icon="icon.png";fs.writeFileSync(p, JSON.stringify(m,null,2)+"\n")' "$stage/manifest.json"
fi
mcpb validate "$stage/manifest.json"
mcpb pack "$stage" "$out"
mcpb info "$out"
