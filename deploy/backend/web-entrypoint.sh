#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Limits the browser client to this origin and the identity provider's origin.
set -eu
DRIVE_OIDC_ORIGIN="$(printf '%s' "${DRIVE_OIDC_ISSUER:?}" | sed -n -E 's#^(https://[A-Za-z0-9.-]+(:[0-9]{1,5})?)(/[^[:space:]"'"'"';,]*)?$#\1#p')"
if [ -z "$DRIVE_OIDC_ORIGIN" ]; then
	echo "refused: DRIVE_OIDC_ISSUER must be an https URL" >&2
	exit 1
fi
export DRIVE_OIDC_ORIGIN
# The page tells people how long earlier versions are kept. 0 stands for "always".
case "${DRIVE_VERSION_DAYS:=0}" in
*[!0-9]* | ?????*)
	echo "refused: DRIVE_VERSION_DAYS must be a number of days up to 9999" >&2
	exit 1
	;;
esac
export DRIVE_VERSION_DAYS
# The same for what is in the trash.
case "${DRIVE_TRASH_DAYS:=0}" in
*[!0-9]* | ?????*)
	echo "refused: DRIVE_TRASH_DAYS must be a number of days up to 9999" >&2
	exit 1
	;;
esac
export DRIVE_TRASH_DAYS
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
