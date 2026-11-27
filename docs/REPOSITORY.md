# GitHub repository setup

## Suggested public metadata

**Repository name** `payout-gap-check`

**About** Local payment calendar and bank reconciliation for supplier invoices. Trace Stripe and Square payouts to bank evidence with parallel Mozaik agents.

**Topics** `cash-flow`, `accounts-payable`, `bank-reconciliation`, `invoice-processing`, `stripe`, `square`, `wise`, `mozaik`, `multi-agent`, `typescript`

The [README](../README.md) uses relative asset and documentation paths. The [submission draft](../SUBMISSION.md) has the project description and four screenshots. [GitHub README guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes) · [GitHub topics](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics)

## Repository settings when publishing

- Choose a license based on the rights you intend to grant. [GitHub licensing guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)
- Check the files and history selected for publication for credentials, local output and real financial records. The contribution and security pages describe what evidence is suitable for sharing.
- Once GitHub has run the [checks workflow](../.github/workflows/ci.yml), require the Windows and Linux jobs on the default branch if branch rules are appropriate for the repository. Use a status badge after the remote and workflow exist.
- Enable private vulnerability reporting if the maintainer will monitor it. [GitHub setting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)
