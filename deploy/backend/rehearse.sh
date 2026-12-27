#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Rehearses the backend-only container on an isolated network with synthetic
# identities and data: refusals before start, access control, restart,
# recovery of destroyed volumes from an archive, and the first-party web client
# in a real browser. Needs Node 24 and Chrome or Chromium (GC_CHROME_BIN).
# Removes everything it created.
# Usage: deploy/backend/rehearse.sh [--no-build]
set -euo pipefail
cd "$(dirname "$0")"

export COMPOSE_PROJECT_NAME=goreecloud-drive-rehearsal
export DRIVE_IMAGE="${DRIVE_IMAGE:-goreecloud-drive-backend:rehearsal}"
export DRIVE_WEB_IMAGE="${DRIVE_WEB_IMAGE:-goreecloud-drive-web:rehearsal}"
export DRIVE_URL=https://drive.fixture.test
export DRIVE_OIDC_ISSUER=https://id.fixture.test:8443
export DRIVE_OIDC_AUDIENCE=drive-fixture
archive_volume="${COMPOSE_PROJECT_NAME}_archive"

compose() { docker compose --env-file /dev/null -f compose.yaml -f compose.rehearsal.yaml "$@"; }
step() { printf '\n== %s\n' "$*"; }
die() { printf 'FAIL %s\n' "$*" >&2; exit 1; }

existing="$(docker ps -aq --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME"; docker volume ls -q --filter "name=^${COMPOSE_PROJECT_NAME}_")"
[[ -z "$existing" ]] || die "a previous rehearsal still exists; inspect and remove it first"

cleanup() {
	local status=$?
	if (( status != 0 )); then compose logs --no-color --tail 60 backend web 2>&1 | cut -c1-600 || true; fi
	compose --profile setup --profile probe down --volumes --timeout 60 >/dev/null 2>&1 || true
	docker volume rm "$archive_volume" >/dev/null 2>&1 || true
	exit "$status"
}
trap cleanup EXIT

if [[ "${1:-}" != --no-build ]]; then
	step "build"
	compose --profile setup --profile probe build
fi

