#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Builds GoreeMark's module for web apps from the pinned source and checks its fingerprint.
# Needs git and rustup, or --docker for Docker only. The container image does the same.
set -eu
cd "$(dirname "$0")"
of() { sed -n "s/^ *\"$1\": \"\([^\"]*\)\".*/\1/p" SOURCE.json; }
repository="$(of repository)" revision="$(of revision)" want="$(of goreemark_web.wasm)"
if [ -f goreemark_web.wasm ] && [ "$(sha256sum < goreemark_web.wasm | cut -c1-64)" = "$want" ]; then exit 0; fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
if [ "${1:-}" = --docker ]; then
	docker build -q -f ../../deploy/backend/Dockerfile --target goreemark --output "type=local,dest=$work" ../.. > /dev/null
	made="$work/goreemark_web.wasm"
else
	git init -q "$work/source"
	git -C "$work/source" fetch -q --depth 1 "$repository" "$revision"
	git -C "$work/source" checkout -q --detach FETCH_HEAD
	[ "$(git -C "$work/source" rev-parse HEAD)" = "$revision" ]
	rustup toolchain install 1.99.1 --profile minimal --target wasm32-unknown-unknown > /dev/null
	CARGO_TARGET_DIR="$work/target" sh "$work/source/web/build.sh" > /dev/null
	made="$work/target/wasm32-unknown-unknown/web/goreemark_web.wasm"
fi
have="$(sha256sum < "$made" | cut -c1-64)"
[ "$have" = "$want" ] || { echo "the module is not the reviewed one: $have" >&2; exit 1; }
cp "$made" goreemark_web.wasm
