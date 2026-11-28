import React, { createContext, useContext, useState, useCallback } from 'react';

export type TInitializationState = {
    isAuthComplete: boolean;
    isApiInitialized: boolean;
    isStoreReady: boolean;
    isAppContentReady: boolean;
    loadingMessage: string | null;
};

type TInitializationContext = {
    state: TInitializationState;
    setAuthComplete: (value: boolean) => void;
    setApiInitialized: (value: boolean) => void;
    setStoreReady: (value: boolean) => void;
    setAppContentReady: (value: boolean) => void;
    setLoadingMessage: (message: string | null) => void;
    isInitializationComplete: boolean;
};

const InitializationContext = createContext<TInitializationContext | null>(null);

export const InitializationProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
    const [state, setState] = useState<TInitializationState>({
        isAuthComplete: false,
        isApiInitialized: false,
        isStoreReady: false,
        isAppContentReady: false,
        loadingMessage: null,
    });

    const setAuthComplete = useCallback((value: boolean) => {
        setState(prev => ({ ...prev, isAuthComplete: value }));
    }, []);

    const setApiInitialized = useCallback((value: boolean) => {
        setState(prev => ({ ...prev, isApiInitialized: value }));
    }, []);

    const setStoreReady = useCallback((value: boolean) => {
        setState(prev => ({ ...prev, isStoreReady: value }));
    }, []);

    const setAppContentReady = useCallback((value: boolean) => {
        setState(prev => ({ ...prev, isAppContentReady: value }));
    }, []);

    const setLoadingMessage = useCallback((message: string | null) => {
        setState(prev => ({ ...prev, loadingMessage: message }));
    }, []);

    const isInitializationComplete = 
        state.isAuthComplete && 
        state.isApiInitialized && 
        state.isStoreReady && 
        state.isAppContentReady;

    const value: TInitializationContext = {
        state,
        setAuthComplete,
        setApiInitialized,
        setStoreReady,
        setAppContentReady,
        setLoadingMessage,
        isInitializationComplete,
    };

    return (
        <InitializationContext.Provider value={value}>
            {children}
        </InitializationContext.Provider>
    );
};

export const useInitialization = () => {
    const context = useContext(InitializationContext);
    if (!context) {
        throw new Error('useInitialization must be used within an InitializationProvider');
    }
    return context;
};

