import fs from 'node:fs';
import path from 'node:path';

const mainStyles = fs.readFileSync(path.resolve(__dirname, '../main.scss'), 'utf8');

describe('primary navigation style isolation', () => {
    it('keeps the selected navigation item identifiable without the cyan underline', () => {
        expect(mainStyles).toContain('&.dc-tabs__item--is-scrollable-and-active::after');
        expect(mainStyles).toMatch(/&\.dc-tabs__item--is-scrollable-and-active::after\s*\{\s*display:\s*none;/);
    });

    it('applies scrollbar sizing only to the primary navigation header', () => {
        expect(mainStyles).toContain('.dc-tabs__list--main__tabs > .dc-themed-scrollbars-wrapper');
        expect(mainStyles).not.toMatch(/^\s*\.dc-themed-scrollbars-wrapper\s*\{/m);
    });

    it('uses one compact height through the navigation bar and selected item', () => {
        expect(mainStyles).toContain('--primary-navigation-height: 4rem');
        expect(mainStyles).toMatch(
            /&__list--main__tabs\s*\{[\s\S]*?height:\s*var\(--primary-navigation-height\);[\s\S]*?min-height:\s*var\(--primary-navigation-height\);/
        );
        expect(mainStyles).toMatch(
            /&__item--main__tabs\s*\{[\s\S]*?height:\s*var\(--primary-navigation-height\);[\s\S]*?min-height:\s*var\(--primary-navigation-height\);/
        );
        expect(mainStyles).toMatch(
            /\.dc-tabs__list--main__tabs > \.dc-themed-scrollbars-wrapper\s*\{[\s\S]*?height:\s*var\(--primary-navigation-height\);[\s\S]*?margin-bottom:\s*0;[\s\S]*?padding-bottom:\s*0;/
        );
    });
});
