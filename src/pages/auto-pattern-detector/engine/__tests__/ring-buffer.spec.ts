import { RingBuffer } from '../ring-buffer';

describe('RingBuffer', () => {
    it('preserves insertion order and returns the evicted value at capacity', () => {
        const buffer = new RingBuffer<number>(3);

        expect(buffer.push(1)).toBeUndefined();
        buffer.push(2);
        buffer.push(3);
        expect(buffer.push(4)).toBe(1);
        expect(buffer.toArray()).toEqual([2, 3, 4]);
        expect(buffer.last(2)).toEqual([3, 4]);
        expect(buffer.at(0)).toBe(2);
        expect(buffer.at(-1)).toBe(4);
    });

    it('retains the newest values when capacity changes and clears completely', () => {
        const buffer = new RingBuffer<number>(4);
        [1, 2, 3, 4].forEach(value => buffer.push(value));

        buffer.setCapacity(2);
        expect(buffer.toArray()).toEqual([3, 4]);
        buffer.setCapacity(5);
        buffer.push(5);
        expect(buffer.toArray()).toEqual([3, 4, 5]);

        buffer.clear();
        expect(buffer.size()).toBe(0);
        expect(buffer.toArray()).toEqual([]);
        expect(buffer.at(0)).toBeUndefined();
    });
});
