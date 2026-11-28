import { runInvisibleEvents } from '../utils';

const applySmartSymbolDropdownClasses = field => {
    const option_meta = field.__smartDropdownOptionMeta;
    const menu = field.menu_;

    if (!option_meta || !menu || typeof menu.getChildCount !== 'function') {
        return;
    }

    const menu_element = menu.getElement?.();
    const rendered_items = Array.from(menu_element?.querySelectorAll?.('.goog-menuitem') || []);

    for (let index = 0; index < menu.getChildCount(); index++) {
        const child = menu.getChildAt(index);
        const value = child?.getValue?.() || field.menuGenerator_?.[index]?.[1];
        const element = child?.getElement?.() || rendered_items[index];
        const meta = value ? option_meta[value] : null;

        if (!element || !meta?.is_market_symbol) {
            continue;
        }

        element.classList.remove('smart-symbol-option--active', 'smart-symbol-option--extended');
        element.classList.add(meta.is_extended ? 'smart-symbol-option--extended' : 'smart-symbol-option--active');
    }
};

if (!window.Blockly.FieldDropdown.prototype.__smartSymbolDropdownStylePatch) {
    const original_show_editor = window.Blockly.FieldDropdown.prototype.showEditor_;

    if (typeof original_show_editor === 'function') {
        window.Blockly.FieldDropdown.prototype.showEditor_ = function (...args) {
            const result = original_show_editor.apply(this, args);

            setTimeout(() => applySmartSymbolDropdownClasses(this), 0);
            setTimeout(() => applySmartSymbolDropdownClasses(this), 80);

            return result;
        };

        window.Blockly.FieldDropdown.prototype.__smartSymbolDropdownStylePatch = true;
    }
}

window.Blockly.FieldDropdown.prototype.updateOptions = function (dropdown_options, options = {}) {
    if (window.Blockly.DropDownDiv.isVisible()) {
        window.Blockly.DropDownDiv.hideWithoutAnimation();
    }

    this.menuGenerator_ = dropdown_options;
    this.__smartDropdownOptionMeta = options.option_meta || null;

    // Blockly won't actually fire an event if the oldValue and newValue are the same. This prop
    // sets the event's oldValue to an empty string so it's always executed.
    let previous_value = this.getValue();

    if (options.should_pretend_empty) {
        previous_value = '';
    }

    // Set a flag indicating whether the default value passed to this function is available in the newly
    // set dropdown options, if false the default option will be the first available one.
    const has_default_value = dropdown_options.findIndex(item => item[1] === options.default_value) !== -1;

    runInvisibleEvents(() => {
        //kept this commented to remove console errors
        //this.setValue('');

        if (has_default_value) {
            this.setValue(options.default_value);
        } else if (dropdown_options.length > 0) {
            // Default to first if option isn't available.
            this.setValue(this.menuGenerator_[0][1]);
        } else {
            this.setValue(previous_value);
        }
    });

    // If "should_trigger_event" prop is omitted or set to true, fire an event.
    if (!options.should_trigger_event || options.should_trigger_event === true) {
        const event = new window.Blockly.Events.BlockChange(
            this.sourceBlock_,
            'field',
            this.name,
            previous_value,
            this.getValue()
        );
        event.recordUndo = false;
        event.group = options.event_group;
        window.Blockly.Events.fire(event);
    }
};
