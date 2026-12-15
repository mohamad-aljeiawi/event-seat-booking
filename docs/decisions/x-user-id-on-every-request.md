# X-User-Id: on every request, percent-encoded UTF-8 (owner, 2026-12-15)

- Every request needs `X-User-Id`, `GET /health` included, because the brief says every request. The Docker health checks send `X-User-Id: healthcheck`; the tests and the load script send one too. (ASSUMPTIONS 3.4)
- The page sends the name as UTF-8, percent-encoded per RFC 3986 (`encodeUserId` in `@app/contracts`, which is `encodeURIComponent`). The API decodes it once, in `UserIdGuard` (`decodeUserId`), and the decoded value is the user id everywhere after: in the database, in every rule. The 1 to 50 character limit counts the decoded value's Unicode characters. Invalid percent-encoding, invalid UTF-8, raw non-ASCII bytes or a decoded control character: `400 INVALID_REQUEST`. No normalization: every script round-trips exactly. (ASSUMPTIONS 3.5)
- Plain ASCII without `%` decodes to itself, so `alice` and `Alice Smith` work as they are, from curl or the load script.
