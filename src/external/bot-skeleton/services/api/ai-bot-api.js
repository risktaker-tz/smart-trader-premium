import { api_base } from './api-base';

class AIBotAPI {
    time_interval = null;

    onsocketclose() {
        this.reconnectIfNotConnected();
    }

    init = async (force_create_connection = false) => {
        // Initialize using existing api_base connection
        if (!api_base.api) {
            await api_base.init(force_create_connection);
        }
        
        // Keep connection alive with periodic time requests
        this.getTime();
    };

    getTime() {
        if (!this.time_interval && api_base.api) {
            this.time_interval = setInterval(() => {
                if (api_base.api) {
                    api_base.api.send({ time: 1 });
                }
            }, 30000);
        }
    }

    reconnectIfNotConnected = () => {
        if (api_base.api?.connection?.readyState && api_base.api?.connection?.readyState > 1) {
            // Connection lost, reconnecting
            api_base.init(true);
        }
    };
}

const ai_bot_api = new AIBotAPI();

export default ai_bot_api;
