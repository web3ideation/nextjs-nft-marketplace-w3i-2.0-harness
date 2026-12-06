'use client';

/**
 * Datei: src/app/admin/components/platform/PlatformRegistrationsPanel.tsx
 *
 * Zweck: Zeigt in `/admin/marketplace` den Registrierungsstand der
 * Whitelist-Collections an der NFT Data Platform (V63, A4c-2) und bietet die drei
 * Admin-Aktionen: „als gemeldet markieren", „erneut versuchen", „Abgleich jetzt".
 *
 * Wird aufgerufen von:
 * - src/app/admin/marketplace/page.tsx
 * - src/app/admin/components/platform/PlatformRegistrationsPanel.test.tsx
 *
 * Wichtig:
 * - **Text auf Englisch**, wie der Rest von `/admin/marketplace`.
 * - **Zustände:** Laden, Fehler (mit „Retry"), „Platform not configured", leere
 *   Liste und Liste. Nach jeder Aktion wird neu geladen statt lokal umgeschrieben:
 *   der Abgleich im Worker kann den Eintrag inzwischen weitergeschoben haben.
 * - **409 ist kein Absturz.** Die Route antwortet 409, wenn der Eintrag nicht mehr
 *   im erwarteten Zustand ist. Die Meldung erscheint, die Liste lädt neu.
 * - **Lange Adressen:** `break-all`, damit eine Adresse auf schmalen Bildschirmen
 *   umbricht; unter `md` Karten statt Tabelle.
 * - `reactivation_required` zeigt nur einen Hinweis. Reaktivieren an der Plattform
 *   ist Entscheidung E-A4c-1 und nicht Teil dieser Ansicht.
 */

import React, { useCallback, useEffect, useState } from 'react';

import type { PlatformRegistrationView } from '@/app/api/admin/platform-registrations/route';
import type { RegistrationStatus } from '@/lib/db/platform-registrations';
import type { ReconcileResult } from '@/services/nft-sync/platform-registration-sync';
import { devLog } from '@/utils';

/** Ein Eintrag aus `GET /api/admin/platform-registrations` (Typ der Route, nur als Typ importiert). */
export type PlatformRegistrationItem = PlatformRegistrationView;

type ListData = {
    chainId: number;
    platformConfigured: boolean;
    items: PlatformRegistrationItem[];
};

type Notice = { kind: 'ok' | 'error'; text: string };

type Action = { action: 'reconcile' } | { action: 'mark_reported' | 'retry'; contractAddress: string };

const ENDPOINT = '/api/admin/platform-registrations';

/** Anzeige je Zustand: Beschriftung und Farbe des Abzeichens. */
const STATUS_LABEL: Record<RegistrationStatus, { label: string; className: string }> = {
    pending_deregistration: { label: 'Deregistration pending', className: 'bg-red-100 text-red-800' },
    registration_failed: { label: 'Registration failed', className: 'bg-red-100 text-red-800' },
    reactivation_required: { label: 'Disabled on platform', className: 'bg-amber-100 text-amber-800' },
    pending_registration: { label: 'Waiting to register', className: 'bg-gray-100 text-gray-800' },
    registration_requested: { label: 'Registration running', className: 'bg-blue-100 text-blue-800' },
    registered: { label: 'Registered', className: 'bg-green-100 text-green-800' },
    deregistration_reported: { label: 'Deregistration reported', className: 'bg-gray-100 text-gray-600' },
    withdrawn: { label: 'Withdrawn', className: 'bg-gray-100 text-gray-600' },
};

/**
 * Liest die Fehlermeldung aus einer Antwort der Route.
 *
 * @param response - Antwort
 * @returns Meldung für die Anzeige
 */
async function readError(response: Response): Promise<string> {
    try {
        const json = (await response.json()) as { error?: { message?: string } | string; message?: string };
        if (typeof json.error === 'object' && json.error?.message) return json.error.message;
        if (typeof json.error === 'string') return json.error;
        if (json.message) return json.message;
    } catch {
        // kein JSON: Statuszeile reicht
    }
    return `Request failed (HTTP ${response.status})`;
}

/** Text je Grund, aus dem der Abgleich nichts getan hat. */
const SKIP_REASON: Record<Extract<ReconcileResult, { skipped: true }>['reason'], string> = {
    already_running: 'A reconcile is already running. Try again in a moment.',
    whitelist_read_failed: 'Reconcile skipped: the whitelist could not be read. See the server log.',
    reconcile_failed: 'Reconcile failed. See the server log.',
};

