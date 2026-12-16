/**
 * Test-Wallet für die Kaufpfad-Suite (Vertrag 1, Scope 3; Entscheidung 1 der
 * Spec `specs/e2e-kaufpfad.md`): ein minimaler EIP-1193-Provider, per
 * EIP-6963 angekündigt, den RainbowKits vorhandener `injectedWallet`-Connector
 * findet. Kein Mock-Connector in `src/config/wagmi.ts`, keine
 * Produktionscode-Änderung (Entscheidung 2) — die Seite weiß nichts von
 * diesem Skript.
 *
 * `eth_sendTransaction` geht direkt an anvil (der Käufer ist dort per
 * `anvil_impersonateAccount` freigeschaltet, keine Signatur nötig). Für V7
 * kann der Test vor dem Senden `window.__kaufpfadWallet.rejectNextSend = true`
 * setzen, dann antwortet der Provider mit Fehlercode 4001 statt zu senden.
 *
 * Für V9 stellt `window.__kaufpfadWallet.setChainId('0x1')` die gemeldete
 * Chain um (mit `chainChanged`). Das ändert nur die Meldung: gesendet wird
 * weiterhin ausschließlich an anvil. Jeder `eth_sendTransaction`-Aufruf steht
 * mit Chain, Ziel und Wert in `window.__kaufpfadWallet.sentTransactions`.
 *
 * **Warum ein Template-String und keine TS-Funktion:** Playwright kompiliert
 * `.ts`-Testdateien über esbuild mit aktivem `keepNames`. Jede Funktion mit
 * einem (auch nur inferierten) Namen — `class`, Deklaration, einer
 * `const`/`var` zugewiesener Ausdruck, Objekt-Methode — bekommt dabei einen
 * `__name(fn, "name")`-Aufruf eingebaut, dessen Helfer im Modul-Scope bleibt.
 * `page.addInitScript(fn, arg)` schickt nur `fn.toString()` in die Seite,
 * ohne diesen Helfer — jede dieser Formen wirft dort
 * `ReferenceError: __name is not defined`, bevor die Testwallet steht
 * (einzeln durchprobiert: `class`, benannte Funktion, `var x = function(){}`
 * — immer derselbe Fehler, nur an verschobener Stelle). Innerhalb eines
 * String-Literals sieht TypeScript keinen Code, also auch nichts zu
 * kompilieren — der Skripttext unten läuft nie durch esbuild.
 */

export interface TestWalletConfig {
  buyerAddress: string;
  chainIdHex: string;
  anvilRpcUrl: string;
}

export interface SentTransaction {
  chainId: string;
  to: string | undefined;
  value: string | undefined;
}

/** Steuerfläche der Testwallet, in der Seite unter `window.__kaufpfadWallet`. */
export interface TestWalletControls {
  rejectNextSend: boolean;
  sentTransactions: SentTransaction[];
  setChainId: (chainIdHex: string) => void;
}

export function buildTestWalletInitScript(config: TestWalletConfig): string {
  return `(function (config) {
  var buyerAddress = config.buyerAddress;
  var chainIdHex = config.chainIdHex;
  var anvilRpcUrl = config.anvilRpcUrl;

  var authorized = false;
  var listeners = {};

  var forward = function (method, params) {
    return fetch(anvilRpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: method, params: params || [] }),
    })
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (json.error) { throw json.error; }
        return json.result;
      });
  };

  var provider = {
    rejectNextSend: false,
    sentTransactions: [],
    setChainId: function (nextChainIdHex) {
      chainIdHex = nextChainIdHex;
      (listeners.chainChanged || []).slice().forEach(function (listener) {
        listener(nextChainIdHex);
      });
    },
    on: function (event, listener) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(listener);
    },
    removeListener: function (event, listener) {
      var list = listeners[event];
      if (!list) return;
      var index = list.indexOf(listener);
      if (index !== -1) list.splice(index, 1);
    },
    request: function (args) {
      var method = args.method;
      var params = args.params;

      // 'eth_accounts' ist die stille Wiederverbindungs-Pruefung ohne
      // Nutzerinteraktion -- ein echter Wallet-Provider liefert dort vor dem
      // ersten 'eth_requestAccounts' ein leeres Array. Taete unsere
      // Testwallet das nicht, waere wagmi beim Laden der Seite sofort
      // "verbunden" und der Connect-Klick in V5/V6/V7 liefe ins Leere.
      if (method === 'eth_accounts') {
        return Promise.resolve(authorized ? [buyerAddress] : []);
      }
      if (method === 'eth_requestAccounts') {
        authorized = true;
        return Promise.resolve([buyerAddress]);
      }
      if (method === 'eth_chainId') {
        return Promise.resolve(chainIdHex);
      }
      if (method === 'eth_sendTransaction') {
        provider.sentTransactions.push({
          chainId: chainIdHex,
          to: params[0].to,
          value: params[0].value,
        });
        if (provider.rejectNextSend) {
          provider.rejectNextSend = false;
          return Promise.reject({ code: 4001, message: 'User rejected the request.' });
        }
        return forward(method, params);
      }
      if (method === 'wallet_switchEthereumChain') {
        return Promise.resolve(null);
      }
      if (method.indexOf('eth_') === 0 || method.indexOf('net_') === 0) {
        return forward(method, params);
      }
      return Promise.reject(new Error('KaufpfadTestWallet: unsupported method ' + method));
    },
  };

  window.ethereum = provider;
  window.__kaufpfadWallet = provider;

  var announce = function () {
    window.dispatchEvent(
      new CustomEvent('eip6963:announceProvider', {
        detail: {
          info: {
            uuid: 'kaufpfad-test-wallet',
            name: 'Kaufpfad Test Wallet',
            icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
            rdns: 'dev.kaufpfad.test-wallet',
          },
          provider: provider,
        },
      }),
    );
  };

  window.addEventListener('eip6963:requestProvider', announce);
  announce();
})(${JSON.stringify(config)});`;
}
