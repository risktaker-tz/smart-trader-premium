import React from 'react';

type TErrorBoundaryProps = {
    children: React.ReactNode;
    fallback?: React.ReactNode;
};

type TErrorBoundaryState = {
    hasError: boolean;
};

export default class SafeArea extends React.Component<TErrorBoundaryProps, TErrorBoundaryState> {
    constructor(props: TErrorBoundaryProps) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error: Error) {
        console.error('SafeArea caught a rendering error:', error.message);
    }

    render() {
        if (this.state.hasError) {
            return this.props.fallback || null;
        }
        return this.props.children;
    }
}