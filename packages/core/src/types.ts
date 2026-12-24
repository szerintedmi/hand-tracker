export interface Point {
  x: number;
  y: number;
  z: number;
}

export type Side = 'left' | 'right';

export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
export type Finger = (typeof FINGERS)[number];

/** Gestures the bundled model recognises. Anything else comes from a PoseLibrary. */
export type Gesture =
  | 'Closed_Fist'
  | 'Open_Palm'
  | 'Pointing_Up'
  | 'Thumb_Down'
  | 'Thumb_Up'
  | 'Victory'
  | 'ILoveYou';

/** One hand as a detector reports it: unmirrored, unsmoothed, with no identity. */
export interface RawHand {
  /** 21 joints. x and y are 0–1 across the source frame; z is depth relative to the wrist, in x units. */
  landmarks: Point[];
  /** The same joints in metres, centred on the hand. Independent of distance to the camera. */
  world: Point[];
  /** Which of the person's hands it is. */
  side: Side;
  sideScore: number;
  gesture: Gesture | null;
}

/** A body skeleton. No bundled detector produces these yet; see "Adding body tracking" in the README. */
export interface RawBody {
  landmarks: Point[];
  world: Point[];
}

export interface Detection {
  hands: RawHand[];
  bodies?: RawBody[];
}

/**
 * Turns video frames into raw detections. The tracker depends only on this,
 * so a different model can be swapped in without touching any game.
 */
export interface Detector {
  load(): Promise<void>;
  /** Called with at most one frame at a time. Timestamps always increase. */
  detect(video: HTMLVideoElement, timestamp: number): Promise<Detection>;
  dispose(): void;
}

export interface Hand {
  /** Stable for as long as the hand stays in view. */
  readonly id: number;
  side: Side;
  /** 21 smoothed joints, 0–1 across the picture as displayed (already mirrored if mirroring is on). */
  landmarks: Point[];
  /** 21 smoothed joints in metres, centred on the hand, mirrored to match `landmarks`. */
  world: Point[];
  /** Built-in gesture, once held long enough to be trusted. */
  gesture: Gesture | null;
  /** Best match from the tracker's PoseLibrary, held to the same standard. */
  pose: string | null;
  /** How straight each finger is: 0 curled, 1 straight. */
  fingers: Record<Finger, number>;
  /**
   * Thumb-to-index pinch. `active` rides out brief noise; `touching` is false during it, when the position
   * can't be trusted. `strength` runs 0–1. x and y are the point between the two tips.
   */
  pinch: { active: boolean; touching: boolean; strength: number; x: number; y: number };
  /** Palm centre. */
  palm: { x: number; y: number };
  /** Palm length as a fraction of picture height. Grows as the hand nears the camera. */
  size: number;
  /** Palm speed, in picture widths/heights per second. */
  velocity: { x: number; y: number };
  /** False while a hand that just dropped out is being held in place, waiting for it to reappear. */
  visible: boolean;
  /** Milliseconds since the hand appeared. */
  age: number;
}

export interface Frame {
  /** performance.now() clock, taken when the video frame was handed to the detector. */
  timestamp: number;
  hands: Hand[];
  bodies: RawBody[];
  /** Source width divided by height. Multiply x distances by this to compare them with y distances. */
  aspect: number;
}
