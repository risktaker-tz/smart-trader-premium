import { ArrowRight, Radar, SlidersHorizontal } from 'lucide-react';
import type { APDOperatingMode } from './types';

type APDModeGatewayProps = {
    onSelect: (mode: APDOperatingMode) => void;
};

const APDModeGateway = ({ onSelect }: APDModeGatewayProps) => (
    <main className='apd-workspace apd-gateway'>
        <header className='apd-gateway__header'>
            <span className='apd-workspace__eyebrow'>Digit intelligence</span>
            <h1>Auto Pattern Detector</h1>
            <p>Choose how you want to configure this APD session.</p>
        </header>

        <section className='apd-gateway__choices' aria-label='Choose APD operating mode'>
            <button type='button' className='apd-gateway__choice' onClick={() => onSelect('manual')}>
                <span className='apd-gateway__icon' aria-hidden='true'>
                    <SlidersHorizontal size={24} />
                </span>
                <span className='apd-gateway__copy'>
                    <strong>Manual Mode</strong>
                    <span>Open the complete APD workspace and control every setting directly.</span>
                </span>
                <ArrowRight className='apd-gateway__arrow' size={20} aria-hidden='true' />
            </button>

            <button type='button' className='apd-gateway__choice' onClick={() => onSelect('auto')}>
                <span className='apd-gateway__icon' aria-hidden='true'>
                    <Radar size={24} />
                </span>
                <span className='apd-gateway__copy'>
                    <strong>Auto Mode</strong>
                    <span>Use a guided setup before the APD begins its protected automatic scan cycle.</span>
                </span>
                <ArrowRight className='apd-gateway__arrow' size={20} aria-hidden='true' />
            </button>
        </section>
    </main>
);

export default APDModeGateway;
