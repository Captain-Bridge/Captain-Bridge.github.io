// The shared decoder is also the fallback for browsers without module workers.
// Transfer buffers rather than keeping a second copy of a multi-million-face map.
import { fetchMesh } from './terrain.js';

self.onmessage = async ({ data: sources }) => {
  try {
    const meshes = await Promise.all(sources.map(source => fetchMesh(source)));
    const buffers = meshes.flatMap((mesh) =>
      Object.values(mesh)
        .filter(ArrayBuffer.isView)
        .map((a) => a.buffer)
    );
    self.postMessage({ meshes }, buffers);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
