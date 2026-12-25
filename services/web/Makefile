SHELL := bash
NAME := web

ifneq (, $(shell command -v go 2> /dev/null)) # suppress `command not found warnings` for non go targets in CI
include ../../.bingo/Variables.mk
endif

include ../../.make/default.mk
include ../../.make/go.mk
include ../../.make/release.mk
include ../../.make/docs.mk

# GoreeCloud Drive owns its UI separately. No upstream UI acquisition.
.PHONY: node-generate-prod node-generate-dev
node-generate-prod node-generate-dev:
	@echo "No bundled upstream UI; provide separately reviewed first-party assets if needed."
