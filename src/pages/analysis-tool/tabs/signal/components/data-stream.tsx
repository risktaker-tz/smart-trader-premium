import React, { useEffect, useRef, useMemo } from 'react';
import './data-stream.scss';

type DataStreamProps = {
    strategy: string;
    market: string;
    isActive: boolean;
};

const INITIAL_MESSAGES = [
    'Connecting to server...',
    'Analysing {strategy} on {market}...',
    'Retrieving market data...',
    'Error: Timeout connecting to node...',
    'Attempting reconnect...',
    'Data stream detected',
];

const generateRandomString = (length: number): string => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+-=[]{}|;:,.<>?';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
};

const DataStream: React.FC<DataStreamProps> = ({ strategy, market, isActive }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    // Generate text content once - no re-renders
    const textContent = useMemo(() => {
        if (!isActive) return '';

        // Initialize with initial messages
        const initialLines: string[] = [];
        INITIAL_MESSAGES.forEach(msg => {
            const processedMsg = msg.replace('{strategy}', strategy).replace('{market}', market);
            initialLines.push(processedMsg);
        });

        // Generate random character strings once
        const randomStrings: string[] = [];
        for (let i = 0; i < 100; i++) {
            randomStrings.push(generateRandomString(40));
        }

        // Create a long paragraph of text that wraps naturally
        const allText = [...initialLines, ...randomStrings].join(' ');
        // Repeat it multiple times for seamless scrolling
        return Array(10).fill(allText).join(' ');
    }, [isActive, strategy, market]);

    useEffect(() => {
        if (!isActive) {
            if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current.currentTime = 0;
            }
            return;
        }

        // Play sound once (not looped)
        if (audioRef.current) {
            audioRef.current.loop = false;
            audioRef.current.play().catch(err => {
                console.warn('Failed to play sound:', err);
            });
        }

        return () => {
            if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current.currentTime = 0;
            }
        };
    }, [isActive]);

    // Get audio source path using the same pattern as other audio files
    const audioSrc = `${(window as any).__webpack_public_path__ || ''}assets/media/scanning.mp3`;

    if (!isActive || !textContent) {
        return (
            <>
                <audio ref={audioRef} src={audioSrc} preload='auto' aria-label='scanning audio' />
                <div className='data-stream' ref={containerRef} />
            </>
        );
    }

    return (
        <>
            <audio ref={audioRef} src={audioSrc} preload='auto' aria-label='scanning audio' />
            <div className='data-stream' ref={containerRef}>
                <div className='data-stream__text'>{textContent}</div>
                <div className='data-stream__text'>{textContent}</div>
            </div>
        </>
    );
};

export default DataStream;
