#!/usr/bin/env bash
# Encrypts the built clips (public/anims/, from build.sh) into tools/anims/clips.tar.gz.enc, the copy the repository
# holds: the clips come from Mixamo, whose terms don't allow giving the files away, and the repository is public, so
# it keeps them only encrypted. The deploy (.github/workflows/deploy.yml) decrypts them with the repository secret
# ANIMS_KEY, which is the key in tools/anims/.key (gitignored; made here the first time).
#   tools/anims/build.sh && tools/anims/seal.sh       (then commit tools/anims/clips.tar.gz.enc)
# To unpack them yourself (a fresh clone, say): tools/anims/seal.sh --open
set -euo pipefail
cd "$( dirname "$0" )/../.."
KEY=tools/anims/.key OUT=tools/anims/clips.tar.gz.enc
if [ "${1:-}" = "--open" ]; then
	openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:"$KEY" -in "$OUT" | tar xzf - -C public
	echo "unpacked into public/anims/"; exit 0
fi
[ -f "$KEY" ] || { umask 077; openssl rand -base64 32 > "$KEY"; echo "made a new key: $KEY (put it in the repository secret ANIMS_KEY)"; }
tar czf - -C public anims | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass file:"$KEY" -out "$OUT"
echo "sealed public/anims/ into $OUT ($( wc -c < "$OUT" ) bytes)"
