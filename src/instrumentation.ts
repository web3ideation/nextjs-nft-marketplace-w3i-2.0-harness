/**
 * Datei: src/instrumentation.ts
 *
 * Zweck: Next.js-Instrumentation-Hook. Next ruft register() einmal pro
 * Serverprozess beim Start auf (Node- und Edge-Runtime): initialisiert Sentry
 * serverseitig und startet im Node-Prozess die Hintergrunddienste, sofern
 * APP_RUNTIME_ROLE nicht `web` ist. onRequestError meldet Request-Fehler an Sentry.
 * https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 *
 * Wird aufgerufen von:
 * - Next.js selbst (`next dev`, `next start`), nicht von eigenem Code
 *
 * Wichtig:
 * Der Ort ist Pflicht. Weil die App unter `src/app` liegt, lädt Next nur
 * `src/instrumentation.ts`; eine Datei im Repo-Root wird stillschweigend
 * ignoriert (so war es bis zu diesem Umzug: Sentry-Server und der Dienststart
 * von hier liefen nie). Doppelstarts verhindert initializeBackgroundServices()
 * über einen prozessweiten Guard, nicht diese Datei.
 */

import * as Sentry from '@sentry/nextjs';

// Required by recent Sentry/Next.js versions to capture nested RSC request errors.
export const onRequestError = Sentry.captureRequestError;

export async function register() {
    const isDev = process.env.NODE_ENV === 'development';
    const runtimeRole = (process.env.APP_RUNTIME_ROLE || 'all').trim().toLowerCase();
    const shouldStartBackgroundServices = runtimeRole !== 'web';

    Sentry.init({
        dsn: process.env.SENTRY_DSN,
        tracesSampleRate: 0.1,
        environment: process.env.NODE_ENV,
        enabled: Boolean(process.env.SENTRY_DSN),
    });

    // Only run on server-side (Node.js runtime).
    // Keep the comparison inline: Next replaces NEXT_RUNTIME at build time, and only
    // an inline literal lets webpack drop this branch from the Edge bundle. Through a
    // variable the Edge build would try to bundle init-services (fs, path) and fail.
    if (process.env.NEXT_RUNTIME === 'nodejs') {
        if (isDev) {
            const globalAny = globalThis as { __uncaughtHandlersRegistered?: boolean };
            if (!globalAny.__uncaughtHandlersRegistered) {
                globalAny.__uncaughtHandlersRegistered = true;

                process.on('uncaughtException', (error: unknown) => {
                    console.error('⛔ [uncaughtException]', error);
                    if (error && typeof error === 'object') {
                        const err = error as { message?: string; stack?: string; code?: string; requireStack?: string[] };
                        console.error('⛔ [uncaughtException] message:', err.message || '(none)');
                        console.error('⛔ [uncaughtException] code:', err.code || '(none)');
                        console.error('⛔ [uncaughtException] requireStack:', err.requireStack || []);
                        console.error('⛔ [uncaughtException] stack:', err.stack || '(none)');
                    }
                });

                process.on('unhandledRejection', (reason: unknown) => {
                    console.error('⛔ [unhandledRejection]', reason);
                    if (reason && typeof reason === 'object') {
                        const err = reason as { message?: string; stack?: string; code?: string; requireStack?: string[] };
                        console.error('⛔ [unhandledRejection] message:', err.message || '(none)');
                        console.error('⛔ [unhandledRejection] code:', err.code || '(none)');
                        console.error('⛔ [unhandledRejection] requireStack:', err.requireStack || []);
                        console.error('⛔ [unhandledRejection] stack:', err.stack || '(none)');
                    }
                });
            }
        }

        if (shouldStartBackgroundServices) {
            console.log(`\n🔧 [Instrumentation] Starting background services (role=${runtimeRole})...`);

            try {
                // Import and initialize background services
                const { initializeBackgroundServices } = await import('@/lib/init-services');
                await initializeBackgroundServices({ waitForReady: false });

                console.log('✅ [Instrumentation] Background services startup triggered\n');
            } catch (error) {
                console.error('❌ [Instrumentation] Failed to start background services:', error);
            }
        } else {
            console.log('\n🔧 [Instrumentation] APP_RUNTIME_ROLE=web -> background services disabled in this process\n');
        }
    }
}
