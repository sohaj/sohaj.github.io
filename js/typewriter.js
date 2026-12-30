document.addEventListener('DOMContentLoaded', function () {
	// Three portrait variants:
	//   • state1 = cover_sohaj_simple.png + dots/phone-cursor effect
	//   • state2 = grow.mp4 (flowers video)
	//   • state1 + .portrait-container.with-logos = same as state1 but with the
	//     floating credential chips fading in around it ($500M+, WhatsApp, Meta…)
	var container = document.querySelector('.portrait-container');
	var state1 = document.querySelector('.portrait-state1');
	var state2 = document.querySelector('.portrait-state2'); // grow.mp4 video

	function setLogos(visible) {
		if (!container) return;
		container.classList.toggle('with-logos', !!visible);
	}

	function setPortraitState(stateName) {
		if (state1) state1.classList.remove('active');
		if (state2) {
			state2.classList.remove('active');
			if (state2.tagName === 'VIDEO') {
				state2.pause();
				state2.currentTime = 0;
			}
		}

		if (stateName === 'grow' && state2) {
			state2.classList.add('active');
			if (state2.tagName === 'VIDEO') {
				state2.currentTime = 0;
				state2.play();
			}
		} else if (state1) {
			state1.classList.add('active');
		}
	}

	Typed.new('#typed', {
		stringsElement: document.getElementById('typed-strings'),
		backDelay: 2500,
		loop: true,
		// Fires before each string starts typing.
		preStringTyped: function (arrayPos) {
			// Strings (in order, must stay in sync with index.html #typed-strings):
			//   0 → "Hi! I'm Sohaj."          → state1, no logos
			//   1 → "Your AI expert."          → state1, no logos
			//   2 → "I help teams grow."       → state1, no logos (grow video moved to About page)
			//   3 → "I design for impact."     → state1 + logos
			//   4 → "I simplify complexity."   → state1 + logos
			if (arrayPos === 3 || arrayPos === 4) {
				setPortraitState('state1');
				setLogos(true);
			} else {
				setPortraitState('state1');
				setLogos(false);
			}
		}
	});
});
