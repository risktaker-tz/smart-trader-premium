export class RingBuffer<T> {
    private values: Array<T | undefined> = [];
    private start = 0;
    private length = 0;

    constructor(private capacity: number) {
        this.capacity = Math.max(1, Math.floor(capacity));
    }

    push(value: T): T | undefined {
        if (this.length < this.capacity) {
            this.values[(this.start + this.length) % this.capacity] = value;
            this.length += 1;
            return undefined;
        }
        const evicted = this.values[this.start];
        this.values[this.start] = value;
        this.start = (this.start + 1) % this.capacity;
        return evicted;
    }

    setCapacity(capacity: number): void {
        const nextCapacity = Math.max(1, Math.floor(capacity));
        if (nextCapacity === this.capacity) return;
        const retained = this.last(nextCapacity);
        this.capacity = nextCapacity;
        this.values = retained;
        this.start = 0;
        this.length = retained.length;
    }

    clear(): void {
        this.values = [];
        this.start = 0;
        this.length = 0;
    }

    size(): number {
        return this.length;
    }

    at(index: number): T | undefined {
        const resolved = index < 0 ? this.length + index : index;
        if (resolved < 0 || resolved >= this.length) return undefined;
        return this.values[(this.start + resolved) % this.capacity];
    }

    last(count = 1): T[] {
        const take = Math.min(this.length, Math.max(0, Math.floor(count)));
        const offset = this.length - take;
        return Array.from({ length: take }, (_, index) => this.at(offset + index) as T);
    }

    toArray(): T[] {
        return this.last(this.length);
    }
}
