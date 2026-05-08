# Versioning

OpenClawRAG uses simple semantic versioning.

## Version Format

```text
MAJOR.MINOR.PATCH
```

## Bump Rules

- `PATCH`: bug fixes, documentation fixes, test-only changes, and compatible internal cleanup.
- `MINOR`: new MCP tools, new optional fields, new filters, new environment options, and backward-compatible behavior.
- `MAJOR`: incompatible tool schema changes, storage format changes that require migration, or removed behavior.

## Release Checklist

Before publishing or deploying a version:

- Update `package.json`.
- Update `SERVER_VERSION` in `src/server.js`.
- Update `README.md` current version.
- Add a `CHANGELOG.md` entry.
- Run `node --check src/server.js`.
- Run `npm run smoke`.
- Run targeted MCP checks for changed tools.
- Confirm examples do not contain secrets.

## Current Version

`0.4.0`
