import { generateDerivApiInstance } from './appId';

export class PriceDisplayAPI {
    api;
    time_interval = null;
    init_promise = null;
    reconnect_listeners = new Set();

    onsocketclose = () => {
        void this.reconnectIfNotConnected();
    };

    init = async (force_create_connection = false) => {
        if (this.init_promise) {
            return this.init_promise;
        }

        if (this.api && !force_create_connection) {
            this.getTime();
            return this.api;
        }

        this.init_promise = (async () => {
            const previous_api = this.api;
            if (previous_api?.connection) {
                // Remove the exact listener before disconnecting. Disconnect emits close,
                // so doing this afterwards recursively created overlapping quote sockets.
                previous_api.connection.removeEventListener('close', this.onsocketclose);
                previous_api.disconnect();
            }

            const next_api = await generateDerivApiInstance();
            this.api = next_api;
            next_api?.connection?.addEventListener('close', this.onsocketclose);
            this.getTime();

            if (force_create_connection) {
                this.reconnect_listeners.forEach(listener => {
                    try {
                        listener();
                    } catch {
                        // One view must not prevent other quote consumers from reconnecting.
                    }
                });
            }

            return next_api;
        })().finally(() => {
            this.init_promise = null;
        });

        return this.init_promise;
    };

    subscribeReconnect(listener) {
        this.reconnect_listeners.add(listener);
        return () => this.reconnect_listeners.delete(listener);
    }

    getTime() {
        if (!this.time_interval && this.api) {
            this.time_interval = setInterval(() => {
                if (this.api) {
                    this.api.send({ time: 1 }).catch(() => {});
                }
            }, 30000);
        }
    }

    reconnectIfNotConnected = async () => {
        if (this.api?.connection?.readyState && this.api?.connection?.readyState > 1) {
            await this.init(true);
        }
    };
}

const price_display_api = new PriceDisplayAPI();

export default price_display_api;
