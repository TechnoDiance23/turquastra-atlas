<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# @turquastra/atlas-renderer

WebGL2 renderer for Turquastra Atlas meshes. Two passes per frame: an id pass writes each region's group id into an
integer texture, and a full-screen colour pass applies per-group colours, borders of constant pixel width, coast
shading, hover and selection, an optional graticule, and an orthographic globe view with a star field and limb shading.
Regrouping or recolouring only updates small textures; the mesh is uploaded once.

Requires WebGL2. Licence: AGPL-3.0-only.
