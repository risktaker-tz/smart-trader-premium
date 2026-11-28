(function () {
    try {
        // Cross-origin rendering means the logout channel is not the app window.
        void (top.location.hostname === self.location.hostname);
    } catch (error) {
        localStorage.removeItem('accountsList');
        localStorage.removeItem('clientAccounts');
        localStorage.removeItem('callback_token');
        localStorage.removeItem('authToken');
        localStorage.removeItem('active_loginid');
        localStorage.removeItem('client.accounts');
    }
})();
