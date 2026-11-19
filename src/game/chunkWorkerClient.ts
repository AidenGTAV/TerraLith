// ============================================================================
// CHUNK WORKER POOL CLIENT (VITE ?worker SPLIT CHUNK + GRACEFUL FALLBACK)
// ============================================================================

import ChunkWorker from './chunkWorker?worker';
import type { ChunkMeshInput } from './chunkCore';
import type { ChunkWorkerRequest, ChunkWorkerResponse } from './chunkWorker';

export interface ChunkWorkerCallbacks {
  onGenerated: (msg: Extract<ChunkWorkerResponse, { type: 'generated' }>) => void;
  onMeshed: (msg: Extract<ChunkWorkerResponse, { type: 'meshed' }>) => void;
}

export interface ChunkWorkerPoolLike {
  readonly isActive: boolean;
  readonly totalInflight: number;
  setCallbacks: (callbacks: ChunkWorkerCallbacks) => void;
  submitGenerate: (cx: number, cz: number, seed: number, diffs?: Array<[number, number]>) => boolean;
  submitMesh: (input: ChunkMeshInput, chunkVersion: number) => boolean;
  dispose: () => void;
}

interface WorkerSlot {
  worker: Worker;
  inflight: number;
}

export class ChunkWorkerPool implements ChunkWorkerPoolLike {
  private slots: WorkerSlot[] = [];
  private nextJobId = 1;
  private disposed = false;
  private callbacks: ChunkWorkerCallbacks;

  constructor(callbacks?: ChunkWorkerCallbacks, desiredWorkers = 2) {
    this.callbacks = callbacks ?? { onGenerated: () => {}, onMeshed: () => {} };
    if (typeof Worker === 'undefined') return;

    const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
    const count = Math.max(1, Math.min(desiredWorkers, cores >= 4 ? 2 : 1));

    for (let i = 0; i < count; i++) {
      try {
        const worker = new ChunkWorker();
        const slot: WorkerSlot = { worker, inflight: 0 };
        worker.onmessage = (ev: MessageEvent<ChunkWorkerResponse>) => {
          slot.inflight = Math.max(0, slot.inflight - 1);
          if (this.disposed) return;
          const msg = ev.data;
          if (msg.type === 'generated') {
            this.callbacks.onGenerated(msg);
          } else if (msg.type === 'meshed') {
            this.callbacks.onMeshed(msg);
          }
        };
        worker.onerror = () => {
          slot.inflight = Math.max(0, slot.inflight - 1);
        };
        this.slots.push(slot);
      } catch {
        // Fallback gracefully to main-thread time-sliced execution if Worker creation is blocked
        break;
      }
    }
  }

  public get isActive(): boolean {
    return !this.disposed && this.slots.length > 0;
  }

  public setCallbacks(callbacks: ChunkWorkerCallbacks): void {
    this.callbacks = callbacks;
  }

  public get totalInflight(): number {
    let sum = 0;
    for (const s of this.slots) sum += s.inflight;
    return sum;
  }

  private pickLeastBusy(): WorkerSlot | null {
    if (this.slots.length === 0) return null;
    let best = this.slots[0];
    for (let i = 1; i < this.slots.length; i++) {
      if (this.slots[i].inflight < best.inflight) {
        best = this.slots[i];
      }
    }
    return best;
  }

  public submitGenerate(cx: number, cz: number, seed: number, diffs?: Array<[number, number]>): boolean {
    const slot = this.pickLeastBusy();
    if (!slot) return false;
    const req: ChunkWorkerRequest = {
      type: 'generate',
      jobId: this.nextJobId++,
      cx,
      cz,
      seed,
      diffs,
    };
    slot.inflight++;
    slot.worker.postMessage(req);
    return true;
  }

  public submitMesh(input: ChunkMeshInput, chunkVersion: number): boolean {
    const slot = this.pickLeastBusy();
    if (!slot) return false;
    const req: ChunkWorkerRequest = {
      type: 'mesh',
      jobId: this.nextJobId++,
      chunkVersion,
      ...input,
    };
    slot.inflight++;
    const transfers: Transferable[] = [input.paddedBlocks.buffer, input.paddedSkyTop.buffer];
    if (input.paddedBlockLight) transfers.push(input.paddedBlockLight.buffer);
    slot.worker.postMessage(req, transfers);
    return true;
  }

  public dispose(): void {
    this.disposed = true;
    for (const s of this.slots) {
      s.worker.terminate();
    }
    this.slots = [];
  }
}
