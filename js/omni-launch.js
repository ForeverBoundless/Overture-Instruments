// Mirror the keyboard and pointer behavior of the adjacent link.
const showcase = document.querySelector('.omni-patch-showcase');
if (showcase) {
  const launch = () => window.location.assign('/omni');
  showcase.addEventListener('click', launch);
  showcase.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      launch();
    }
  });
}
