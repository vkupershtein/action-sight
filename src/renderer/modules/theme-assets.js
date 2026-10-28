/** Render the original light and dark SVG exports without changing their intrinsic size. */
export function renderThemeIcon(lightName, darkName = lightName) {
  return `<img class="theme-icon-light" src="../../assets/icons/day/${lightName}.svg" alt="" aria-hidden="true" />
    <img class="theme-icon-dark" src="../../assets/icons/night/${darkName}.svg" alt="" aria-hidden="true" />`;
}
