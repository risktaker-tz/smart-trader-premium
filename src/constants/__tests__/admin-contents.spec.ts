import { ADMIN_TAB_IDS, ADMIN_TAB_NAMES, ADMIN_TABS } from '../admin-contents';

describe('admin tab registry', () => {
    it('keeps the Contact Channels tab addressable under its registry entry', () => {
        // Mobile Payments/Deripay was removed by the approved exclusion pass.
        expect(ADMIN_TABS.MOBILE_PAYMENTS).toBeUndefined();
        expect(ADMIN_TABS.PREMIUM_CONTACTS).toBe(11);
        expect(ADMIN_TAB_NAMES[ADMIN_TABS.PREMIUM_CONTACTS]).toBe('premium_contacts');
        expect(ADMIN_TAB_IDS[ADMIN_TABS.PREMIUM_CONTACTS]).toBe('id-admin-premium-contacts');
    });

    it('keeps every tab index unique so deep links stay deterministic', () => {
        const indexes = Object.values(ADMIN_TABS);
        expect(new Set(indexes).size).toBe(indexes.length);
    });

    it('aligns every tab index with a matching name and id entry', () => {
        const indexes = Object.values(ADMIN_TABS);

        indexes.forEach(index => {
            expect(ADMIN_TAB_NAMES[index]).toBeDefined();
            expect(ADMIN_TAB_IDS[index]).toBeDefined();
        });

        expect(ADMIN_TAB_NAMES).toHaveLength(indexes.length);
        expect(ADMIN_TAB_IDS).toHaveLength(indexes.length);
    });
});
