"use strict";
/**
 * Smart Traders Premium — Range Trader core types.
 *
 * Framework-portable module: no React, no DOM, no Node-only APIs. The engine
 * operates on injected Store/Broker/Clock interfaces so the same code runs on
 * Vercel serverless today and Cloudflare Workers/Durable Objects after the
 * migration (MASTER BRIEF §12, §18).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RANGE_ACTIVATION_OPTIONS = exports.UNIT_MS = exports.GRID_PRESETS_SECONDS = exports.RANGE_DEFAULT_SECONDS = exports.RANGE_MIN_SECONDS = exports.TERMINAL_SESSION_STATUSES = void 0;
/** Terminal statuses — no further automated purchases may be scheduled. */
exports.TERMINAL_SESSION_STATUSES = new Set([
    'stopped',
    'completed',
    'suspended',
    'error_requires_review',
    'manually_sold',
]);
exports.RANGE_MIN_SECONDS = 5 * 60;
exports.RANGE_DEFAULT_SECONDS = 15 * 60;
/** Grid presets — timeframe grid (entry schedule), not necessarily contract duration. */
exports.GRID_PRESETS_SECONDS = [
    exports.RANGE_MIN_SECONDS,
    exports.RANGE_DEFAULT_SECONDS,
    30 * 60, // 30M
    45 * 60, // 45M
    60 * 60, // 1H
    2 * 60 * 60,
    3 * 60 * 60,
    4 * 60 * 60,
    5 * 60 * 60,
    6 * 60 * 60,
    7 * 60 * 60,
    8 * 60 * 60,
    9 * 60 * 60,
    10 * 60 * 60,
    11 * 60 * 60,
    12 * 60 * 60,
    13 * 60 * 60,
    14 * 60 * 60,
    15 * 60 * 60,
    16 * 60 * 60,
    17 * 60 * 60,
    18 * 60 * 60,
    19 * 60 * 60,
    20 * 60 * 60,
    21 * 60 * 60,
    22 * 60 * 60,
    23 * 60 * 60,
    24 * 60 * 60, // 1D
];
exports.UNIT_MS = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
};
exports.RANGE_ACTIVATION_OPTIONS = [
    { value: 'loss', label: 'After Loss(es)' },
    { value: 'win', label: 'After Win(s)' },
    { value: 'recovery_win', label: 'After Recovery Win(s)' },
    { value: 'drawdown', label: 'After Drawdown' },
    { value: 'total_trades', label: 'After N Trades' },
    { value: 'profit_target', label: 'After Profit Target' },
];
