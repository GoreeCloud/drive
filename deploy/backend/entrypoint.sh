#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Entry point of the backend-only image. "server" starts only after the
# effective configuration has been admitted; there is no way to skip the check.
set -eu
umask 077

# Whole days after which something in the trash is deleted for good. 0 or empty: never.
# Without this the storage service would have a rule of its own.
case "${DRIVE_TRASH_DAYS:=0}" in
0) ;;
0* | *[!0-9]* | ?????*)
	echo "refused: DRIVE_TRASH_DAYS must be a number of days up to 9999" >&2
	exit 1
	;;
esac
STORAGE_USERS_PURGE_TRASH_BIN_PERSONAL_DELETE_BEFORE="$((DRIVE_TRASH_DAYS * 24))h"
STORAGE_USERS_PURGE_TRASH_BIN_PROJECT_DELETE_BEFORE="$STORAGE_USERS_PURGE_TRASH_BIN_PERSONAL_DELETE_BEFORE"
export STORAGE_USERS_PURGE_TRASH_BIN_PERSONAL_DELETE_BEFORE STORAGE_USERS_PURGE_TRASH_BIN_PROJECT_DELETE_BEFORE

case "${1:-}" in
init)
	# Creates the random internal secrets once. Refuses to replace existing ones.
	opencloud init --insecure no --quiet --config-path "$OC_CONFIG_DIR"
	opencloud deployment proxy-config > "$OC_CONFIG_DIR/proxy.yaml"
	;;
routes)
	# After an upgrade: replaces the reviewed routes and role mapping, no secrets.
	opencloud deployment proxy-config > "$OC_CONFIG_DIR/proxy.yaml.new"
	mv "$OC_CONFIG_DIR/proxy.yaml.new" "$OC_CONFIG_DIR/proxy.yaml"
	;;
check | server)
	if [ ! -s "$OC_CONFIG_DIR/opencloud.yaml" ] || [ ! -s "$OC_CONFIG_DIR/proxy.yaml" ]; then
		echo "refused: configuration is missing, run the init command once" >&2
		exit 1
	fi
	OC_RUN_SERVICES="${OC_RUN_SERVICES:-$(opencloud deployment services)}"
	export OC_RUN_SERVICES
	opencloud deployment check
	[ "$1" = check ] || {
		# Abandoned uploads expire after a day but keep their space until removed.
		while sleep "${DRIVE_TIDY_SECONDS:-21600}"; do
			opencloud storage-users uploads sessions --expired --processing=false --clean --json > /dev/null || true
			# Also for files which do not change any more. The present content is never touched.
			[ -z "${STORAGE_USERS_REVISIONS_CLEANUP_STRATEGY:-}" ] ||
				opencloud storage-users revisions cleanup --all --shuffle --timeout 1h --allow-local-cache --json > /dev/null || true
			[ "$DRIVE_TRASH_DAYS" = 0 ] || opencloud storage-users trash-bin purge-expired > /dev/null || true
		done &
		exec opencloud server
	}
	;;
healthy)
	# The proxy answers before the services behind it do.
	for service in proxy frontend graph storage-users; do
		opencloud "$service" health
	done
	;;
*)
	echo "usage: drive-backend init|routes|check|server|healthy" >&2
	exit 64
	;;
esac
