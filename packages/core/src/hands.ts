import {
  fingerExtension,
  handDistance,
  palmCentre,
  palmLength,
  screenSize,
} from './geometry.ts';
import { PinchDetector, type PinchOptions } from './pinch.ts';
import type { PoseLibrary } from './poses.ts';
import { JointFilter, type SmoothingOptions } from './smoothing.ts';
import type { Hand, Point, RawHand } from './types.ts';

export interface HandSetOptions {
  mirror: boolean;
  smoothing: SmoothingOptions;
  /** How long a hand is held after it drops out, so brief misses don't end it. ms. */
  holdMs: number;
  /** How long a gesture must persist before it is reported. ms. */
  gestureMs: number;
  poses: PoseLibrary;
  pinch: PinchOptions;
}

export type HandChange =
  | { type: 'handenter' | 'handleave' | 'pinchstart' | 'pinchend'; hand: Hand }
  | { type: 'gesture' | 'pose'; hand: Hand };

/** Reports a value only after it has been stable for a while. */
class Settled<T> {
  value: T | null = null;
  private candidate: T | null = null;
  private since = 0;

  update(next: T | null, now: number, holdMs: number): boolean {
    if (next !== this.candidate) {
      this.candidate = next;
      this.since = now;
    }
    if (this.candidate === this.value || now - this.since < holdMs) return false;
    this.value = this.candidate;
    return true;
  }
}

interface Track {
  hand: Hand;
  born: number;
  lastSeen: number;
  /** Running vote on which hand it is: positive right, negative left. */
  sideVote: number;
  joints: JointFilter;
  world: JointFilter;
  pinch: PinchDetector;
  gesture: Settled<NonNullable<Hand['gesture']>>;
  pose: Settled<string>;
}

const mirrored = (points: Point[], about: number) => points.map((p) => ({ x: about - p.x, y: p.y, z: p.z }));

/** Drops repeat detections of one hand, which overlapping crops (and sometimes the model itself) produce. */
export function dropDuplicates(hands: RawHand[], aspect: number): RawHand[] {
  const kept: RawHand[] = [];
  for (const hand of [...hands].sort((a, b) => b.sideScore - a.sideScore)) {
    const size = screenSize(hand.landmarks, aspect);
    if (!kept.some((k) => handDistance(k.landmarks, hand.landmarks, aspect) < size * 0.4)) kept.push(hand);
  }
  return kept;
}

/** Turns independent per-frame detections into hands that persist, move smoothly and carry meaning. */
export class HandSet {
  private tracks: Track[] = [];
  private nextId = 1;

  constructor(private options: HandSetOptions) {}

  get hands(): Hand[] {
    return this.tracks.map((t) => t.hand);
  }

  update(raw: RawHand[], now: number, aspect: number): HandChange[] {
    const { mirror, holdMs } = this.options;
    const changes: HandChange[] = [];
    const detections = raw.map((hand) =>
      mirror ? { ...hand, landmarks: mirrored(hand.landmarks, 1), world: mirrored(hand.world, 0) } : hand,
    );

    const matched = this.assign(detections, now, aspect);
    detections.forEach((detection, i) => {
      let track = matched.get(i);
      const isNew = !track;
      if (!track) this.tracks.push((track = this.createTrack(now)));
      const derived = this.updateTrack(track, detection, now, aspect);
      if (isNew) changes.push({ type: 'handenter', hand: track.hand });
      changes.push(...derived);
    });

    this.tracks = this.tracks.filter((track) => {
      if (track.lastSeen === now) return true;
      track.hand.visible = false;
      track.hand.velocity = { x: 0, y: 0 };
      if (now - track.lastSeen < holdMs) return true;
      changes.push(...this.end(track));
      return false;
    });
    return changes;
  }

  /** Ends every hand, e.g. when the camera stops. */
  clear(): HandChange[] {
    const changes = this.tracks.flatMap((t) => this.end(t));
    this.tracks = [];
    return changes;
  }

