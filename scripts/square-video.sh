#!/bin/sh
# Makes a 1080x1080 MP4 from a 1080x1920 Share export: the card sharp in the middle, over a
# blurred, darkened copy of itself. Needs ffmpeg.   sh scripts/square-video.sh in.mp4 out.mp4
set -eu
[ $# -eq 2 ] || { echo "Usage: sh scripts/square-video.sh in.mp4 out.mp4" >&2; exit 2; }
ffmpeg -v error -y -i "$1" -filter_complex \
  "[0:v]split=2[a][b];[a]scale=1080:1920,crop=1080:1080,gblur=sigma=45,eq=brightness=-0.12:saturation=0.9[bg];[b]scale=-2:1016[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]" \
  -map "[v]" -an -c:v libx264 -preset medium -crf 18 -r 30 -movflags +faststart "$2"
