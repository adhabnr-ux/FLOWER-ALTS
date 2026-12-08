# Releasing

The installers download Petal from one exact commit and refuse any file whose SHA-256 differs
from the one written inside them. So a release is always two commits: the files, then the
installers that point at them.

1. Set the version in `package.json` and add a section to `CHANGELOG.md`.
2. Build and test:

   ```
   npm run build
   npm run docs
   npm test
   npm run test:installer
   ```

3. **Commit 1, the payload:** everything except the installers' pinned block (sources, `dist/`,
   docs).
4. Pin the installers to that commit and its checksums:

   ```
   npm run pin
   ```

   This rewrites the block between `# ---- pinned by build/pin.mjs` and `# ---- end pinned ----`
   in `install.sh` and `install.ps1`: the version, the 40-character id of commit 1, and the
   SHA-256 of each file in `dist/`.
5. **Commit 2, the pin:** the two installers only.
6. `npm run check` must pass: it confirms `dist/` matches the sources, `docs/reference.md` is
   current, the installers' checksums match `dist/`, and commit 1 really holds those files.
7. Push. CI repeats all of this on Linux, macOS and Windows, then runs the published install
   commands for real against the pushed commit.

Because the install commands use `HEAD`, people get the new installer as soon as the default
branch moves. An installer someone downloaded earlier keeps working: it installs the older
release it was pinned to, from the commit it names.

Never change `dist/` without pinning again. `npm run check` and CI fail if the two disagree.

## The web edition

`.github/workflows/pages.yml` publishes `dist/site` to GitHub Pages from the default branch. It
needs Pages switched on once: repository **Settings > Pages > Build and deployment > Source:
GitHub Actions**. Until then the workflow skips the deployment and says so in its summary.
