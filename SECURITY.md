# Security and production release checklist

## Controls in the implementation

- Passwords use Argon2id. Demo credentials only work with the explicit demo setting. Production rejects demo mode and mock payments. Provisioned staff and platform administrators must replace temporary passwords.
- The web stores the access token in memory and the rotating refresh token in an HTTP-only, SameSite Strict cookie. Production enables the Secure cookie attribute. Native clients keep the refresh token in Expo SecureStore. Requests check a live revocable session.
- API routes use tenant and branch authorization with member, trainer and permission checks. Subscription features are recalculated at the API boundary. Measurement access is consent-gated for staff. Financial mutations are append-only in the exposed API.
- Browser requests require an allowed origin for cookie refresh or login. The gateway limits request size. The web CSP restricts content origins. Payee identifiers and raw card data aren't collected.
- Razorpay webhook signatures are checked against the raw request body. Amount, currency, provider and order ownership are checked against a stored order. Duplicate captures share the order-derived ledger ID.

## Before a public deployment

- Configure a stable randomly generated signing secret, tightly scoped production origins, TLS, and restricted database and Redis authentication. Replace Compose demonstration credentials. Configure gateway IP forwarding and rate-limit policies for trusted ingress.
- Provision a temporary administrator password from a secret manager. Rotate to a permanent password, remove bootstrap credentials and perform a restore drill.
- Define retention, audit access, deletion approval, incident response, health-data consent and storage encryption requirements for the deployment jurisdiction.
- Add SMTP-backed recovery and MFA, API-wide rate limits, malware scanning and object file ACLs before enabling those workflows.
- Run dependency, container, secret and security scans, complete a human authorization review, and resolve all applicable findings. Use a deployment-specific firewall and monitor privileged operations.
- Run the supplied load tests against expected workload and characterize MongoDB query plans before setting availability or capacity commitments.

See [known limitations](docs/LIMITATIONS.md) for production gaps.

