import type { APDConfig, APDExecutionReservation, APDSignal } from '../types';

type ReserveResult = { accepted: true; reservation: APDExecutionReservation } | { accepted: false; reason: string };

export class APDExecutionArbiter {
    private sessionId: string | null = null;
    private active = false;
    private activeActivations = new Set<string>();
    private consumedActivations = new Set<string>();

    start(sessionId: string): void {
        this.sessionId = sessionId;
        this.active = true;
        this.activeActivations.clear();
        this.consumedActivations.clear();
    }

    stop(): void {
        this.active = false;
        this.sessionId = null;
        this.activeActivations.clear();
    }

    reserve(
        signal: APDSignal,
        config: APDConfig,
        sessionPnl: number,
        totalTrades: number,
        isPatternCurrent: (signal: APDSignal) => boolean,
        now = Date.now()
    ): ReserveResult {
        if (!this.active || !this.sessionId || signal.sessionId !== this.sessionId) {
            return { accepted: false, reason: 'APD session is no longer active.' };
        }
        if (this.consumedActivations.has(signal.activationId) || this.activeActivations.has(signal.activationId)) {
            return { accepted: false, reason: 'This signal activation was already consumed.' };
        }
        if (!signal.isRecovery && now - signal.createdAt > 5_000) {
            return { accepted: false, reason: 'Signal expired before execution.' };
        }
        if (!signal.isRecovery && !isPatternCurrent(signal)) {
            return { accepted: false, reason: 'Pattern changed before execution.' };
        }
        if (config.takeProfit > 0 && sessionPnl >= config.takeProfit) {
            return { accepted: false, reason: 'Take Profit reached.' };
        }
        if (config.stopLoss > 0 && sessionPnl <= -config.stopLoss) {
            return { accepted: false, reason: 'Stop Loss reached.' };
        }
        if (config.tradeLimit > 0 && totalTrades >= config.tradeLimit) {
            return { accepted: false, reason: 'Trade limit reached.' };
        }
        if (config.maximumActiveTrades > 0 && this.activeActivations.size >= config.maximumActiveTrades) {
            return { accepted: false, reason: 'Maximum active trades reached.' };
        }

        this.activeActivations.add(signal.activationId);
        this.consumedActivations.add(signal.activationId);
        let released = false;
        return {
            accepted: true,
            reservation: {
                signal,
                release: () => {
                    if (released) return;
                    released = true;
                    this.activeActivations.delete(signal.activationId);
                },
            },
        };
    }

    isCurrent(sessionId: string, activationId: string): boolean {
        return this.active && this.sessionId === sessionId && this.activeActivations.has(activationId);
    }

    getActiveCount(): number {
        return this.activeActivations.size;
    }
}
