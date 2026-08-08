import { abortEncodedVideo, cancelRender } from "../tauri";

const controllers = new Map<string, AbortController>();

export function beginProjectExport(jobId: string): AbortSignal {
  controllers.get(jobId)?.abort();
  const controller = new AbortController();
  controllers.set(jobId, controller);
  return controller.signal;
}

export function finishProjectExport(jobId: string): void {
  controllers.delete(jobId);
}

export async function cancelProjectExport(jobId: string): Promise<void> {
  controllers.get(jobId)?.abort();
  controllers.delete(jobId);
  await Promise.allSettled([
    cancelRender(jobId),
    abortEncodedVideo(jobId),
  ]);
}
