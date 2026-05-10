#!/bin/sh
# Launch the daemon and Next.js web server side-by-side. tini (the container's
# init) handles signal propagation; we just need both children attached to the
# same controlling process so one exiting takes the whole container down.

set -e

DAEMON_PORT=${DAEMON_PORT:-7777}
PORT=${PORT:-3010}

# Start the daemon in the background.
echo "[entrypoint] starting daemon on :$DAEMON_PORT (data: $RCOM_ROOT)"
PORT=$DAEMON_PORT node /app/daemon/dist/index.js &
DAEMON_PID=$!

# Start the web server in the foreground so its stdout interleaves cleanly.
echo "[entrypoint] starting web on :$PORT (daemon: $DAEMON_URL)"
cd /app/web
exec node server.js &
WEB_PID=$!

# Forward signals to both children, exit when either dies.
trap "kill -TERM $DAEMON_PID $WEB_PID 2>/dev/null" INT TERM
wait -n $DAEMON_PID $WEB_PID
EXIT=$?
echo "[entrypoint] child exited ($EXIT) — shutting down"
kill -TERM $DAEMON_PID $WEB_PID 2>/dev/null || true
wait
exit $EXIT
