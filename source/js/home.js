// The first feature stays usable without scripts. Load the others only on request.
const control = document.querySelector('.plate-switch');
const plates = [...document.querySelectorAll('.landing-plates .plate')];
const switches = [...control.querySelectorAll('button')];
control.hidden = false;
switches.forEach((button, index) => {
  button.addEventListener('click', () => {
    const image = plates[index].querySelector('img');
    if (!image.hasAttribute('src')) image.src = image.dataset.src;
    plates.forEach((plate, i) => {
      plate.hidden = i !== index;
      switches[i].setAttribute('aria-pressed', String(i === index));
    });
  });
});
