/// <reference types="@webgpu/types" />

const BUFFER_BYTES = 128 * 1024 * 1024;
const VALUES_PER_THREAD = 1024;
const WORKGROUP_SIZE = 64;
const BYTES_PER_VALUE = 16;
const THREADS = BUFFER_BYTES / BYTES_PER_VALUE / VALUES_PER_THREAD;
const MEASURED_PASSES = 8;

const SHADER = `
@group(0) @binding(0) var<storage, read> data: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read_write> result: array<u32, ${WORKGROUP_SIZE}>;

@compute @workgroup_size(${WORKGROUP_SIZE})
fn main(
  @builtin(global_invocation_id) id: vec3<u32>,
  @builtin(local_invocation_index) local: u32
) {
  var sum = vec4<u32>(0u);
  let start = id.x * ${VALUES_PER_THREAD}u;
  for (var i = 0u; i < ${VALUES_PER_THREAD}u; i++) {
    sum += data[start + i];
  }
  result[local] = sum.x ^ sum.y ^ sum.z ^ sum.w;
}`;

/**
 * Gigabytes per second the graphics card can read. This decides how fast a language model
 * writes, so it shows in a second whether a large download makes sense.
 */
export async function measureGraphicsSpeed(): Promise<number> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return 0;
  const device = await adapter.requestDevice();
  try {
    const module = device.createShaderModule({ code: SHADER });
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'main' },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: {
            buffer: device.createBuffer({ size: BUFFER_BYTES, usage: GPUBufferUsage.STORAGE }),
          },
        },
        {
          binding: 1,
          resource: {
            buffer: device.createBuffer({
              size: WORKGROUP_SIZE * 4,
              usage: GPUBufferUsage.STORAGE,
            }),
          },
        },
      ],
    });

    const run = async (passes: number): Promise<number> => {
      const start = performance.now();
      const encoder = device.createCommandEncoder();
      for (let i = 0; i < passes; i++) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.dispatchWorkgroups(THREADS / WORKGROUP_SIZE);
        pass.end();
      }
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      return (performance.now() - start) / 1000;
    };

    // The first pass also clears the buffer and wakes the graphics card
    await run(1);
    const seconds = await run(MEASURED_PASSES);
    return (BUFFER_BYTES * MEASURED_PASSES) / 1e9 / seconds;
  } finally {
    device.destroy();
  }
}
