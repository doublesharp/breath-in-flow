import { isProxy, toRaw } from 'vue';

export type SafeParseSchema<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: unknown };
};

const STORAGE_DATE_FIELDS: ReadonlySet<string> = new Set([
  'startedAt',
  'completedAt',
  'createdAt',
  'updatedAt',
]);

export function restoreDate(value: unknown): unknown {
  if (value instanceof Date) return new Date(value.getTime());
  return typeof value === 'string' ? new Date(value) : value;
}

/** Re-hydrates ISO date strings in persisted records while preserving existing Dates. */
export function restoreDateFields(
  value: unknown,
  fields: ReadonlySet<string> = STORAGE_DATE_FIELDS
): unknown {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map((item) => restoreDateFields(item, fields));
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, nestedValue]) => [
      key,
      fields.has(key) && typeof nestedValue === 'string'
        ? new Date(nestedValue)
        : restoreDateFields(nestedValue, fields),
    ])
  );
}

/** Produces a detached, non-reactive plain copy safe for backup export and IndexedDB writes. */
export function unwrapReactiveValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;

  const source = isProxy(value) ? toRaw(value) : value;
  if (source instanceof Date) return new Date(source.getTime()) as T;
  if (Array.isArray(source)) return source.map((item) => unwrapReactiveValue(item)) as T;

  const result: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(source)) {
    result[key] = unwrapReactiveValue(nested);
  }
  return result as T;
}

export interface ValidateStoredArrayOptions<T> {
  key: string;
  value: string | null | undefined;
  schema: SafeParseSchema<T>;
  normalize?: (value: unknown) => unknown;
  // Only independently persisted records need IDs. Embedded/ad hoc configs do not.
  getId?: (record: T) => string | undefined;
}

export function assertUniqueRecordIds(
  records: readonly { id?: string }[],
  collection: string
): void {
  const seen = new Set<string>();
  for (const record of records) {
    if (typeof record.id !== 'string' || !record.id.trim() || seen.has(record.id)) {
      throw new TypeError(`${collection} must have non-empty, unique record IDs.`);
    }
    seen.add(record.id);
  }
}

const RECORD_WARNING_LIMIT = 3;

export function createStoredRecordWarningLogger(key: string) {
  let skipped = 0;

  return {
    warn(index: number, error?: unknown) {
      if (skipped < RECORD_WARNING_LIMIT) {
        console.warn(`Skipping invalid ${key} record at index ${index}`, error);
      }
      skipped += 1;
    },
    summarize() {
      if (skipped > 0) {
        console.warn(`Skipped ${skipped} invalid records from ${key}`);
      }
    },
  };
}

/**
 * Validates independently stored JSON records so one corrupt entry cannot
 * prevent healthy siblings from loading.
 */
export function validateStoredArray<T>({
  key,
  value,
  schema,
  normalize = (record) => record,
  getId,
}: ValidateStoredArrayOptions<T>): T[] {
  if (!value) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    console.warn(`Failed to parse ${key} from storage`, error);
    return [];
  }

  if (!Array.isArray(parsed)) {
    console.warn(`Ignoring ${key} from storage because it is not an array`);
    return [];
  }

  const records: T[] = [];
  const seenIds = new Set<string>();
  const warnings = createStoredRecordWarningLogger(key);

  for (const [index, record] of parsed.entries()) {
    try {
      const result = schema.safeParse(normalize(record));
      if (result.success) {
        if (getId) {
          const id = getId(result.data);
          if (typeof id !== 'string' || !id.trim() || seenIds.has(id)) {
            warnings.warn(index, new TypeError('Missing or duplicate persisted record ID.'));
            continue;
          }
          seenIds.add(id);
        }
        records.push(result.data);
        continue;
      }

      warnings.warn(index, result.error);
    } catch (error) {
      warnings.warn(index, error);
    }
  }

  warnings.summarize();

  return records;
}
