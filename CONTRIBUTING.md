# Contributing to Notification Gateway

Thank you for contributing! Before opening a pull request, please review our security and configuration hygiene rules.

## Public Code, Private Config

This repository is public. **Never commit real infrastructure details, credentials, or personal data.**

Specifically, contributors must **never** commit:

- `.env` files or environment-specific `.env.*` files (only `.env.example` may be tracked)
- Real IP addresses, internal hostnames, or VPN CIDRs
- Private or internal domains
- Real phone numbers
- API keys, tokens, passwords, encryption keys, or session secrets
- Database dumps (`*.sql`, `*.sql.gz`) or internal operational notes

When writing documentation, examples, tests, or config templates, always use **neutral placeholders** (for example, `https://notify.example.com`, `192.0.2.10` / `example-host`, `+15550000000`, `change_me`).

## Pre-Push & Local Checks

1. Run the public leak-prevention check before pushing:
   ```bash
   ./scripts/check-public.sh
   ```
2. Run typechecks and tests:
   ```bash
   npm run typecheck
   npm test
   ```
3. If you add or rename environment variables, update `.env.example` with safe placeholder values.
4. Install the local `pre-push` hook (if not already present) so `./scripts/check-public.sh` runs automatically on every `git push`.
