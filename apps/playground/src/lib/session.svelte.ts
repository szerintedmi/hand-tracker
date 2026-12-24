import {
	CameraError,
	closeCamera,
	HandTracker,
	listCameras,
	MediaPipeDetector,
	openCamera,
	PoseLibrary,
	type CameraProblem,
	type Hand,
	type Pose,
	type Range
} from '@hand-tracker/core';
import { resolve } from '$app/paths';

const POSES_KEY = 'hand-tracker:poses';
/** How often the side panel refreshes. Games read `tracker.frame` directly and are not limited by this. */
const PANEL_MS = 80;

/** The one camera and tracker, shared by every page so moving between experiments doesn't restart them. */
class Session {
	readonly video = document.createElement('video');
	readonly poses = loadPoses();

	status = $state<'idle' | 'starting' | 'running'>('idle');
	problem = $state<CameraProblem | 'tracking' | null>(null);
	cameras = $state.raw<MediaDeviceInfo[]>([]);
	cameraId = $state('');
	range = $state<Range>('near');
	mirror = $state(true);
	aspect = $state(16 / 9);
	poseNames = $state.raw(this.poses.toJSON().map((p) => p.name));
	/** Copies for display, refreshed a few times a second. */
	hands = $state.raw<Hand[]>([]);
	stats = $state.raw({ fps: 0, latency: 0, delegate: null as 'GPU' | 'CPU' | null });

	tracker = $state.raw<HandTracker | null>(null);
	private lastPanelUpdate = 0;
	private attempt = 0;

	constructor() {
		this.video.addEventListener('resize', () => {
			if (this.video.videoWidth) this.aspect = this.video.videoWidth / this.video.videoHeight;
		});
	}

	start = async () => {
		this.release();
		const attempt = this.attempt;
		this.status = 'starting';
		this.problem = null;
		const far = this.range === 'far';
		try {
			const stream = await openCamera(this.video, {
				deviceId: this.cameraId,
				width: far ? 1920 : 1280,
				height: far ? 1080 : 720
			});
			if (attempt !== this.attempt) return stream.getTracks().forEach((t) => t.stop());
			const [camera] = stream.getVideoTracks();
			camera.addEventListener('ended', () => attempt === this.attempt && this.fail('missing'));
			this.cameraId = camera.getSettings().deviceId ?? '';
			this.cameras = await listCameras();

			const detector = new MediaPipeDetector({ assetsUrl: `${resolve('/')}mediapipe`, range: this.range });
			const tracker = new HandTracker(detector, { mirror: this.mirror, poses: this.poses });
			tracker.on('error', () => this.fail('tracking'));
			tracker.on('frame', (frame) => {
				if (frame.timestamp - this.lastPanelUpdate < PANEL_MS) return;
				this.lastPanelUpdate = frame.timestamp;
				this.hands = frame.hands.map((hand) => ({ ...hand }));
				this.stats = { ...tracker.stats, delegate: detector.delegate };
			});
			this.tracker = tracker;
			await tracker.start(this.video);
			if (attempt === this.attempt) this.status = 'running';
		} catch (error) {
			if (attempt !== this.attempt) return;
			console.error(error);
			this.fail(error instanceof CameraError ? error.problem : 'tracking');
		}
	};

	stop = () => {
		this.release();
		this.status = 'idle';
	};

	setMirror(mirror: boolean) {
		this.mirror = mirror;
		if (this.tracker) this.tracker.options.mirror = mirror;
	}

	savePoses() {
		const poses = this.poses.toJSON();
		this.poseNames = poses.map((p) => p.name);
		localStorage.setItem(POSES_KEY, JSON.stringify(poses));
	}

	private fail(problem: CameraProblem | 'tracking') {
		this.stop();
		this.problem = problem;
	}

	private release() {
		this.attempt++;
		this.tracker?.dispose();
		this.tracker = null;
		this.hands = [];
		closeCamera(this.video);
	}
}

function loadPoses(): PoseLibrary {
	try {
		return new PoseLibrary(JSON.parse(localStorage.getItem(POSES_KEY) ?? '[]') as Pose[]);
	} catch {
		return new PoseLibrary();
	}
}

export const session = new Session();
