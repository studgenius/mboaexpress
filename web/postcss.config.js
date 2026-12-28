import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { nightColours } from './dark.js';

// Phones from 2020-2022 (Chrome before 108, Safari before 15.4, Firefox before
// 101) do not know "dvh", and Safari 14.0 does not know "inset": without these
// fallbacks a tall window could not be scrolled there. Newer browsers use the
// last line.
const olderPhones = {
  postcssPlugin: 'mbx-older-phones',
  OnceExit(root) {
    root.walkDecls((d) => {
      if (/\ddvh/.test(d.value)) d.cloneBefore({ value: d.value.replace(/dvh/g, 'vh') });
      if (d.prop === 'inset' && !/\s/.test(d.value)) for (const prop of ['top', 'right', 'bottom', 'left']) d.cloneBefore({ prop });
    });
  },
};

export default { plugins: [tailwindcss, autoprefixer, olderPhones, nightColours] };
