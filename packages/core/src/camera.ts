export type CameraProblem = 'denied' | 'missing' | 'busy' | 'insecure' | 'unknown';

export class CameraError extends Error {
  constructor(
    readonly problem: CameraProblem,
    cause?: unknown,
  ) {
    super(`Camera unavailable: ${problem}`, { cause });
  }
}

export interface CameraOptions {
  deviceId?: string;
  width?: number;
  height?: number;
}

const PROBLEMS: Record<string, CameraProblem> = {
  NotAllowedError: 'denied',
  NotFoundError: 'missing',
  OverconstrainedError: 'missing',
  NotReadableError: 'busy',
};

/** Opens a camera and plays it into `video`. Browsers allow this only on https or localhost. */
export async function openCamera(
  video: HTMLVideoElement,
  { deviceId, width = 1280, height = 720 }: CameraOptions = {},
): Promise<MediaStream> {
  if (!navigator.mediaDevices) throw new CameraError('insecure');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: 60 },
      },
    });
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    return stream;
  } catch (error) {
    throw new CameraError(PROBLEMS[(error as DOMException)?.name] ?? 'unknown', error);
  }
}

export function closeCamera(video: HTMLVideoElement) {
  if (video.srcObject instanceof MediaStream) for (const track of video.srcObject.getTracks()) track.stop();
  video.srcObject = null;
}

/** Cameras have names only once permission has been granted. */
export async function listCameras(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'videoinput');
}
