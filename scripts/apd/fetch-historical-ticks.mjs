import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import WebSocket from 'ws';

const PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const DEFAULT_SYMBOLS = ['1HZ10V', 'R_100'];
const DEFAULT_TICK_COUNT = 20_000;
const SERVER_BATCH_LIMIT = 1_000;
const REQUEST_TIMEOUT_MS = 20_000;
const BETWEEN_BATCHES_MS = 75;

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const decimalPlacesFromPip = pipSize => {
    const normalized = Number(pipSize);
    if (!Number.isFinite(normalized) || normalized <= 0) return null;
    const asText = normalized.toFixed(12).replace(/0+$/, '');
    const decimalPoint = asText.indexOf('.');
    return decimalPoint < 0 ? 0 : asText.length - decimalPoint - 1;
};

const extractDigit = (price, decimalPlaces) => {
    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice) || !Number.isInteger(decimalPlaces) || decimalPlaces < 0) return null;
    return Number(numericPrice.toFixed(decimalPlaces).slice(-1));
};

class DerivPublicClient {
    constructor(url = PUBLIC_WS_URL) {
        this.url = url;
        this.socket = null;
        this.nextRequestId = 1;
        this.pending = new Map();
    }

    async connect() {
        if (this.socket?.readyState === WebSocket.OPEN) return;
        this.socket = new WebSocket(this.url);
        this.socket.on('message', payload => this.handleMessage(payload));
        this.socket.on('close', () => this.rejectAll(new Error('Deriv public WebSocket closed.')));
        this.socket.on('error', error => this.rejectAll(error));
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Timed out connecting to Deriv.')), REQUEST_TIMEOUT_MS);
            this.socket.once('open', () => {
                clearTimeout(timeout);
                resolve();
            });
            this.socket.once('error', error => {
                clearTimeout(timeout);
                reject(error);
            });
        });
    }

    handleMessage(payload) {
        let response;
        try {
            response = JSON.parse(payload.toString());
        } catch {
            return;
        }
        const requestId = Number(response.req_id);
        const pendingRequest = this.pending.get(requestId);
        if (!pendingRequest) return;
        this.pending.delete(requestId);
        clearTimeout(pendingRequest.timeout);
        if (response.error) {
            pendingRequest.reject(new Error(response.error.message || response.error.code || 'Deriv request failed.'));
            return;
        }
        pendingRequest.resolve(response);
    }

    rejectAll(error) {
        this.pending.forEach(pendingRequest => {
            clearTimeout(pendingRequest.timeout);
            pendingRequest.reject(error);
        });
        this.pending.clear();
    }

    request(payload) {
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error('Deriv public WebSocket is not connected.'));
        }
        const requestId = this.nextRequestId++;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                this.pending.delete(requestId);
                reject(new Error(`Deriv request ${requestId} timed out.`));
            }, REQUEST_TIMEOUT_MS);
            this.pending.set(requestId, { resolve, reject, timeout });
            this.socket.send(JSON.stringify({ ...payload, req_id: requestId }));
        });
    }

    close() {
        this.rejectAll(new Error('Deriv public WebSocket client closed.'));
        this.socket?.close();
        this.socket = null;
    }
}

const normalizeSymbolMetadata = raw => ({
    symbol: raw.symbol || raw.underlying_symbol,
    displayName: raw.display_name || raw.underlying_symbol_name || raw.symbol || raw.underlying_symbol,
    market: raw.market || '',
    submarket: raw.submarket || '',
    pipSize: Number(raw.pip_size),
    decimalPlaces: decimalPlacesFromPip(raw.pip_size),
});

