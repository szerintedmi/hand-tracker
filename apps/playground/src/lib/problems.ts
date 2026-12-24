/** What to tell people when the camera or the tracking fails. */
export const PROBLEMS = {
	denied: 'The browser blocked the camera. Allow it from the icon in the address bar, then start again.',
	missing: 'No camera found. Connect one, then start again.',
	busy: 'Another app is using the camera. Close it, then start again.',
	insecure: 'Browsers only allow camera access on https or localhost. Open this page from one of those.',
	tracking: 'Hand tracking stopped working. Start again. If it keeps happening, turn on hardware acceleration in the browser’s settings.',
	unknown: 'The camera didn’t start. Check that it’s connected, then start again.'
};
