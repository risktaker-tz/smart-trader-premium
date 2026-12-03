/** Timed Trading Lab families that the Premium scheduler can submit and settle. */
const SIGNAL_CONTRACTS = [
    {
        value: 'rise_fall',
        label: 'Rise/Fall',
        codes: { call: 'CALL', put: 'PUT' },
        labels: { call: 'Rise', put: 'Fall' },
        barrier: false,
        barrier2: false,
        maxSeconds: 365 * 86400,
    },
    {
        value: 'higher_lower',
        label: 'Higher/Lower',
        codes: { call: 'HIGHER', put: 'LOWER' },
        labels: { call: 'Higher', put: 'Lower' },
        barrier: true,
        barrier2: false,
        maxSeconds: 365 * 86400,
    },
    {
        value: 'touch_no_touch',
        label: 'Touch/No Touch',
        codes: { call: 'ONETOUCH', put: 'NOTOUCH' },
        labels: { call: 'Touch', put: 'No Touch' },
        barrier: true,
        barrier2: false,
        maxSeconds: 365 * 86400,
    },
    {
        value: 'between_contracts',
        label: 'Ends Between / Stays Between',
        codes: { call: 'EXPIRYRANGE', put: 'RANGE' },
        labels: { call: 'Ends Between', put: 'Stays Between' },
        barrier: true,
        barrier2: true,
        maxSeconds: 365 * 86400,
    },
    {
        value: 'in_out_contracts',
        label: 'Ends Out / Goes Out',
        codes: { call: 'EXPIRYMISS', put: 'UPORDOWN' },
        labels: { call: 'Ends Out', put: 'Goes Out' },
        barrier: true,
        barrier2: true,
        maxSeconds: 365 * 86400,
    },
    {
        value: 'reset_call_put',
        label: 'Reset Call/Put',
        codes: { call: 'RESETCALL', put: 'RESETPUT' },
        labels: { call: 'Reset Call', put: 'Reset Put' },
        barrier: false,
        barrier2: false,
        maxSeconds: 2 * 3600,
    },
];

const findSignalContract = category => SIGNAL_CONTRACTS.find(contract => contract.value === category);

module.exports = { SIGNAL_CONTRACTS, findSignalContract };
