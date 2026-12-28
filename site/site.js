// The silent loop plays by itself unless the visitor asked for less motion; the film with sound only on request.
const video = document.getElementById('film');
const motion = document.getElementById('motion');
const sound = document.getElementById('sound');

sound.hidden = false;

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  video.controls = false;
  motion.hidden = false;
  // Some phones refuse to start a video by itself, for example while saving power.
  video.play().catch(() => {
    video.controls = true;
    motion.hidden = true;
  });
}

const label = () => (motion.textContent = video.paused ? 'Play' : 'Pause');
video.addEventListener('play', label);
video.addEventListener('pause', label);
motion.addEventListener('click', () => (video.paused ? video.play() : video.pause()));

sound.addEventListener('click', () => {
  video.src = 'media/film.mp4';
  video.loop = false;
  video.muted = false;
  video.controls = true;
  motion.hidden = true;
  sound.hidden = true;
  video.play();
  video.focus();
});
