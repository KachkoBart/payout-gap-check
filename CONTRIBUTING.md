# Contributing

Use a separate branch and keep changes focused. A useful report includes the OS, Node version, the affected page or command, and steps using a bundled or synthetic case. Report ordinary bugs through [the bug form](.github/ISSUE_TEMPLATE/bug.yml). For vulnerabilities, follow [the security policy](SECURITY.md).

## Verify locally

Install Node.js 24 or newer, then run these commands in the repository root.

```sh
npm ci
npm run verify
```

In PowerShell you can use `npm.cmd ci` and `npm.cmd run verify`. The command runs TypeScript, the unit suite and an HTTP smoke check of the workspace, evaluation page and bundled replays. The smoke check launches a local server on a free port and stops it after the checks. All of this works without provider credentials. The [GitHub workflow](.github/workflows/ci.yml) is configured to run the same checks on Windows and Linux.

For changes to payment logic, include a synthetic case and the expected amount, cutoff or booked source row. The [architecture](docs/ARCHITECTURE.md) describes where the validation and cash calculation happen. The separate [frozen-case evaluation](evidence/quality/README.md) documents how to compare model results.
