// ═══════════════════════════════════════════════════════════════════
// Under Development badge — new contract families only
// ═══════════════════════════════════════════════════════════════════
// Appended at the end of every NEW contract family's name (dropdown,
// trading card title, Live Barrier Updates card, Live Chart card) so
// users always know these families are still under development.
//
// The eight new families are the ONLY consumers of this badge — the
// pre-existing contract types and tools are never badged and their
// name rendering is untouched.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import classNames from 'classnames';

interface UnderDevelopmentBadgeProps {
    className?: string;
}

const UnderDevelopmentBadge: React.FC<UnderDevelopmentBadgeProps> = ({ className }) => (
    <span
        className={classNames('dtl__dev-badge', className)}
        role='status'
        aria-label='Under development'
        title='Under development — this contract family is still being built out'
    >
        Under Development
    </span>
);

export default UnderDevelopmentBadge;