backend_check() { compose run --rm --no-deps -T "$@" backend check; }
browser() {
	local provider pin
	provider="$(compose ps -q provider)"
	pin="$(docker cp "$provider:/fixture/spki.txt" - | tar -xO)"
	DRIVE_WEB_CONTAINER="$(compose ps -q web)" node browser-rehearsal.mjs "$(docker inspect -f "{{(index .NetworkSettings.Networks \"${COMPOSE_PROJECT_NAME}_edge\").IPAddress}}" "$provider")" "$pin" "$@"
}
refused() {
	local name="$1"; shift
	if backend_check "$@" >/dev/null 2>&1; then die "accepted: $name"; fi
	echo "ok   refused: $name"
}
# One-off helper with only the named volumes, no network and the image's user.
volumes() {
	docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
		-v "${COMPOSE_PROJECT_NAME}_config:/etc/opencloud$1" -v "${COMPOSE_PROJECT_NAME}_data:/var/lib/opencloud$1" \
		-v "$archive_volume:/archive$2" --entrypoint /bin/bash "$DRIVE_IMAGE" -euo pipefail -c "$3"
}

step "initialise once"
compose up -d --no-build provider
refused "missing configuration"
compose --profile setup run --rm -T init
if compose --profile setup run --rm -T init >/dev/null 2>&1; then die "init replaced existing secrets"; fi
echo "ok   second init refused"
compose --profile setup run --rm -T --entrypoint /bin/sh init -c 'sed -i "s,/data/\$,/older/," "$OC_CONFIG_DIR/proxy.yaml"'
refused "routes of an older version"
compose --profile setup run --rm -T init routes

step "admission"
backend_check
refused "any audience" -e PROXY_OIDC_AUDIENCES=
refused "misspelled service" -e OC_RUN_SERVICES=graph,gatway
refused "everyone is a user" -e PROXY_ROLE_ASSIGNMENT_DRIVER=default
refused "reassignable account name" -e PROXY_USER_OIDC_CLAIM=preferred_username
refused "unverified provider certificate" -e OC_INSECURE=true
refused "password sign-in" -e PROXY_ENABLE_BASIC_AUTH=true
refused "previews on the disk" -e WEBDAV_THUMBNAILS_CACHE_BACKEND=file
refused "unlimited previews" -e THUMBNAILS_MAX_CONCURRENT_REQUESTS=0
refused "versions deleted at once" -e STORAGE_USERS_REVISIONS_CLEANUP_STRATEGY=0d
refused "a rule by number of versions" -e STORAGE_USERS_REVISIONS_CLEANUP_STRATEGY=3
refused "a program named by something else than its account" -e DRIVE_PROGRAM_ACCOUNTS=somebody
refused "an owner of programs named by something else than the account" -e DRIVE_PROGRAM_OWNER=somebody
refused "public links" -e OC_DISABLE_NEW_PUBLIC_LINKS=false

step "start and seed"
compose up -d --no-build --wait backend
compose --profile probe run --rm -T probe probe --phase seed

step "a limit for spaces which already exist"
export DRIVE_SPACE_BYTES=300000000 DRIVE_VERSION_DAYS=90 DRIVE_TRASH_DAYS=90
compose up -d --no-build --wait backend

step "browser: sign-in and changes"
compose up -d --no-build --wait web
browser
# The rehearsed 100 MiB file was deleted for good: no copy and no trash entry may be left.
if [[ -n "$(compose exec -T backend find /var/lib/opencloud/storage/users -size +50M)" ]]; then die "deleted content still uses space"; fi
echo "ok   space of deleted content is free"
if compose exec -T backend test -e /var/lib/opencloud/thumbnails; then die "previews were written to the disk"; fi
echo "ok   previews are kept in memory only"

step "earlier versions are deleted by age"
versions() { compose exec -T backend find /var/lib/opencloud/storage/users -type f -name '*.REV.*' -not -name '*.mpk' -not -name '*.mlock' | wc -l; }
present() { compose exec -T backend sh -c 'find /var/lib/opencloud/storage/users/users -type f -not -path "*/.oc-*" -print0 | sort -z | xargs -0 sha256sum' | sha256sum; }
kept="$(versions)" content="$(present)"
(( kept >= 2 )) || die "expected earlier versions, found $kept"
# As the container does it by itself, with the rule of this deployment.
compose exec -T backend opencloud storage-users revisions cleanup --all --allow-local-cache --json >/dev/null
[[ "$(versions)" == "$kept" ]] || die "a version was deleted before its time"
echo "ok   $kept earlier versions stay for $DRIVE_VERSION_DAYS days"
# The same command with a rule whose time is over. A version which a restore replaced stays.
compose exec -T backend opencloud storage-users revisions cleanup --all --allow-local-cache --strategy 1s --json >/dev/null
left="$(versions)"
(( left < kept && left >= 1 )) || die "$left of $kept versions are left"
[[ "$(present)" == "$content" ]] || die "the present content of a file changed"
echo "ok   versions whose time is over are gone ($left of $kept left), all files are unchanged"

step "the trash is emptied by age"
infos() { compose exec -T backend sh -c 'find /var/lib/opencloud/storage/users -name "*.trashinfo" | sort'; }
# Three things more in the trash of alice. They get dates before and after the limit.
compose --profile probe run --rm -T probe probe --phase trash
mapfile -t binned < <(infos)
mine() { compose exec -T backend sh -c 'grep -lE "^Path=.*old( |%20)$1" /var/lib/opencloud/storage/users/users/*/.Trash/info/*.trashinfo' sh "$1"; }
aged() { compose exec -T backend sed -i "s/^DeletionDate=.*/DeletionDate=$(date -u -d "$2 days ago" +%Y-%m-%dT%H:%M:%S)/" "$1"; }
# As the container does it by itself, with the rule of this deployment.
tidy() {
	compose exec -T backend opencloud storage-users trash-bin purge-expired >/dev/null
	for _ in $(seq 30); do [[ "$(infos | wc -l)" != "$1" ]] || break; sleep 1; done
	sleep 2
}
# Every file outside the trash, with its content.
outside() { compose exec -T backend sh -c 'find /var/lib/opencloud/storage/users/users -type f -not -path "*/.oc-*" -not -path "*/.Trash/*" -print0 | sort -z | xargs -0 sha256sum'; }
one="$(mine one)" two="$(mine two)" folder="$(mine folder)" content="$(outside)"
[[ -n "$one" && -n "$two" && -n "$folder" ]] || die "the three things are not in the trash"
(( $(wc -l <<<"$content") >= 5 )) || die "too few files to compare"
for info in "${binned[@]}"; do aged "$info" 89; done
aged "$one" 91
tidy $(( ${#binned[@]} - 1 ))
[[ "$(infos)" == "$(printf '%s\n' "${binned[@]}" | grep -vxF "$one")" ]] || die "not exactly the oldest thing left the trash"
echo "ok   what is older than $DRIVE_TRASH_DAYS days left the trash, $(( ${#binned[@]} - 1 )) younger things stay"
aged "$two" 91
aged "$folder" 400
tidy $(( ${#binned[@]} - 3 ))
[[ "$(infos)" == "$(printf '%s\n' "${binned[@]}" | grep -vxF -e "$one" -e "$two" -e "$folder")" ]] || die "not exactly the older things left the trash"
[[ "$(outside)" == "$content" ]] || die "emptying the trash changed files"
echo "ok   a folder goes by age too, all files outside the trash are unchanged"

step "restart"
compose stop backend
compose up -d --no-build --wait backend
compose --profile probe run --rm -T probe probe --phase verify

step "back up, destroy and restore"
compose stop backend
# The storage driver keeps metadata in extended attributes: an archive without them is not a backup.
docker volume create "$archive_volume" >/dev/null
# A new volume takes over the ownership of the image directory it is first attached to.
docker run --rm --network none --cap-drop ALL -v "$archive_volume:/var/lib/opencloud" --entrypoint /bin/true "$DRIVE_IMAGE"
volumes :ro "" 'cd / && tar --xattrs --xattrs-include="user.*" -cf /archive/drive.tar etc/opencloud var/lib/opencloud && sha256sum /archive/drive.tar > /archive/drive.tar.sha256'
compose rm -sf backend >/dev/null
docker volume rm "${COMPOSE_PROJECT_NAME}_config" "${COMPOSE_PROJECT_NAME}_data" >/dev/null
echo "ok   volumes destroyed"
compose create --no-build backend >/dev/null 2>&1
volumes "" :ro 'sha256sum -c /archive/drive.tar.sha256 && tar --xattrs --xattrs-include="user.*" -C / -xpf /archive/drive.tar'
compose up -d --no-build --wait backend
compose --profile probe run --rm -T probe probe --phase verify
browser recovered

step "a program in a whole space"
DRIVE_PROGRAM_ACCOUNTS="$(docker cp "$(compose ps -q provider):/fixture/state.json" - | tar -xO | sed -nE 's/.*"BobID":"([0-9a-f-]{36})".*/\1/p')"
[[ -n "$DRIVE_PROGRAM_ACCOUNTS" ]] || die "the account of the program is unknown"
DRIVE_PROGRAM_OWNER="$(docker cp "$(compose ps -q provider):/fixture/state.json" - | tar -xO | sed -nE 's/.*"AliceID":"([0-9a-f-]{36})".*/\1/p')"
[[ -n "$DRIVE_PROGRAM_OWNER" ]] || die "the owner of the program is unknown"
export DRIVE_PROGRAM_ACCOUNTS DRIVE_PROGRAM_OWNER
compose up -d --no-build --wait backend
compose --profile probe run --rm -T probe probe --phase program

step "logs"
logs="$(compose logs --no-color backend web)"
if grep -Eq 'eyJ[A-Za-z0-9_-]{20,}\.' <<<"$logs"; then die "a token was logged"; fi
if grep -Eq '[?&]code=' <<<"$logs"; then die "an authorization code was logged"; fi
echo "ok   no token or authorization code in the logs"
docker stats --no-stream --format 'info {{.Name}}: memory {{.MemUsage}}, processes {{.PIDs}}' "$(compose ps -q backend)" "$(compose ps -q web)"

step "rehearsal passed"