/**
 * Macht aus dem Ergebnis von „Abgleich jetzt" eine Meldung. Der Abgleich wirft
 * nie, sondern meldet `skipped`; ein 2xx ist also noch kein Erfolg.
 *
 * @param result - Ergebnis aus der Antwort, falls vorhanden
 * @returns Meldung
 */
export function reconcileNotice(result: ReconcileResult | undefined): Notice {
    if (!result) {
        return { kind: 'error', text: 'Reconcile returned no result.' };
    }
    if (result.skipped) {
        return { kind: 'error', text: SKIP_REASON[result.reason] ?? 'Reconcile was skipped.' };
    }
    const summary = `Reconcile finished: ${result.requested} requested, ${result.registered} registered, ${result.failed} failed, ${result.removed} removed.`;
    if (result.removalsSuppressed) {
        return { kind: 'error', text: `${summary} Removals were suppressed because the whitelist came back empty.` };
    }
    return { kind: 'ok', text: summary };
}

/**
 * Formatiert eine ISO-Zeit kurz für die Anzeige.
 *
 * @param value - ISO-Text oder null
 * @returns lesbare Zeit oder Gedankenstrich
 */
function formatTime(value: string | null): string {
    return value ? new Date(value).toLocaleString() : '—';
}

/**
 * Knopf, der Chain-ID und Adresse in die Zwischenablage legt.
 *
 * @param props - Chain-ID und Adresse
 * @returns Knopf
 */
function CopyButton({ chainId, contractAddress }: { chainId: number; contractAddress: string }) {
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) return undefined;
        const timer = setTimeout(() => setCopied(false), 1500);
        return () => clearTimeout(timer);
    }, [copied]);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(`${chainId} ${contractAddress}`);
            setCopied(true);
        } catch (error) {
            devLog.warn('[PlatformRegistrations] copy failed', error);
        }
    };

    return (
        <button
            type="button"
            onClick={copy}
            className="px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-100"
            aria-label={`Copy chain ID and address of ${contractAddress}`}
        >
            {copied ? 'Copied' : 'Copy'}
        </button>
    );
}

/**
 * Die Aktionsknöpfe eines Eintrags.
 *
 * @param props - Eintrag, Aktion, Sperre
 * @returns Knöpfe oder Hinweis
 */
function RowActions({
    item,
    run,
    busy,
}: {
    item: PlatformRegistrationItem;
    run: (action: Action) => void;
    busy: boolean;
}) {
    if (item.status === 'pending_deregistration') {
        return (
            <button
                type="button"
                disabled={busy}
                onClick={() => run({ action: 'mark_reported', contractAddress: item.contractAddress })}
                className="px-3 py-1 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:bg-gray-400"
            >
                Mark as reported
            </button>
        );
    }

    if (item.status === 'registration_failed') {
        return (
            <button
                type="button"
                disabled={busy}
                onClick={() => run({ action: 'retry', contractAddress: item.contractAddress })}
                className="px-3 py-1 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:bg-gray-400"
            >
                Retry registration
            </button>
        );
    }

    if (item.status === 'reactivation_required') {
        return <span className="text-xs text-amber-700">Re-enable on the platform first</span>;
    }

    return null;
}

/**
 * Abschnitt „NFT Data Platform registration" der Admin-Seite.
 *
 * @returns Abschnitt
 */
