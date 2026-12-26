export interface Material {
	id: 'clay' | 'wax' | 'metal' | 'lava' | 'slime';
	name: string;
	/** For the button. */
	swatch: string;
	/** Colours behind the sculpture: lit, and in shadow. */
	backdrop: readonly [string, string];
	/** How readily it gives way under a hand. */
	give: number;
	/** How much of a mark is smoothed away by the hand that makes it, 0–1. */
	polish: number;
	/** How strongly it evens itself out while still warm from your hands, 0–1. */
	flow: number;
	/** How fast it sags while warm, in cells of the volume at a time. */
	sag: number;
	/** How loosely it wobbles when touched. 1 is firm. */
	wobble: number;
	/** Seconds it stays warm. */
	warmth: number;
	/** Pitch of the sound it makes when worked, in hertz. */
	pitch: number;
}

/** In the order the shader expects. */
export const MATERIALS: readonly Material[] = [
	{
		id: 'clay', name: 'Clay', swatch: 'radial-gradient(circle at 35% 28%, #eba581, #b5593a 55%, #6d2e1d)',
		backdrop: ['#3c7a6d', '#0f3731'], give: 7, polish: 0.25, flow: 0, sag: 0, wobble: 1, warmth: 5, pitch: 420
	},
	{
		id: 'wax', name: 'Wax', swatch: 'radial-gradient(circle at 35% 28%, #fff3cf, #f0bd62 55%, #b06a24)',
		backdrop: ['#6b5487', '#251a3a'], give: 4.5, polish: 0.12, flow: 0, sag: 0, wobble: 1, warmth: 3, pitch: 700
	},
	{
		id: 'metal', name: 'Liquid metal', swatch: 'linear-gradient(165deg, #fff 12%, #8fa3b5 42%, #28323d 52%, #c9d6e0 80%)',
		backdrop: ['#7f95a8', '#1c2733'], give: 12, polish: 0.5, flow: 0.55, sag: 0, wobble: 1, warmth: 1.4, pitch: 260
	},
	{
		id: 'lava', name: 'Lava', swatch: 'radial-gradient(circle at 40% 35%, #ffe08a, #ff6a1a 35%, #5a1508 62%, #1d0d0b)',
		backdrop: ['#4a2c2c', '#120b10'], give: 9, polish: 0.3, flow: 0.12, sag: 0, wobble: 1, warmth: 4, pitch: 170
	},
	{
		id: 'slime', name: 'Slime', swatch: 'radial-gradient(circle at 35% 28%, #f4ffc9, #9be22d 38%, #3f8d12 75%, #245a0c)',
		backdrop: ['#85406f', '#28102f'], give: 22, polish: 0.6, flow: 0.4, sag: 0.8, wobble: 3, warmth: 8, pitch: 330
	}
];
