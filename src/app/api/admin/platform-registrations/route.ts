/**
 * Datei: src/app/api/admin/platform-registrations/route.ts
 *
 * Zweck: Admin-Schnittstelle zum Registrierungsstand der Whitelist-Collections an
 * der NFT Data Platform (V63, A4c-2).
 *
 * - `GET`  Liste der Einträge der aktuellen Chain, nach Handlungsbedarf sortiert.
 * - `POST { action: 'mark_reported', contractAddress }` „Abmeldung an Plattform
 *   gemeldet" — nur aus `pending_deregistration`.
 * - `POST { action: 'retry', contractAddress }` eine aufgegebene Registrierung
 *   erneut anstoßen — nur aus `registration_failed`.
 * - `POST { action: 'reconcile' }` den Abgleich aus A4c-1 sofort laufen lassen.
 *
 * Wird aufgerufen von:
 * - src/app/admin/components/platform/PlatformRegistrationsPanel.tsx
 * - src/app/api/admin/platform-registrations/route.test.ts
 *
 * Wichtig:
 * - **Nur Admins.** `apiHandler` mit `admin: true` prüft die Sitzung und setzt
 *   `req.userAddress`; `src/middleware.ts` prüft das Cookie zusätzlich an der Kante.
 * - **„Abgleich jetzt" läuft im Web-Prozess.** Die Lease aus
 *   `src/lib/db/platform-registrations.ts` verhindert, dass er mit dem Takt im
 *   Worker gleichzeitig die Plattform für dieselbe Collection ruft.
 * - **Ein Zustand, der nicht passt, ist 409, nicht 400.** Die Anfrage ist gültig,
 *   nur der Eintrag ist inzwischen woanders (etwa vom Abgleich weitergeschoben).
 *   Die Oberfläche lädt dann neu.
 * - Abmelden oder Reaktivieren an der Plattform macht diese Route **nicht**
 *   (Entscheidung E-A4c-1, offen).
 */

import { NextRequest } from 'next/server';
import { z } from 'zod';

import { apiHandler, apiSuccess } from '@/lib/api';
import { BadRequestError, ConflictError, NotFoundError } from '@/lib/api/errors';
import {
    createMongoRegistrationStore,
    type RegistrationDocument,
    type RegistrationStatus,
} from '@/lib/db/platform-registrations';
import { isPlatformConfigured } from '@/lib/nft-data-platform/config';
import { getChainConfig } from '@/services/blockchain/rpc-config';
import { reconcilePlatformRegistrations } from '@/services/nft-sync/platform-registration-sync';

export const dynamic = 'force-dynamic';

/** Reihenfolge in der Liste: zuerst, was ein Admin tun muss. */
const STATUS_PRIORITY: Record<RegistrationStatus, number> = {
    pending_deregistration: 0,
    registration_failed: 1,
    reactivation_required: 2,
    pending_registration: 3,
    registration_requested: 4,
    registered: 5,
    deregistration_reported: 6,
    withdrawn: 7,
};

const addressSchema = z
    .string()
    .trim()
    .regex(/^0x[a-fA-F0-9]{40}$/, 'contractAddress muss eine Adresse sein')
    .transform((value) => value.toLowerCase());

const postBodySchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('reconcile') }),
    z.object({ action: z.literal('mark_reported'), contractAddress: addressSchema }),
    z.object({ action: z.literal('retry'), contractAddress: addressSchema }),
]);

/** Ein Eintrag, wie die Oberfläche ihn bekommt: Zeiten als ISO-Text. */
export type PlatformRegistrationView = {
    chainId: number;
    contractAddress: string;
    status: RegistrationStatus;
    attempts: number;
    lastError: string | null;
    lastJobId: string | null;
    firstSeenAt: string | null;
    registeredAt: string | null;
    nextAttemptAt: string | null;
    removedAt: string | null;
    reportedAt: string | null;
    reportedBy: string | null;
    updatedAt: string | null;
};

/**
 * Macht aus einem Datum ISO-Text.
 *
 * @param value - Datum oder null
 * @returns ISO-Text oder null
 */
function iso(value: Date | null | undefined): string | null {
    return value instanceof Date ? value.toISOString() : null;
}

/**
 * Bringt ein Dokument in die Form der Antwort.
 *
 * @param entry - Dokument aus dem Speicher
 * @returns Eintrag ohne interne Felder wie die Lease
 */
function toView(entry: RegistrationDocument): PlatformRegistrationView {
    return {
        chainId: entry.chainId,
        contractAddress: entry.contractAddress,
        status: entry.status,
        attempts: entry.attempts,
        lastError: entry.lastError,
        lastJobId: entry.lastJobId,
        firstSeenAt: iso(entry.firstSeenAt),
        registeredAt: iso(entry.registeredAt),
        nextAttemptAt: iso(entry.nextAttemptAt),
        removedAt: iso(entry.removedAt),
        reportedAt: iso(entry.reportedAt),
        reportedBy: entry.reportedBy,
        updatedAt: iso(entry.updatedAt),
    };
}

/**
 * GET: Liste der Einträge der aktuellen Chain.
 */
export const GET = apiHandler(async () => {
    const chainId = getChainConfig().chain.id;
    const entries = await createMongoRegistrationStore().listForChain(chainId);
    const items = entries
        .map(toView)
        .sort(
            (a, b) =>
                STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] ||
                a.contractAddress.localeCompare(b.contractAddress)
        );

    return apiSuccess({ chainId, platformConfigured: isPlatformConfigured(), items });
}, { admin: true });

/**
 * POST: eine Admin-Aktion.
 */
export const POST = apiHandler(async (req: NextRequest) => {
    let raw: unknown;

    try {
        raw = await req.json();
    } catch {
        throw new BadRequestError('Body muss JSON sein');
    }

    const parsed = postBodySchema.safeParse(raw);

    if (!parsed.success) {
        throw new BadRequestError('Ungültige Aktion', parsed.error.issues);
    }

    const body = parsed.data;

    if (body.action === 'reconcile') {
        if (!isPlatformConfigured()) {
            throw new ConflictError('Die NFT Data Platform ist in dieser Umgebung nicht konfiguriert.');
        }

        const result = await reconcilePlatformRegistrations();
        return apiSuccess({ action: body.action, result });
    }

    const chainId = getChainConfig().chain.id;
    const key = { chainId, contractAddress: body.contractAddress };
    const store = createMongoRegistrationStore();
    const exists = (await store.listForChain(chainId)).some((entry) => entry.contractAddress === key.contractAddress);

    if (!exists) {
        throw new NotFoundError('Kein Registrierungseintrag für diese Collection');
    }

    const now = new Date();

    if (body.action === 'mark_reported') {
        const adminAddress = req.userAddress;

        if (typeof adminAddress !== 'string' || adminAddress === '') {
            // withAdmin setzt die Adresse immer; fehlt sie, ist die Kette kaputt.
            throw new Error('Admin-Adresse fehlt nach withAdmin');
        }

        if (!(await store.markReported(key, adminAddress.toLowerCase(), now))) {
            throw new ConflictError('Der Eintrag wartet nicht (mehr) auf eine Abmeldung.');
        }

        return apiSuccess({ action: body.action, contractAddress: key.contractAddress });
    }

    if (!(await store.retryFailed(key, now))) {
        throw new ConflictError('Der Eintrag ist nicht (mehr) als gescheitert markiert.');
    }

    return apiSuccess({ action: body.action, contractAddress: key.contractAddress });
}, { admin: true });
