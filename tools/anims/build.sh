#!/usr/bin/env bash
# Builds public/anims/female.json and male.json from the Mixamo downloads (FBX Binary, Without Skin, 30 fps):
#   tools/anims/build.sh [dir]      (dir: default ~/Downloads/mixamo)
#   then tools/anims/seal.sh, which encrypts them for the repository and the deploy (see there)
# The dir holds "Female Locomotion Pack.zip", "Male Locomotion Pack.zip" and the single clips, as Mixamo names them;
# and the weapon packs, if there ("Pro Sword and Shield Pack.zip", "Great Sword Pack.zip", "Pro Magic Pack.zip"): sword.json,
# greatsword.json, magic.json
# (one set each for every body: the clips swap in while she holds that weapon, character.js)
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
	"climbUp=$SRC/Climbing Up Wall.fbx"
	"climbDown=$SRC/Climbing Down Wall.fbx"
	"climbTop=$SRC/Climbing To Top.fbx"
	"die=$SRC/Dying Backwards.fbx"
	"sitIdle=$SRC/Sitting Idle.fbx"
	"standUp=$SRC/Standing Up.fbx"
)
cd "$HERE/../.."
node tools/anims/convert.mjs female "$TMP/f" idle=idle.fbx walk=walking.fbx run=running.fbx jump=jump.fbx \
	strafeL="left strafe walk.fbx" strafeR="right strafe walk.fbx" "${SHARED[@]}" 2>&1 | grep -v Warning
node tools/anims/convert.mjs male "$TMP/m" idle=idle.fbx walk=walking.fbx run="standard run.fbx" jump=jump.fbx \
	strafeL="left strafe walking.fbx" strafeR="right strafe walking.fbx" "${SHARED[@]}" 2>&1 | grep -v Warning

# the weapons (where their packs were downloaded): moving, attacks that stay in place (the packs' spinning ones would
# fight the controls), block, hit, draw
if [ -f "$SRC/Pro Sword and Shield Pack.zip" ]; then
	unzip -oq "$SRC/Pro Sword and Shield Pack.zip" -d "$TMP/s"
	node tools/anims/convert.mjs sword "$TMP/s" idle="sword and shield idle.fbx" walk="sword and shield walk.fbx" run="sword and shield run.fbx" \
		back="sword and shield walk (2).fbx" backRun="sword and shield run (2).fbx" \
		strafeL="sword and shield strafe (2).fbx" strafeR="sword and shield strafe.fbx" strafeRunL="sword and shield strafe (3).fbx" strafeRunR="sword and shield strafe (4).fbx" \
		slash1="sword and shield slash.fbx" slash2="sword and shield attack (4).fbx" slash3="sword and shield slash (3).fbx" \
		block="sword and shield block.fbx" blockIdle="sword and shield block idle.fbx" impact="sword and shield impact.fbx" draw="draw sword 1.fbx" \
		die="sword and shield death.fbx" die2="sword and shield death (2).fbx" 2>&1 | grep -v Warning
fi
if [ -f "$SRC/Great Sword Pack.zip" ]; then
	unzip -oq "$SRC/Great Sword Pack.zip" -d "$TMP/g"
	node tools/anims/convert.mjs greatsword "$TMP/g" idle="great sword idle.fbx" walk="great sword walk.fbx" run="great sword run (2).fbx" \
		back="great sword walk (2).fbx" backRun="great sword run.fbx" \
		strafeL="great sword strafe.fbx" strafeR="great sword strafe (2).fbx" strafeRunL="great sword strafe (3).fbx" strafeRunR="great sword strafe (4).fbx" \
		slash1="great sword slash.fbx" slash2="great sword attack.fbx" slash3="great sword slash (3).fbx" \
		blockIdle="great sword blocking (2).fbx" impact="great sword impact.fbx" draw="draw a great sword 1.fbx" \
		slashJump="great sword jump attack.fbx" die="two handed sword death.fbx" die2="two handed sword death (2).fbx" 2>&1 | grep -v Warning
fi
# magic: its stance's moves, two one-handed casts and the two-handed area attack (the combo: two bolts, then the nova,
# game.js), its block (the barrier), a hit, its deaths
if [ -f "$SRC/Pro Magic Pack.zip" ]; then
	unzip -oq "$SRC/Pro Magic Pack.zip" -d "$TMP/mg"
	node tools/anims/convert.mjs magic "$TMP/mg" idle="standing idle.fbx" walk="Standing Walk Forward.fbx" run="Standing Run Forward.fbx" \
		back="Standing Walk Back.fbx" backRun="Standing Run Back.fbx" \
		strafeL="Standing Walk Left.fbx" strafeR="Standing Walk Right.fbx" strafeRunL="Standing Run Left.fbx" strafeRunR="Standing Run Right.fbx" \
		slash1="Standing 1H Magic Attack 01.fbx" slash2="Standing 1H Magic Attack 02.fbx" slash3="Standing 2H Magic Area Attack 01.fbx" \
		block="Standing Block Start.fbx" blockIdle="Standing Block Idle.fbx" impact="Standing React Small From Front.fbx" \
		die="Standing React Death Backward.fbx" die2="Standing React Death Forward.fbx" 2>&1 | grep -v Warning
fi
