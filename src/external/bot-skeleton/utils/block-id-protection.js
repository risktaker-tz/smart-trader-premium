/**
 * Block ID Protection Utility
 * Removes and restores <next> tag between trade_definition_market and trade_definition_tradetype
 * to prevent usage on other platforms.
 */

/**
 * Removes the <next> tag between trade_definition_market and trade_definition_tradetype blocks.
 * Removes any surrounding whitespace/empty lines.
 * This breaks the connection on other platforms while our platform can restore it.
 * 
 * @param {Element} xml - XML DOM element
 */
export const removeNextTag = (xml) => {
    if (!xml) return;

    // Find all trade_definition_market blocks
    const marketBlocks = xml.querySelectorAll('block[type="trade_definition_market"]');
    
    marketBlocks.forEach(marketBlock => {
        // Find <next> child elements
        const nextTags = Array.from(marketBlock.children).filter(
            child => child.tagName && child.tagName.toLowerCase() === 'next'
        );
        
        nextTags.forEach(nextTag => {
            // Check if this <next> contains a trade_definition_tradetype block
            const tradetypeBlock = nextTag.querySelector('block[type="trade_definition_tradetype"]');
            
            if (tradetypeBlock) {
                // Get the last field before removing anything (to know where to insert)
                const fields = Array.from(marketBlock.children).filter(
                    child => child.tagName && child.tagName.toLowerCase() === 'field'
                );
                
                // Get next sibling after nextTag to clean up whitespace
                const nextAfterNextTag = nextTag.nextSibling;
                
                // Remove the <next> wrapper (this also removes tradetypeBlock from DOM, but we have a reference)
                marketBlock.removeChild(nextTag);
                
                // Remove any whitespace text nodes that were after the <next> tag
                if (nextAfterNextTag && nextAfterNextTag.nodeType === 3 && nextAfterNextTag.textContent.trim() === '') {
                    marketBlock.removeChild(nextAfterNextTag);
                }
                
                // Insert trade_definition_tradetype as a direct child after the fields
                if (fields.length > 0) {
                    const lastField = fields[fields.length - 1];
                    // Insert tradetype block after last field
                    if (lastField.nextSibling) {
                        marketBlock.insertBefore(tradetypeBlock, lastField.nextSibling);
                    } else {
                        marketBlock.appendChild(tradetypeBlock);
                    }
                } else {
                    // No fields, just append
                    marketBlock.appendChild(tradetypeBlock);
                }
            }
        });
    });
};

/**
 * Restores the missing <next> tag between trade_definition_market and trade_definition_tradetype blocks.
 * This is called on load to fix the connection before Blockly parses.
 * 
 * @param {Element} xml - XML DOM element
 */
export const restoreNextTag = (xml) => {
    if (!xml) return;

    // Find all trade_definition_market blocks
    const marketBlocks = xml.querySelectorAll('block[type="trade_definition_market"]');
    
    marketBlocks.forEach(marketBlock => {
        // Check if marketBlock already has a <next> tag
        const hasNextTag = Array.from(marketBlock.children).some(
            child => child.tagName && child.tagName.toLowerCase() === 'next'
        );
        
        if (!hasNextTag) {
            // Find the direct child trade_definition_tradetype block (without <next> wrapper)
            const children = Array.from(marketBlock.children);
            let tradetypeIndex = -1;
            
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                if (child.tagName && 
                    child.tagName.toLowerCase() === 'block' && 
                    child.getAttribute('type') === 'trade_definition_tradetype') {
                    tradetypeIndex = i;
                    break;
                }
            }
            
            if (tradetypeIndex !== -1) {
                const tradetypeBlock = children[tradetypeIndex];
                
                // Remove it from current position
                marketBlock.removeChild(tradetypeBlock);
                
                // Remove empty line text nodes if they exist
                const textNodes = Array.from(marketBlock.childNodes).filter(
                    node => node.nodeType === 3 && node.textContent.trim() === ''
                );
                textNodes.forEach(node => marketBlock.removeChild(node));
                
                // Create <next> element
                const nextTag = xml.ownerDocument.createElement('next');
                
                // Append trade_definition_tradetype inside <next>
                nextTag.appendChild(tradetypeBlock);
                
                // Find position to insert <next> (after last field)
                const fields = Array.from(marketBlock.children).filter(
                    child => child.tagName && child.tagName.toLowerCase() === 'field'
                );
                
                if (fields.length > 0) {
                    const lastField = fields[fields.length - 1];
                    // Insert after last field
                    if (lastField.nextSibling) {
                        marketBlock.insertBefore(nextTag, lastField.nextSibling);
                    } else {
                        marketBlock.appendChild(nextTag);
                    }
                } else {
                    // No fields, just append
                    marketBlock.appendChild(nextTag);
                }
            }
        }
    });
};

