/**
 * Datei: src/lib/db/__fixtures__/fake-mongo-collection.ts
 *
 * Zweck: Eine kleine MongoDB-Collection im Speicher für Tests. Sie versteht
 * genau die Operatoren, die `src/lib/db/platform-registrations.ts` nutzt:
 * Gleichheit (null trifft auch fehlende Felder), `$in`, `$ne`, `$lt`, `$lte`, `$or`,
 * `$and`, dazu `$set`, `$setOnInsert` und `upsert`.
 *
 * Wird aufgerufen von:
 * - src/lib/db/platform-registrations.test.ts
 * - src/services/nft-sync/platform-registration-sync.test.ts
 *
 * Wichtig:
 * - Nur für Tests. Ein unbekannter Operator wirft, statt still „trifft nicht"
 *   zu antworten. Sonst sähe ein Filter, den diese Nachbildung nicht versteht,
 *   im Test wie ein leeres Ergebnis aus.
 * - JavaScript läuft hier ohne Unterbrechung zwischen Lesen und Schreiben,
 *   `findOneAndUpdate` ist also wie in MongoDB atomar je Dokument.
 */

import type { Collection, Document } from 'mongodb';

type Row = Record<string, unknown>;

/**
 * Vergleicht einen Feldwert mit einer Bedingung.
 *
 * @param value - Wert im Dokument (undefined, wenn das Feld fehlt)
 * @param condition - Bedingung aus dem Filter
 * @returns true, wenn die Bedingung zutrifft
 */
function matchesCondition(value: unknown, condition: unknown): boolean {
    if (condition === null) {
        return value === null || value === undefined;
    }

    if (condition instanceof Date) {
        return value instanceof Date && value.getTime() === condition.getTime();
    }

    if (typeof condition === 'object' && !Array.isArray(condition)) {
        return Object.entries(condition as Row).every(([operator, operand]) => {
            switch (operator) {
                case '$in':
                    return (operand as unknown[]).some((candidate) => matchesCondition(value, candidate));
                case '$ne':
                    return !matchesCondition(value, operand);
                case '$lt':
                    return value instanceof Date && operand instanceof Date && value.getTime() < operand.getTime();
                case '$lte':
                    return value instanceof Date && operand instanceof Date && value.getTime() <= operand.getTime();
                default:
                    throw new Error(`fake-mongo-collection: Operator ${operator} nicht nachgebildet`);
            }
        });
    }

    return value === condition;
}

/**
 * Prüft ein Dokument gegen einen Filter.
 *
 * @param row - Dokument
 * @param filter - MongoDB-Filter
 * @returns true, wenn das Dokument trifft
 */
function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, condition]) => {
        if (key === '$or') {
            return (condition as Row[]).some((branch) => matches(row, branch));
        }

        if (key === '$and') {
            return (condition as Row[]).every((branch) => matches(row, branch));
        }

        if (key.startsWith('$')) {
            throw new Error(`fake-mongo-collection: Operator ${key} nicht nachgebildet`);
        }

        return matchesCondition(row[key], condition);
    });
}

/**
 * Wendet ein Update an.
 *
 * @param row - Dokument, wird verändert
 * @param update - MongoDB-Update mit `$set` oder `$setOnInsert`
 * @param inserting - ob das Dokument gerade angelegt wird
 */
function applyUpdate(row: Row, update: Row, inserting: boolean): void {
    for (const [operator, fields] of Object.entries(update)) {
        if (operator === '$set' || (operator === '$setOnInsert' && inserting)) {
            Object.assign(row, fields as Row);
        } else if (operator !== '$setOnInsert') {
            throw new Error(`fake-mongo-collection: Update ${operator} nicht nachgebildet`);
        }
    }
}

/**
 * Baut die Nachbildung.
 *
 * @returns die Collection und direkten Zugriff auf die Zeilen
 */
export function createFakeCollection<T extends Document>(): {
    collection: Collection<T>;
    rows: Row[];
} {
    const rows: Row[] = [];

    const fake = {
        find(filter: Row) {
            return { toArray: async () => rows.filter((row) => matches(row, filter)).map((row) => ({ ...row })) };
        },
        async updateOne(filter: Row, update: Row, options?: { upsert?: boolean }) {
            const row = rows.find((candidate) => matches(candidate, filter));

            if (row) {
                applyUpdate(row, update, false);
                return { matchedCount: 1 };
            }

            if (options?.upsert) {
                const inserted: Row = {};
                for (const [key, value] of Object.entries(filter)) {
                    if (!key.startsWith('$') && (typeof value !== 'object' || value === null)) {
                        inserted[key] = value;
                    }
                }
                applyUpdate(inserted, update, true);
                rows.push(inserted);
            }

            return { matchedCount: 0 };
        },
        async findOneAndUpdate(filter: Row, update: Row) {
            const row = rows.find((candidate) => matches(candidate, filter));

            if (!row) {
                return null;
            }

            applyUpdate(row, update, false);
            return { ...row };
        },
    };

    return { collection: fake as unknown as Collection<T>, rows };
}
