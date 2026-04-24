# Security Policy

## Reporting a vulnerability

**Do not open a public GitHub issue.** Report security vulnerabilities privately:

- GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) (preferred — use the "Report a vulnerability" button in the Security tab)
- Email the maintainer (contact listed on GitHub profile)

Please include:
- Affected component (backend / mcp-server / mobile / docker)
- Reproduction steps
- Impact assessment
- Your suggested fix, if any

## Response times

- **Initial acknowledgment:** within 72 hours.
- **Triage + severity assessment:** within 7 days.
- **Fix + release:** severity-dependent:
  - Critical (remote unauthenticated code exec, auth bypass, data disclosure): within 7 days.
  - High (authenticated remote exploit, SSRF bypass): within 14 days.
  - Medium / Low: next regular release.

## Scope

### In scope

- Backend: SSRF bypasses, HMAC auth bypass, SQL injection, unsanitized content leading to stored XSS (if a future web UI renders items), unauthenticated access to protected routes, cross-device data leakage.
- MCP server: credential leakage via logs, MITM risks on HTTP transport without TLS, injection via tool arguments.
- Mobile app: insecure storage of the secret key, cleartext network, intent hijacking.
- Container: privilege escalation, non-root bypass, secrets in image layers.

### Out of scope

- DoS via CPU-heavy extraction on a publicly-exposed instance (use rate limiting + CDN).
- Missing security headers on the `/` informational endpoint.
- Dependency vulnerabilities in transitive deps that don't reach runtime (Dependabot handles these).
- Social engineering against maintainers.

## Supported versions

Only the latest minor version is supported during v0.x. v0.1 is the current release.

## Hall of fame

Reporters who responsibly disclose valid vulnerabilities are listed here with their permission.

- (none yet — be the first!)