const fetchSymbolHistory = async (client, metadata, targetCount) => {
    const rows = [];
    let end = 'latest';
    let invalidCount = 0;
    let receivedCount = 0;

    while (rows.length < targetCount) {
        const response = await client.request({
            ticks_history: metadata.symbol,
            count: Math.min(SERVER_BATCH_LIMIT, targetCount - rows.length),
            end,
            style: 'ticks',
        });
        const prices = response.history?.prices || [];
        const times = response.history?.times || [];
        if (!prices.length || prices.length !== times.length) break;
        receivedCount += prices.length;

        for (let index = 0; index < prices.length; index += 1) {
            const epoch = Number(times[index]);
            const price = Number(prices[index]);
            const digit = extractDigit(price, metadata.decimalPlaces);
            if (!Number.isInteger(epoch) || epoch <= 0 || !Number.isFinite(price) || digit === null) {
                invalidCount += 1;
                continue;
            }
            rows.push({ epoch, price, digit });
        }

        const earliestEpoch = Math.min(...times.map(Number).filter(Number.isFinite));
        if (!Number.isFinite(earliestEpoch)) break;
        end = earliestEpoch - 1;
        if (rows.length < targetCount) await sleep(BETWEEN_BATCHES_MS);
    }

    rows.sort((left, right) => left.epoch - right.epoch);
    const unique = [];
    const seen = new Set();
    for (const row of rows) {
        const key = `${row.epoch}|${row.price.toFixed(metadata.decimalPlaces)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(row);
    }
    const duplicateCount = rows.length - unique.length;
    const ticks = unique.slice(-targetCount);
    if (ticks.length !== targetCount) {
        throw new Error(`${metadata.symbol}: expected ${targetCount} valid ticks, received ${ticks.length}.`);
    }
    for (let index = 1; index < ticks.length; index += 1) {
        if (ticks[index].epoch < ticks[index - 1].epoch) {
            throw new Error(`${metadata.symbol}: chronological ordering validation failed at index ${index}.`);
        }
    }

    return {
        metadata: {
            ...metadata,
            requestedTickCount: targetCount,
            tickCount: ticks.length,
            receivedCount,
            duplicateCount,
            invalidCount,
            firstEpoch: ticks[0].epoch,
            lastEpoch: ticks[ticks.length - 1].epoch,
            collectedAt: new Date().toISOString(),
            source: PUBLIC_WS_URL,
        },
        ticks,
    };
};

const parseArguments = () => {
    const symbolsArgument = process.argv.find(argument => argument.startsWith('--symbols='));
    const countArgument = process.argv.find(argument => argument.startsWith('--count='));
    const outputArgument = process.argv.find(argument => argument.startsWith('--output='));
    const symbols = symbolsArgument
        ? symbolsArgument.slice('--symbols='.length).split(',').map(symbol => symbol.trim()).filter(Boolean)
        : DEFAULT_SYMBOLS;
    const requestedCount = Number(countArgument?.slice('--count='.length) || DEFAULT_TICK_COUNT);
    if (!Number.isInteger(requestedCount) || requestedCount < 1) {
        throw new Error('--count must be a positive whole number.');
    }
    return {
        symbols,
        requestedCount,
        outputDirectory: path.resolve(outputArgument?.slice('--output='.length) || 'tool-results/apd-history'),
    };
};

const main = async () => {
    const { symbols, requestedCount, outputDirectory } = parseArguments();
    const client = new DerivPublicClient();
    await client.connect();
    try {
        const activeSymbolsResponse = await client.request({ active_symbols: 'brief' });
        const metadataBySymbol = new Map(
            (activeSymbolsResponse.active_symbols || [])
                .map(normalizeSymbolMetadata)
                .filter(metadata => metadata.symbol && metadata.decimalPlaces !== null)
                .map(metadata => [metadata.symbol, metadata]),
        );
        await fs.mkdir(outputDirectory, { recursive: true });
        const index = [];

        for (const symbol of symbols) {
            const metadata = metadataBySymbol.get(symbol);
            if (!metadata) throw new Error(`Could not resolve active-symbol metadata for ${symbol}.`);
            process.stdout.write(`Collecting ${requestedCount.toLocaleString()} ticks for ${metadata.displayName} (${symbol})...\n`);
            const dataset = await fetchSymbolHistory(client, metadata, requestedCount);
            await fs.writeFile(
                path.join(outputDirectory, `${symbol}.json`),
                `${JSON.stringify(dataset)}\n`,
                'utf8',
            );
            index.push(dataset.metadata);
            process.stdout.write(
                `Validated ${dataset.metadata.tickCount.toLocaleString()} ticks, ${dataset.metadata.firstEpoch} -> ${dataset.metadata.lastEpoch}; ` +
                `${dataset.metadata.duplicateCount} duplicates and ${dataset.metadata.invalidCount} invalid rows removed.\n`,
            );
        }

        await fs.writeFile(
            path.join(outputDirectory, 'metadata.json'),
            `${JSON.stringify({ generatedAt: new Date().toISOString(), datasets: index }, null, 2)}\n`,
            'utf8',
        );
    } finally {
        client.close();
    }
};

main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
});
