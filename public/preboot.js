// Capture the browser’s install prompt before the app bundle starts.
(function () {
    window.addEventListener('beforeinstallprompt', function (event) {
        event.preventDefault();
        window.deferredPrompt = event;
        window.dispatchEvent(new Event('premium:install-change'));
    });
    window.addEventListener('appinstalled', function () {
        window.deferredPrompt = null;
        window.dispatchEvent(new Event('premium:install-change'));
    });
})();

(function () {
    var createMemoryStorage = function () {
        var values = {};
        return {
            get length() {
                return Object.keys(values).length;
            },
            clear: function () {
                values = {};
            },
            getItem: function (key) {
                return Object.prototype.hasOwnProperty.call(values, String(key)) ? values[String(key)] : null;
            },
            key: function (index) {
                return Object.keys(values)[index] || null;
            },
            removeItem: function (key) {
                delete values[String(key)];
            },
            setItem: function (key, value) {
                values[String(key)] = String(value);
            },
        };
    };

    var defineFallback = function (name, value) {
        try {
            if (typeof window[name] === 'undefined') {
                Object.defineProperty(window, name, { configurable: true, value: value });
            }
        } catch (error) {
            window[name] = value;
        }
    };

    var safeStorage = function (name) {
        try {
            var storage = window[name];
            var key = '__smart_traders_storage_test__';
            storage.setItem(key, '1');
            storage.removeItem(key);
            return storage;
        } catch (error) {
            return createMemoryStorage();
        }
    };

    defineFallback('localStorage', safeStorage('localStorage'));
    defineFallback('sessionStorage', safeStorage('sessionStorage'));
    defineFallback('navigator', window.navigator || { userAgent: '' });
    defineFallback('performance', window.performance || { now: function () { return Date.now(); } });

    var persistentStorage = window.localStorage;
    var secureStorage = window.sessionStorage;
    var sensitiveKeys = new Set([
        'accountsList',
        'authToken',
        'callback_token',
        'client.accounts',
        'client_account_details',
        'clientAccounts',
        'copy_trading_tokens',
        'google_access_token',
        'session_token',
        'tokenList',
        'trader_accounts_states',
    ]);
    var isSensitiveKey = function (key) {
        var normalized = String(key || '');
        return sensitiveKeys.has(normalized) || /(^|[._-])token([._-]|$)/i.test(normalized);
    };

    try {
        for (var index = persistentStorage.length - 1; index >= 0; index -= 1) {
            var storedKey = persistentStorage.key(index);
            if (!storedKey || !isSensitiveKey(storedKey)) continue;
            var storedValue = persistentStorage.getItem(storedKey);
            if (storedValue !== null) secureStorage.setItem(storedKey, storedValue);
            persistentStorage.removeItem(storedKey);
        }

        var guardedStorage = new Proxy(persistentStorage, {
            get: function (target, property) {
                if (property === 'getItem') {
                    return function (key) {
                        return isSensitiveKey(key) ? secureStorage.getItem(String(key)) : target.getItem(String(key));
                    };
                }
                if (property === 'setItem') {
                    return function (key, value) {
                        if (isSensitiveKey(key)) {
                            secureStorage.setItem(String(key), String(value));
                            target.removeItem(String(key));
                            return;
                        }
                        target.setItem(String(key), String(value));
                    };
                }
                if (property === 'removeItem') {
                    return function (key) {
                        secureStorage.removeItem(String(key));
                        target.removeItem(String(key));
                    };
                }
                var value = Reflect.get(target, property, target);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
        Object.defineProperty(window, 'localStorage', { configurable: true, value: guardedStorage });
    } catch (error) {
        // Browsers that do not allow a storage facade still receive the one-time migration above.
    }

    try {
        document.cookie = 'session_token=; Max-Age=0; path=/; SameSite=Lax';
    } catch (error) {
        // Cookie cleanup is best effort for legacy sessions.
    }
    window.__smartTradersPrebootReady = true;
})();
