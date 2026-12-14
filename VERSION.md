# Narin Version & Release Metadata

- **Application**: Narin (نارین)
- **Current Version**: `1.3.1`
- **Release ID**: `narin-1.3.1-20261214`
- **Release Date**: `2026-12-14`
- **Release Channel**: `stable`
- **Minimum Supported Update Version**: `1.0.0`
- **Database Schema Version (Drizzle)**: `0003`

---

## Versioning Policy

Narin follows **Semantic Versioning 2.0.0** (`MAJOR.MINOR.PATCH`):
- **MAJOR**: Breaking architectural changes, major workflow shifts, or incompatible schema migrations requiring coordinated upgrade steps.
- **MINOR**: Backward-compatible new storefront, admin, payment, shipping, or system capabilities.
- **PATCH**: Bug fixes, security patches, performance improvements, and UI refinements.

The single authoritative machine-readable version file is `version.json` at the repository root. Backend APIs (`GET /api/system/version`, `GET /api/health`, `GET /api/admin/system/updates`), `package.json`, `install.sh`, the Admin Panel (`Settings → System → Updates`), and `scripts/prepare-release.ts` all derive version metadata from `version.json`.
