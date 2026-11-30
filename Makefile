# Remiel - build and release. Linux (or any shell with GNU make and Docker). Windows: see README.md.
IMAGE      ?= remiel
ALLOW_STUB ?= 0
NODE       ?= node
PYTHON     ?= python
PKG_ASSETS := dist/assets
IMG_ASSETS := dist/assets-docker
# Pass FETCH= to forbid downloads and use only the local cache (REMIEL_CACHE or <main checkout>/.cache).
FETCH      ?= --fetch
# Extra arguments for the offline package, e.g. PACKAGE_ARGS="--data-date 2026-11-27".
PACKAGE_ARGS ?=

.PHONY: all deps ci test eval fetch-models assets-docker docker-build docker-build-fetch docker-test package package-draft package-verify release clean

all: deps ci docker-build docker-test

deps:
	npm ci --no-audit --no-fund

ci:
	npm run ci

test: ci

# Validation metrics (stream QA, tools/eval).
eval:
	$(PYTHON) tools/eval/evaluate.py --split val --cli '$(NODE) apps/cli/src/main.ts'

fetch-models:
	$(NODE) tools/package/src/stage-assets.ts --out $(PKG_ASSETS) --clean $(FETCH)

assets-docker:
	$(NODE) tools/package/src/stage-assets.ts --target docker --out $(IMG_ASSETS) --clean --allow-lexical

docker-build: assets-docker
	DOCKER_BUILDKIT=1 docker build --build-context assets=$(IMG_ASSETS) --build-arg ALLOW_STUB=$(ALLOW_STUB) -t $(IMAGE) .

# Build without host artifacts, downloading the pinned model in Docker.
docker-build-fetch:
	DOCKER_BUILDKIT=1 docker build --build-arg FETCH_MODELS=1 --build-arg ALLOW_STUB=$(ALLOW_STUB) -t $(IMAGE) .

docker-test:
	$(NODE) tools/package/src/docker-smoke.ts --image $(IMAGE) $(if $(filter 1,$(ALLOW_STUB)),--allow-stub)

package: fetch-models
	$(NODE) tools/package/src/cli.ts build --release --assets $(PKG_ASSETS) $(PACKAGE_ARGS)

# Same files, missing pieces become warnings. Never submit a draft.
package-draft: fetch-models
	$(NODE) tools/package/src/cli.ts build --assets $(PKG_ASSETS) $(PACKAGE_ARGS)

# make package-verify DIR=path/to/unpacked/remiel-offline-<version>
package-verify:
	$(NODE) tools/package/src/cli.ts verify $(DIR)

release:
	@$(MAKE) ci
	@$(MAKE) docker-build ALLOW_STUB=0
	@$(MAKE) docker-test ALLOW_STUB=0
	@$(MAKE) package

clean:
	rm -rf dist
