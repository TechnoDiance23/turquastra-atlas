#!/usr/bin/env sh
# SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
# SPDX-License-Identifier: AGPL-3.0-only
# Writes CycloneDX SBOMs for every crate and for the npm workspace into docs/sbom, replacing the absolute checkout path
# with a repository-relative one so the files do not leak the build machine's directory layout.
# Requires: cargo install cargo-cyclonedx
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
mkdir -p docs/sbom
cargo cyclonedx --format json --all
for f in crates/*/*.cdx.json; do
  sed "s#path+file://$root/#path+file:./#g" "$f" > "docs/sbom/$(basename "$f")"
  rm -f -- "$f"
done
npm sbom --sbom-format cyclonedx --omit dev | sed "s#$root/#./#g" > docs/sbom/npm-workspace.cdx.json
echo "SBOMs written to docs/sbom"
