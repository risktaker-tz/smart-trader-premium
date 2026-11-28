import { generateDerivApiInstance } from './appId';

class AnalysisAPI {
    api;
    keepAliveTimer = null;

    async init(forceCreateConnection = false) {
        if (!this.api || forceCreateConnection) {
            if (this.api?.connection) {
                this.api.disconnect();
                this.api.connection.removeEventListener('close', this.handleClose);
            }

            this.api = await generateDerivApiInstance();
            this.api?.connection.addEventListener('close', this.handleClose);
            this.keepConnectionAlive();
        }

        this.keepConnectionAlive();
    }

    handleClose = () => {
        this.reconnect();
    };

    keepConnectionAlive() {
        if (!this.keepAliveTimer && this.api) {
            this.keepAliveTimer = setInterval(() => {
                if (this.api) {
                    this.api.send({ time: 1 });
                }
            }, 30000);
        }
    }

    reconnect() {
        if (this.api?.connection?.readyState && this.api?.connection?.readyState > 1) {
            this.init(true);
        }
    }
}

const analysis_api = new AnalysisAPI();

export default analysis_api;
