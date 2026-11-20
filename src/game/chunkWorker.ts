// ============================================================================
// BACKGROUND WEBWORKER FOR CHUNK TERRAIN GENERATION & GEOMETRY MESHING
// Transfers Float32Array / Uint32Array / Uint8Array buffers zero-copy.
// ============================================================================

import {
  buildChunkMeshBuffers,
  generateChunkBlocks,
  type ChunkMeshInput,
  type ChunkMeshResult,
  type GeneratedChestInfo,
  type SolidMeshBuffers,
  type WaterMeshBuffers,
} from './chunkCore';

export type ChunkWorkerRequest =
  | {
      type: 'generate';
      jobId: number;
      cx: number;
      cz: number;
      seed: number;
      diffs?: Array<[number, number]>;
    }
  | ({
      type: 'mesh';
      jobId: number;
      chunkVersion: number;
    } & ChunkMeshInput);

export type ChunkWorkerResponse =
  | {
      type: 'generated';
      jobId: number;
      cx: number;
      cz: number;
      seed: number;
      blocks: Uint8Array;
      skyTop: Uint8Array;
      generatedChests: GeneratedChestInfo[];
    }
  | {
      type: 'meshed';
      jobId: number;
      cx: number;
      cz: number;
      chunkVersion: number;
      result: ChunkMeshResult;
    };

function collectSolidTransfers(b: SolidMeshBuffers | null, out: Transferable[]): void {
  if (!b) return;
  out.push(
    b.pos.buffer,
    b.norm.buffer,
    b.uv.buffer,
    b.ao.buffer,
    b.sky.buffer,
    b.blockLight.buffer,
    b.tint.buffer,
    b.sway.buffer,
    b.snowWeight.buffer,
    b.uvRect.buffer,
    b.idx.buffer
  );
}

function collectWaterTransfers(b: WaterMeshBuffers | null, out: Transferable[]): void {
  if (!b) return;
  out.push(
    b.pos.buffer,
    b.norm.buffer,
    b.uv.buffer,
    b.depth.buffer,
    b.foam.buffer,
    b.waveMask.buffer,
    b.sky.buffer,
    b.blockLight.buffer,
    b.idx.buffer
  );
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<ChunkWorkerRequest>) => void) | null;
  postMessage: (msg: ChunkWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (ev: MessageEvent<ChunkWorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'generate') {
    const res = generateChunkBlocks(msg.cx, msg.cz, msg.seed, msg.diffs);
    const response: ChunkWorkerResponse = {
      type: 'generated',
      jobId: msg.jobId,
      cx: msg.cx,
      cz: msg.cz,
      seed: msg.seed,
      blocks: res.blocks,
      skyTop: res.skyTop,
      generatedChests: res.generatedChests,
    };
    workerScope.postMessage(response, [res.blocks.buffer, res.skyTop.buffer]);
    return;
  }

  if (msg.type === 'mesh') {
    const result = buildChunkMeshBuffers(msg);
    const transfers: Transferable[] = [];
    collectSolidTransfers(result.opaque, transfers);
    collectSolidTransfers(result.cutout, transfers);
    collectWaterTransfers(result.water, transfers);
    const response: ChunkWorkerResponse = {
      type: 'meshed',
      jobId: msg.jobId,
      cx: msg.cx,
      cz: msg.cz,
      chunkVersion: msg.chunkVersion,
      result,
    };
    workerScope.postMessage(response, transfers);
  }
};
