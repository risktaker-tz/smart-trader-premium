/**
 * Waits for an element matching the selector to appear in the DOM.
 *
 * The wait is bounded by `timeoutMs` (default 10 s): if the selector never
 * matches, the observer is disconnected and the promise resolves with null
 * instead of keeping the MutationObserver and its promise alive forever
 * (audit PERF-004). Callers must treat null as "element did not appear".
 */
export const waitForDomElement = (selector: string, observingParent?: Element, timeoutMs = 10000) => {
    return new Promise<Element | null>(resolve => {
        const existing = document.querySelector(selector);
        if (existing) {
            resolve(existing);
            return;
        }

        let settled = false;
        const finish = (element: Element | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout_id);
            observer.disconnect();
            resolve(element);
        };

        const observer = new MutationObserver(() => {
            const matched = document.querySelector(selector);
            if (matched) {
                finish(matched);
            }
        });

        const timeout_id = setTimeout(() => finish(null), timeoutMs);

        observer.observe(observingParent ?? document.body, {
            childList: true,
            subtree: true,
        });
    });
};
