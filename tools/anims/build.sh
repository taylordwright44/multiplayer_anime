#!/usr/bin/env bash
# Builds public/anims/female.json and male.json from the Mixamo downloads (FBX Binary, Without Skin, 30 fps):
#   tools/anims/build.sh [dir]      (dir: default ~/Downloads/mixamo)
#   then tools/anims/seal.sh, which encrypts them for the repository and the deploy (see there)
# The dir holds "Female Locomotion Pack.zip", "Male Locomotion Pack.zip" and the single clips, as Mixamo names them.
set -euo pipefail
SRC="${1:-$HOME/Downloads/mixamo}"
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
unzip -oq "$SRC/Female Locomotion Pack.zip" -d "$TMP/f"
unzip -oq "$SRC/Male Locomotion Pack.zip" -d "$TMP/m"
# the clips both sets share
SHARED=(
	"sprint=$SRC/Sprint.fbx"
	"runJump=$SRC/Running Jump.fbx"
	"fall=$SRC/Falling Idle.fbx"
	"hardLand=$SRC/Hard Landing.fbx"
	"punch=$SRC/Punching.fbx"
	"swim=$SRC/Swimming.fbx"
	"tread=$SRC/Treading Water.fbx"
	"crouchIdle=$SRC/Crouching Idle.fbx"
	"crouchWalk=$SRC/Crouched Walking.fbx"
	"roll=$SRC/Sprinting Forward Roll.fbx"
	"fly=$SRC/Flying.fbx"
	"back=$SRC/Run Backward.fbx"
)
cd "$HERE/../.."
node tools/anims/convert.mjs female "$TMP/f" idle=idle.fbx walk=walking.fbx run=running.fbx jump=jump.fbx \
	strafeL="left strafe walk.fbx" strafeR="right strafe walk.fbx" "${SHARED[@]}" 2>&1 | grep -v Warning
node tools/anims/convert.mjs male "$TMP/m" idle=idle.fbx walk=walking.fbx run="standard run.fbx" jump=jump.fbx \
	strafeL="left strafe walking.fbx" strafeR="right strafe walking.fbx" "${SHARED[@]}" 2>&1 | grep -v Warning
