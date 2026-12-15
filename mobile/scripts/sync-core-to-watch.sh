#!/bin/sh
# Copies the pure Swift logic the Apple Watch app needs out of the shared
# adagio-core module into the Watch target (and its mirror folder).
#
# Why a copy: the Watch target is a plain Xcode folder, not a CocoaPods
# target, so it can't import the AdagioCore pod. Edit the ORIGINAL in
# mobile/modules/adagio-core/ios/src/, then run this from mobile/:
#
#   sh scripts/sync-core-to-watch.sh
set -e
cd "$(dirname "$0")/.."
SRC="modules/adagio-core/ios/src"
FILES="BeatSchedule.swift SwimRhythm.swift"
for dest in "ios/Adagio Watch Connection Watch App" "watch-app"; do
  for f in $FILES; do
    {
      echo "// COPY of mobile/modules/adagio-core/ios/src/$f — do not edit here."
      echo "// Edit the original, then run: sh mobile/scripts/sync-core-to-watch.sh"
      echo
      cat "$SRC/$f"
    } > "$dest/Core-$f"
  done
done
echo "Synced: $FILES"