export function PlatformRegistrationsPanel() {
    const [data, setData] = useState<ListData | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<Notice | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const response = await fetch(ENDPOINT, { cache: 'no-store', credentials: 'include' });
            if (!response.ok) {
                setLoadError(await readError(response));
                return;
            }
            const json = (await response.json()) as { data: ListData };
            setData(json.data);
        } catch (error) {
            devLog.error('[PlatformRegistrations] load failed', error);
            setLoadError('Could not load the registration state.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const run = useCallback(
        async (action: Action) => {
            setBusy(true);
            setNotice(null);
            try {
                const response = await fetch(ENDPOINT, {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(action),
                });
                if (!response.ok) {
                    setNotice({ kind: 'error', text: await readError(response) });
                } else if (action.action === 'reconcile') {
                    const json = (await response.json()) as { data?: { result?: ReconcileResult } };
                    setNotice(reconcileNotice(json.data?.result));
                } else {
                    setNotice({
                        kind: 'ok',
                        text: action.action === 'mark_reported' ? 'Marked as reported.' : 'Registration will be retried.',
                    });
                }
            } catch (error) {
                devLog.error('[PlatformRegistrations] action failed', error);
                setNotice({ kind: 'error', text: 'The action could not be sent.' });
            } finally {
                setBusy(false);
                await load();
            }
        },
        [load]
    );

    const items = data?.items ?? [];

    return (
        <div className="bg-white border border-gray-200 rounded-lg p-6 lg:col-span-2 w-full max-w-full">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="text-xl font-semibold">NFT Data Platform registration</h2>
                <button
                    type="button"
                    onClick={() => run({ action: 'reconcile' })}
                    disabled={busy || loading || !data?.platformConfigured}
                    className="px-4 py-2 text-sm bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:bg-gray-400 disabled:cursor-not-allowed"
                >
                    {busy ? 'Working…' : 'Reconcile now'}
                </button>
            </div>
            <p className="text-sm text-gray-600 mb-4">
                Every whitelisted collection is registered with the platform automatically. Collections removed
                from the whitelist must be reported to the platform by hand; mark them here once that is done.
            </p>

            {notice && (
                <div
                    role="status"
                    className={`mb-4 rounded-lg p-3 text-sm break-words ${notice.kind === 'ok' ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}
                >
                    {notice.text}
                </div>
            )}

            {loading && !data && <p className="text-sm text-gray-500">Loading registration state…</p>}

            {loadError && (
                <div role="alert" className="rounded-lg bg-red-50 border border-red-200 p-4 text-sm text-red-800">
                    <p className="break-words">{loadError}</p>
                    <button type="button" onClick={() => void load()} className="mt-2 underline">
                        Retry
                    </button>
                </div>
            )}

            {data && !data.platformConfigured && (
                <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
                    Platform not configured in this environment. Nothing is registered automatically.
                </div>
            )}

            {data && !loadError && items.length === 0 && (
                <p className="text-sm text-gray-500">No registrations yet. They appear after the first reconcile.</p>
            )}

            {items.length > 0 && (
                <>
                    {/* Karten auf schmalen Bildschirmen */}
                    <ul className="space-y-3 md:hidden">
                        {items.map((item) => (
                            <li key={`${item.chainId}:${item.contractAddress}`} className="border border-gray-200 rounded-lg p-3">
                                <div className="flex items-center justify-between gap-2 mb-2">
                                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_LABEL[item.status].className}`}>
                                        {STATUS_LABEL[item.status].label}
                                    </span>
                                    <CopyButton chainId={item.chainId} contractAddress={item.contractAddress} />
                                </div>
                                <p className="font-mono text-xs break-all">{item.contractAddress}</p>
                                <p className="text-xs text-gray-500 mt-1">Chain {item.chainId}</p>
                                {item.lastError && (
                                    <p className="text-xs text-red-700 mt-1 break-words">
                                        {item.lastError} ({item.attempts} attempts)
                                    </p>
                                )}
                                <div className="mt-2">
                                    <RowActions item={item} run={run} busy={busy} />
                                </div>
                            </li>
                        ))}
                    </ul>

                    {/* Tabelle ab md */}
                    <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-gray-500 border-b">
                                    <th className="py-2 pr-3">Status</th>
                                    <th className="py-2 pr-3">Chain</th>
                                    <th className="py-2 pr-3">Collection</th>
                                    <th className="py-2 pr-3">Last change</th>
                                    <th className="py-2 pr-3">Details</th>
                                    <th className="py-2">Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((item) => (
                                    <tr key={`${item.chainId}:${item.contractAddress}`} className="border-b last:border-0 align-top">
                                        <td className="py-2 pr-3">
                                            <span className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${STATUS_LABEL[item.status].className}`}>
                                                {STATUS_LABEL[item.status].label}
                                            </span>
                                        </td>
                                        <td className="py-2 pr-3">{item.chainId}</td>
                                        <td className="py-2 pr-3">
                                            <div className="flex items-start gap-2">
                                                <span className="font-mono text-xs break-all">{item.contractAddress}</span>
                                                <CopyButton chainId={item.chainId} contractAddress={item.contractAddress} />
                                            </div>
                                        </td>
                                        <td className="py-2 pr-3 text-xs text-gray-600 whitespace-nowrap">
                                            {formatTime(item.updatedAt)}
                                        </td>
                                        <td className="py-2 pr-3 text-xs text-gray-600 break-words max-w-xs">
                                            {item.lastError && <p>{`${item.lastError} (${item.attempts} attempts)`}</p>}
                                            {item.reportedBy && <p>{`Reported by ${item.reportedBy}`}</p>}
                                        </td>
                                        <td className="py-2">
                                            <RowActions item={item} run={run} busy={busy} />
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </div>
    );
}
