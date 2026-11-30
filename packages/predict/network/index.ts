import type { NetworkProvider, NetworkSample } from '@remiel/contracts/predict';
import type { MobileCellSample, MobileCellSignalPlugin } from '@remiel/contracts/mobile-bridge';
import { normalizeNetworkSample } from './policy.ts';

export { distanceToNoCoverageM, planNetworkSync, emptyNetworkHistory, normalizeNetworkSample, updateNetworkHistory } from './policy.ts';

export type CellSignalSource = MobileCellSignalPlugin;

function fromCellSignal(sample: MobileCellSample): NetworkSample {
  const { available: _cellAvailable, transport, ...metrics } = sample;
  return normalizeNetworkSample({
    ...metrics,
    transport: transport === 'ethernet' || transport === 'vpn' || transport === 'bluetooth' ? 'other' : transport,
  });
}

export class AndroidNetworkProvider implements NetworkProvider {
  #source: CellSignalSource;
  #onError: (error: unknown) => void;
  #listeners = new Set<(sample: NetworkSample) => void>();
  #subscription: Awaited<ReturnType<CellSignalSource['addListener']>> | null = null;
  #changes = Promise.resolve();

  constructor(source: CellSignalSource, onError: (error: unknown) => void = () => {}) {
    this.#source = source;
    this.#onError = onError;
  }

  async getSample(): Promise<NetworkSample> {
    return fromCellSignal(await this.#source.getSnapshot());
  }

  subscribe(listener: (sample: NetworkSample) => void): () => void {
    const subscribed = (sample: NetworkSample) => listener(sample);
    this.#listeners.add(subscribed);
    this.#reconcile();
    return () => {
      if (this.#listeners.delete(subscribed)) this.#reconcile();
    };
  }

  #reconcile(): void {
    this.#changes = this.#changes.then(async () => {
      if (this.#listeners.size && !this.#subscription) {
        const subscription = await this.#source.addListener('signal', (reading) => {
          const sample = fromCellSignal(reading);
          for (const listener of this.#listeners) listener(sample);
        });
        try {
          await this.#source.startListening();
        } catch (error) {
          await subscription.remove();
          throw error;
        }
        this.#subscription = subscription;
      } else if (!this.#listeners.size && this.#subscription) {
        await this.#subscription.remove();
        this.#subscription = null;
        await this.#source.stopListening();
      }
    }).catch(error => this.#onError(error));
  }
}

export class ReplayNetworkProvider implements NetworkProvider {
  #trace: readonly NetworkSample[];
  #next = 0;
  #time = -Infinity;
  #sample: NetworkSample | null = null;
  #listeners = new Set<(sample: NetworkSample) => void>();

  constructor(trace: readonly NetworkSample[]) {
    if (trace.some(sample => !Number.isSafeInteger(sample.t))) throw new RangeError('Invalid network trace timestamp');
    this.#trace = trace.map(normalizeNetworkSample).sort((a, b) => a.t - b.t);
  }

  static fromCellSignalSamples(trace: readonly MobileCellSample[]): ReplayNetworkProvider {
    return new ReplayNetworkProvider(trace.map(fromCellSignal));
  }

  async getSample(): Promise<NetworkSample | null> {
    return this.#sample;
  }

  subscribe(listener: (sample: NetworkSample) => void): () => void {
    const subscribed = (sample: NetworkSample) => listener(sample);
    this.#listeners.add(subscribed);
    return () => { this.#listeners.delete(subscribed); };
  }

  advanceTo(timeMs: number): void {
    if (!Number.isFinite(timeMs) || timeMs < this.#time) throw new RangeError('Replay time must advance monotonically');
    this.#time = timeMs;
    while (this.#next < this.#trace.length && this.#trace[this.#next]!.t <= timeMs) {
      this.#sample = this.#trace[this.#next++]!;
      for (const listener of this.#listeners) listener(this.#sample);
    }
  }
}