  private end({ hand }: Track): HandChange[] {
    const changes: HandChange[] = [];
    if (hand.pinch.active) {
      hand.pinch.active = hand.pinch.touching = false;
      changes.push({ type: 'pinchend', hand });
    }
    changes.push({ type: 'handleave', hand });
    return changes;
  }

  /** Pairs detections with existing hands, nearest first, using where each hand should be by now. */
  private assign(detections: RawHand[], now: number, aspect: number): Map<number, Track> {
    const pairs: { i: number; track: Track; cost: number }[] = [];
    detections.forEach((detection, i) => {
      const palm = palmCentre(detection.landmarks);
      const size = screenSize(detection.landmarks, aspect);
      for (const track of this.tracks) {
        const { hand } = track;
        const dt = (now - track.lastSeen) / 1000;
        const dx = (palm.x - (hand.palm.x + hand.velocity.x * dt)) * aspect;
        const dy = palm.y - (hand.palm.y + hand.velocity.y * dt);
        const ruler = Math.max(size, hand.size, 0.02);
        const cost = Math.hypot(dx, dy) / ruler + (detection.side === hand.side ? 0 : 0.75);
        if (cost < 3) pairs.push({ i, track, cost });
      }
    });
    pairs.sort((a, b) => a.cost - b.cost);
    const result = new Map<number, Track>();
    const used = new Set<Track>();
    for (const { i, track } of pairs) {
      if (result.has(i) || used.has(track)) continue;
      result.set(i, track);
      used.add(track);
    }
    return result;
  }

  private createTrack(now: number): Track {
    return {
      hand: {
        id: this.nextId++,
        side: 'right',
        landmarks: [],
        world: [],
        gesture: null,
        pose: null,
        fingers: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
        pinch: { active: false, touching: false, strength: 0, x: 0, y: 0 },
        palm: { x: 0, y: 0 },
        size: 0,
        velocity: { x: 0, y: 0 },
        visible: true,
        age: 0,
      },
      born: now,
      lastSeen: now,
      sideVote: 0,
      joints: new JointFilter(),
      world: new JointFilter(),
      pinch: new PinchDetector(),
      gesture: new Settled(),
      pose: new Settled(),
    };
  }

  private updateTrack(track: Track, raw: RawHand, now: number, aspect: number): HandChange[] {
    const { smoothing, gestureMs, poses } = this.options;
    const { hand } = track;
    const dt = (now - track.lastSeen) / 1000;
    const changes: HandChange[] = [];

    track.sideVote = track.sideVote * 0.9 + (raw.side === 'right' ? 1 : -1) * raw.sideScore;
    hand.side = track.sideVote >= 0 ? 'right' : 'left';

    hand.size = screenSize(raw.landmarks, aspect);
    hand.landmarks = track.joints.update(raw.landmarks, dt, hand.size, smoothing);
    hand.world = track.world.update(raw.world, dt, palmLength(raw.world), smoothing);

    const palm = palmCentre(hand.landmarks);
    if (dt > 0) hand.velocity = { x: (palm.x - hand.palm.x) / dt, y: (palm.y - hand.palm.y) / dt };
    hand.palm = palm;
    hand.fingers = fingerExtension(hand.world);
    hand.visible = true;
    hand.age = now - track.born;
    track.lastSeen = now;

    const [thumb, index] = [hand.landmarks[4], hand.landmarks[8]];
    const wasPinching = hand.pinch.active;
    track.pinch.update(hand.landmarks, aspect, now, this.options.pinch);
    const { active, touching, strength } = track.pinch;
    hand.pinch = { active, touching, strength, x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 };
    if (active !== wasPinching) changes.push({ type: active ? 'pinchstart' : 'pinchend', hand });

    if (track.gesture.update(raw.gesture, now, gestureMs)) {
      hand.gesture = track.gesture.value;
      changes.push({ type: 'gesture', hand });
    }
    if (track.pose.update(poses.match(hand.world, hand.side), now, gestureMs)) {
      hand.pose = track.pose.value;
      changes.push({ type: 'pose', hand });
    }
    return changes;
  }
}
