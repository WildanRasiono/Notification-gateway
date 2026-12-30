## Summary

<!-- Describe what this PR changes and why. -->

## Public Code, Private Config Reminder

Never commit `.env`, real IPs, VPN CIDRs, private domains, phone numbers, API keys, or other secrets. Use neutral placeholders in all docs, tests, and examples.

## Checklist

- [ ] Typecheck and tests pass (`npm run typecheck && npm test`)
- [ ] Public leak-prevention check is clean (`./scripts/check-public.sh`)
- [ ] `.env.example` updated if any environment variables were added or changed
- [ ] No real secrets, IPs, domains, phone numbers, or sensitive data in code, docs, or screenshots
