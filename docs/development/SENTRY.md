# Sentry Error Tracking

This project uses Sentry for centralized error tracking.

## Setup

Add the DSNs to your environment:

- `SENTRY_DSN` for server and edge runtime
- `NEXT_PUBLIC_SENTRY_DSN` for the browser

Optional build-time values for source map upload:

- `SENTRY_ORG`
- `SENTRY_PROJECT`

## Configuration Files

- `src/instrumentation-client.ts`
- `sentry.server.config.ts`
- `sentry.edge.config.ts`
- `src/instrumentation.ts` (contains `onRequestError` hook; initialises Sentry server-side itself, the two `sentry.*.config.ts` files are not imported anywhere)

## Notes

- Source maps are hidden in production builds.
- Error capture in the client error boundary now uses the Sentry SDK directly.
