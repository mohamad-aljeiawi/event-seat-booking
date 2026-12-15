Open: waiting for the owner.

# X-User-Id is required on every request, /health included (task 01)

The brief says "Every request needs the X-User-Id header" and lists `GET /health` with the other endpoints, so the API asks for it everywhere, `/health` too. Docker's health check sends `X-User-Id: healthcheck`.

The length is counted in Unicode characters (code points), 1 to 50, in the API and in the database's `char_length`.
