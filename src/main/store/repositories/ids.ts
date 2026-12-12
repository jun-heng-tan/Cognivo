// A set of session ids bound as one JSON text parameter (`@ids`), expanded in SQL with json_each. One statement
// shape for any number of ids, and no limit on bound variables.

/** `session_id IN (${SESSION_IDS_IN})` with `ids: idsParam(list)` bound. */
export const SESSION_IDS_IN = 'SELECT value FROM json_each(@ids)'

export const idsParam = (ids: readonly string[]): string => JSON.stringify(ids)
