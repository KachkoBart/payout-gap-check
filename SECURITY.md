# Security policy

This local workspace is designed for synthetic financial documents. It binds to the loopback address. The live agent mode sends extracted synthetic records to Polza, and payment integrations read configured sandbox providers.

Store credentials in local environment variables or the ignored `.env`. Keep real invoices, bank statements, credentials and identifying information out of issues, pull requests and shared audit logs.

## Reporting a vulnerability

Use **Security → Advisories → Report a vulnerability** on GitHub if private vulnerability reporting is enabled. Otherwise ask the maintainer privately for a reporting channel before sharing details. Include the affected version or commit, the component, the potential impact and sanitized logs when relevant. [GitHub private reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)
