// Bubble Lab — edit-draft validation registry (master repair §8).
//
// Editable numeric fields keep their DRAFT text separate from the committed,
// validated value. A draft that fails validation on the commit boundary
// (blur / Enter) is never written to the canonical config; instead the field
// registers its error here and a new trade is blocked until every applicable
// field is valid again. Zero is never injected for an empty draft.

type TListener = () => void;

const invalidFields = new Map<string, string>();
const listeners = new Set<TListener>();
let version = 0;

const notify = () => {
    listeners.forEach(listener => listener());
};

export const subscribeInvalidFields = (listener: TListener) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

/** useSyncExternalStore-compatible snapshot — changes only on actual updates. */
export const getInvalidFieldsVersion = (): number => version;

export const getInvalidFieldMessages = (): string[] => Array.from(invalidFields.values());

/** Register/clear a field error. Passing null clears the registration. */
export const setFieldInvalid = (fieldId: string, message: string | null) => {
    if (message === null) {
        if (!invalidFields.has(fieldId)) return;
        invalidFields.delete(fieldId);
    } else {
        if (invalidFields.get(fieldId) === message) return;
        invalidFields.set(fieldId, message);
    }
    version += 1;
    notify();
};

/** Drop every registration (feature OFF/close — nothing may linger and block). */
export const clearInvalidFields = () => {
    if (invalidFields.size === 0) return;
    invalidFields.clear();
    version += 1;
    notify();
};
