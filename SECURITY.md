<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Security policy

## Reporting a vulnerability

Please report vulnerabilities **privately** through GitHub's private vulnerability reporting: open the repository's
**Security** tab and choose **Report a vulnerability**. Do not open a public issue, discussion or pull request for a
suspected vulnerability.

Include what you found, the affected component (crate, package, demo), how to reproduce it, and the impact you expect.
You will receive an acknowledgement when the report has been read. This is a project maintained by one person in
their own time, so response times cannot be guaranteed; reports are handled as quickly as possible.

## Supported versions

Atlas is in the 0.x series. Security fixes are made on the `main` branch and in the latest 0.x release only.

## Scope notes

- The WebAssembly modules and TypeScript kernels process geometry, elevation tiles and other data supplied by the
  application. Malformed input should be rejected or ignored without crashes, unbounded memory use or out-of-bounds
  access. Reports of inputs that break this are in scope.
- `initMapWasm` and `initWeatherWasm` can verify a module's SHA-256 before compiling it. Applications that load the
  modules from another origin should pass the expected hash.
- The demo loads only static files from its own origin; it has no accounts, cookies or server-side code.
