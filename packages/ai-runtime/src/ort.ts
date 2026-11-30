import type { InferenceSession, Tensor } from 'onnxruntime-common';
import type { EmbeddingModel } from './index.ts';

export function ortSession(session: InferenceSession, TensorClass: typeof Tensor, model: EmbeddingModel) {
  return {
    async run({ ids, mask }: { ids: number[]; mask: number[] }) {
      const dims = [1, ids.length];
      const feed = {
        input_ids: new TensorClass('int64', BigInt64Array.from(ids, BigInt), dims),
        attention_mask: new TensorClass('int64', BigInt64Array.from(mask, BigInt), dims),
        ...(session.inputNames.includes('token_type_ids')
          ? { token_type_ids: new TensorClass('int64', new BigInt64Array(ids.length), dims) }
          : {}),
      };
      const output = (await session.run(feed))['last_hidden_state'];
      if (!output || output.dims.length !== 3 || output.dims[0] !== 1 ||
          output.dims[1] !== ids.length || output.dims[2] !== model.dimensions ||
          !(output.data instanceof Float32Array)) throw new Error('Unexpected ONNX embedding output');
      const { data } = output;
      if (model.pooling === 'cls') return data.slice(0, model.dimensions);
      const pooled = new Float32Array(model.dimensions);
      for (let token = 0; token < ids.length; token++) {
        if (!mask[token]) continue;
        for (let index = 0; index < pooled.length; index++) {
          pooled[index] = pooled[index]! + data[token * pooled.length + index]!;
        }
      }
      // L2 normalization by the common adapter makes division by token count unnecessary.
      return pooled;
    },
    dispose: () => session.release(),
  };
}
