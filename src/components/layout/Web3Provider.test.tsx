/**
 * Datei: src/components/layout/Web3Provider.test.tsx
 *
 * Zweck: Belegt, dass `WalletConnectionSync` bei getrennter Wallet keine
 * Reconnect-Schleife auslöst und Intervall, Fokus und Sichtbarkeit weiterhin
 * je einen Versuch starten.
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`)
 *
 * Wichtig:
 * Der wagmi-Mock bildet den Unterschied zwischen `reconnect` (kein Promise) und
 * `reconnectAsync` (Promise) nach. Liefern beide ein Promise, erkennt der Test
 * zur Sperre laufender Versuche einen Rückfall auf `reconnect` nicht mehr.
 */
import { act, render } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Web3Provider from '@/components/layout/Web3Provider';

const INTERVAL_MS = 2500;

// Vitest compiles JSX to React.createElement here, but Web3Provider.tsx relies on
// the automatic runtime of Next.js and does not import React.
vi.stubGlobal('React', React);

const mocks = vi.hoisted(() => {
  const attempt = vi.fn<() => Promise<unknown[]>>();
  return {
    account: { isConnected: false, isConnecting: false },
    attempt,
    // Stable identities, as in wagmi: both functions are effect dependencies.
    reconnectResult: {
      reconnect: (): void => {
        void attempt();
      },
      reconnectAsync: (): Promise<unknown[]> => attempt(),
    },
  };
});

vi.mock('wagmi', () => ({
  WagmiProvider: ({ children }: { children: ReactNode }) => children,
  useAccount: () => ({ ...mocks.account }),
  useReconnect: () => mocks.reconnectResult,
}));
vi.mock('@rainbow-me/rainbowkit/styles.css', () => ({}));
vi.mock('@rainbow-me/rainbowkit', () => ({
  RainbowKitProvider: ({ children }: { children: ReactNode }) => children,
  darkTheme: () => ({}),
}));
vi.mock('@tanstack/react-query-devtools', () => ({ ReactQueryDevtools: () => null }));
vi.mock('@apollo/client', () => ({
  ApolloProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/config/wagmi', () => ({ wagmiConfig: { chains: [{ id: 11155111 }] } }));
vi.mock('@/config/apolloClient', () => ({ default: {} }));

/**
 * Lässt die Fake-Uhr laufen und arbeitet React-Updates und Microtasks ab.
 * @param ms - Zeitspanne in Millisekunden
 */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/**
 * Rendert den Provider und wartet den Hydration-Timeout samt Sofortversuch ab.
 * @returns Funktion, die den gemockten Account-Zustand ändert und neu rendert
 */
async function renderHydrated(): Promise<(next: Partial<typeof mocks.account>) => Promise<void>> {
  const { rerender } = render(<Web3Provider>{null}</Web3Provider>);
  await advance(0);

  return async (next) => {
    Object.assign(mocks.account, next);
    rerender(<Web3Provider>{null}</Web3Provider>);
    await advance(0);
  };
}

describe('WalletConnectionSync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    Object.assign(mocks.account, { isConnected: false, isConnecting: false });
    mocks.attempt.mockReset().mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not reconnect again when isConnecting toggles', async () => {
    const setAccount = await renderHydrated();
    expect(mocks.attempt).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 3; i++) {
      await setAccount({ isConnecting: true });
      await setAccount({ isConnecting: false });
    }

    expect(mocks.attempt).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['interval', () => advance(INTERVAL_MS)],
    ['focus', () => act(async () => void window.dispatchEvent(new Event('focus')))],
    [
      'visibilitychange',
      () => act(async () => void document.dispatchEvent(new Event('visibilitychange'))),
    ],
  ])('reconnects exactly once per %s trigger while disconnected', async (_name, trigger) => {
    await renderHydrated();
    mocks.attempt.mockClear();

    await trigger();
    expect(mocks.attempt).toHaveBeenCalledTimes(1);

    await trigger();
    expect(mocks.attempt).toHaveBeenCalledTimes(2);
  });

  it('never reconnects while connected', async () => {
    mocks.account.isConnected = true;
    await renderHydrated();

    await advance(INTERVAL_MS * 2);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(mocks.attempt).not.toHaveBeenCalled();
  });

  it('skips triggers while a connection is being established', async () => {
    const setAccount = await renderHydrated();
    await setAccount({ isConnecting: true });
    mocks.attempt.mockClear();

    await advance(INTERVAL_MS);
    expect(mocks.attempt).not.toHaveBeenCalled();

    await setAccount({ isConnecting: false });
    await advance(INTERVAL_MS);
    expect(mocks.attempt).toHaveBeenCalledTimes(1);
  });

  it('blocks a second attempt until the pending one settles', async () => {
    let finishAttempt: (connections: unknown[]) => void = () => undefined;
    mocks.attempt.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishAttempt = resolve;
        })
    );
    await renderHydrated();
    expect(mocks.attempt).toHaveBeenCalledTimes(1);

    await advance(INTERVAL_MS * 2);
    expect(mocks.attempt).toHaveBeenCalledTimes(1);

    finishAttempt([]);
    await advance(INTERVAL_MS);
    expect(mocks.attempt).toHaveBeenCalledTimes(2);
  });
});
