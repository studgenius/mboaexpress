// Icons lucide-react does not have, drawn in the same style (24 grid, 2px stroke).
import { createLucideIcon } from 'lucide-react';

/** A steering wheel: "driver" for car and moto drivers alike. */
export const SteeringWheel = createLucideIcon('SteeringWheel', [
  ['circle', { cx: '12', cy: '12', r: '10', key: 'sw-rim' }],
  ['circle', { cx: '12', cy: '12', r: '2.5', key: 'sw-hub' }],
  ['path', { d: 'M9.6 12.7 2.3 11', key: 'sw-left' }],
  ['path', { d: 'M14.4 12.7 21.7 11', key: 'sw-right' }],
  ['path', { d: 'M12 14.5V22', key: 'sw-bottom' }],
]);
